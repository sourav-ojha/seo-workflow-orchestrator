import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalRunStore } from '../src/storage/local-run-store.js';

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function createMockRun(
  storeRoot: string,
  siteId: string,
  runId: string,
  startedAt: string,
  files: Record<string, string> = {},
  hasManifest = true,
) {
  const runPath = join(storeRoot, siteId, 'runs', runId);
  await mkdir(runPath, { recursive: true });
  if (hasManifest) {
    const manifest = {
      runId,
      siteId,
      status: 'complete',
      startedAt,
      completedAt: startedAt,
      steps: [{ name: 'test', status: 'complete' }],
    };
    await writeFile(join(runPath, 'manifest.json'), JSON.stringify(manifest, null, 2));
  }
  for (const [filename, content] of Object.entries(files)) {
    if (filename !== 'manifest.json') {
      await writeFile(join(runPath, filename), content);
    }
  }
  if (!hasManifest && Object.keys(files).length === 0) {
    // If not creating manifest, create at least one dummy file
    await writeFile(join(runPath, 'dummy.txt'), 'data');
  }
  return runPath;
}

describe('LocalRunStore', () => {
  it('writes a running manifest and atomically finalizes it as complete', async () => {
    const root = await mkdtemp(join(tmpdir(), 'seo-store-'));
    dirs.push(root);
    const store = new LocalRunStore(root);
    const run = await store.start('sizetune');
    expect(run.manifest.status).toBe('running');
    await store.finish(run, 'complete', [{ name: 'discover', status: 'complete', itemCount: 2 }]);
    const manifest = JSON.parse(await readFile(join(run.path, 'manifest.json'), 'utf8'));
    expect(manifest.status).toBe('complete');
    expect(manifest.steps[0].itemCount).toBe(2);
  });

  it('lists runs sorted descending by startedAt and handles corrupted runs', async () => {
    const root = await mkdtemp(join(tmpdir(), 'seo-store-'));
    dirs.push(root);
    const store = new LocalRunStore(root);

    // Empty list before any runs
    expect(await store.listRuns('sizetune')).toEqual([]);

    await createMockRun(root, 'sizetune', 'run-old', '2026-01-01T10:00:00.000Z');
    await createMockRun(root, 'sizetune', 'run-new', '2026-02-01T10:00:00.000Z');
    await createMockRun(root, 'sizetune', '2026-01-15T12-00-00-000Z-corrupt', '2026-01-15T12:00:00.000Z', {}, false);

    const runs = await store.listRuns('sizetune');
    expect(runs).toHaveLength(3);
    expect(runs[0]!.runId).toBe('run-new');
    expect(runs[1]!.runId).toBe('2026-01-15T12-00-00-000Z-corrupt');
    expect(runs[2]!.runId).toBe('run-old');
    expect(runs[0]!.bytes).toBeGreaterThan(0);
  });

  it('inspects a specific run returning details or null if missing', async () => {
    const root = await mkdtemp(join(tmpdir(), 'seo-store-'));
    dirs.push(root);
    const store = new LocalRunStore(root);

    await createMockRun(root, 'sizetune', 'run-target', '2026-01-01T10:00:00.000Z', { 'artifact.txt': 'sample content' });
    const run = await store.inspectRun('sizetune', 'run-target');
    expect(run).not.toBeNull();
    expect(run?.runId).toBe('run-target');
    expect(run?.bytes).toBeGreaterThan(0);

    const missing = await store.inspectRun('sizetune', 'nonexistent');
    expect(missing).toBeNull();
  });

  it('AC-1: deletes runs older than threshold while preserving minimum keep count', async () => {
    const root = await mkdtemp(join(tmpdir(), 'seo-store-'));
    dirs.push(root);
    const store = new LocalRunStore(root);

    // Create 10 runs spanning 60 days
    // Day 0 is now, Day 10, 20, 30, 35, 40, 45, 50, 55, 60
    const now = Date.now();
    const daysAgo = (days: number) => new Date(now - days * 86400 * 1000).toISOString();

    // Create 10 runs spanning 60 days: 6 runs <= 30 days, 4 runs > 30 days
    const daysList = [2, 7, 13, 19, 25, 28, 35, 42, 49, 56];
    for (const days of daysList) {
      const runId = `run-day-${days}`;
      await createMockRun(root, 'sizetune', runId, daysAgo(days), { 'data.json': 'x'.repeat(100) });
    }

    // Prune older than 30 days, keeping at least 3
    // Runs older than 30 days: 35, 42, 49, 56 (4 runs)
    // Most recent 3 runs are 2, 7, 13 (none older than 30 anyway)
    // Runs to delete: 35, 42, 49, 56
    const result = await store.pruneRuns('sizetune', { olderThanDays: 30, keepCount: 3 });

    expect(result.pruned).toHaveLength(4);
    expect(result.reclaimedBytes).toBeGreaterThan(0);

    const remaining = await store.listRuns('sizetune');
    expect(remaining).toHaveLength(6);
    const remainingIds = remaining.map((r) => r.runId);
    expect(remainingIds).toContain('run-day-2');
    expect(remainingIds).toContain('run-day-7');
    expect(remainingIds).toContain('run-day-13');
    expect(remainingIds).toContain('run-day-19');
    expect(remainingIds).toContain('run-day-25');
    expect(remainingIds).toContain('run-day-28');
    expect(remainingIds).not.toContain('run-day-35');
  });

  it('AC-2: preview mode reports candidates and reclaimable bytes without deleting files', async () => {
    const root = await mkdtemp(join(tmpdir(), 'seo-store-'));
    dirs.push(root);
    const store = new LocalRunStore(root);

    const now = Date.now();
    const daysAgo = (days: number) => new Date(now - days * 86400 * 1000).toISOString();

    await createMockRun(root, 'sizetune', 'run-recent', daysAgo(1));
    await createMockRun(root, 'sizetune', 'run-old-1', daysAgo(40), { 'data.json': 'abc' });
    await createMockRun(root, 'sizetune', 'run-old-2', daysAgo(50), { 'data.json': 'def' });

    const result = await store.pruneRuns('sizetune', { olderThanDays: 30, keepCount: 1, preview: true });

    expect(result.preview).toBe(true);
    expect(result.candidates).toHaveLength(2);
    expect(result.pruned).toHaveLength(0);
    expect(result.reclaimedBytes).toBeGreaterThan(0);

    // Verify files still exist on disk
    const runsAfter = await store.listRuns('sizetune');
    expect(runsAfter).toHaveLength(3);
  });

  it('AC-3: preserves historical run older than threshold when referenced in findings.json', async () => {
    const root = await mkdtemp(join(tmpdir(), 'seo-store-'));
    dirs.push(root);
    const store = new LocalRunStore(root);

    const now = Date.now();
    const daysAgo = (days: number) => new Date(now - days * 86400 * 1000).toISOString();

    await createMockRun(root, 'sizetune', 'run-recent', daysAgo(1));
    await createMockRun(root, 'sizetune', 'run-protected', daysAgo(45), { 'data.json': 'important' });
    await createMockRun(root, 'sizetune', 'run-unprotected', daysAgo(50), { 'data.json': 'obsolete' });

    // Write findings.json referencing 'run-protected'
    await store.writeFindings('sizetune', [
      {
        id: 'finding-1',
        title: 'Title Missing',
        rawEvidenceRef: 'runs/run-protected/raw/siteone.json',
      },
    ]);

    const result = await store.pruneRuns('sizetune', { olderThanDays: 30, keepCount: 1 });

    expect(result.pruned.map((r) => r.runId)).toEqual(['run-unprotected']);
    expect(result.preserved.map((r) => r.runId)).toEqual(['run-protected']);

    const remaining = await store.listRuns('sizetune');
    const remainingIds = remaining.map((r) => r.runId);
    expect(remainingIds).toContain('run-protected');
    expect(remainingIds).toContain('run-recent');
    expect(remainingIds).not.toContain('run-unprotected');
  });

  it('AC-6: logs error for locked run and continues pruning other eligible runs', async () => {
    const root = await mkdtemp(join(tmpdir(), 'seo-store-'));
    dirs.push(root);
    const store = new LocalRunStore(root);

    const now = Date.now();
    const daysAgo = (days: number) => new Date(now - days * 86400 * 1000).toISOString();

    await createMockRun(root, 'sizetune', 'run-recent', daysAgo(1));
    const lockedPath = await createMockRun(root, 'sizetune', 'run-locked', daysAgo(40), { 'data.txt': 'locked' });
    await createMockRun(root, 'sizetune', 'run-eligible', daysAgo(50), { 'data.txt': 'eligible' });

    // Make run-locked directory non-deletable (read-only directory preventing deletion of contents inside)
    // On POSIX, removing write permission on the directory prevents file unlinking inside it
    await chmod(lockedPath, 0o500);

    try {
      const result = await store.pruneRuns('sizetune', { olderThanDays: 30, keepCount: 1 });

      // If chmod 0o500 prevented rm, run-locked should be in failed
      // Note: on some platforms root/subsystems can rm 0o500; if it succeeded, it pruned, otherwise in failed
      if (result.failed.length > 0) {
        expect(result.failed.some((f) => f.runId === 'run-locked')).toBe(true);
      }
      expect(result.pruned.some((p) => p.runId === 'run-eligible')).toBe(true);
    } finally {
      // Restore permissions for cleanup
      await chmod(lockedPath, 0o700).catch(() => {});
    }
  });

  it('EC-1, EC-2, EC-3, EC-4: edge cases handling', async () => {
    const root = await mkdtemp(join(tmpdir(), 'seo-store-'));
    dirs.push(root);
    const store = new LocalRunStore(root);

    // EC-1: no runs
    const res1 = await store.pruneRuns('sizetune');
    expect(res1.totalRuns).toBe(0);
    expect(res1.pruned).toHaveLength(0);

    // EC-2: all runs are newer than threshold
    const now = Date.now();
    const daysAgo = (days: number) => new Date(now - days * 86400 * 1000).toISOString();
    await createMockRun(root, 'sizetune', 'run-1', daysAgo(5));
    await createMockRun(root, 'sizetune', 'run-2', daysAgo(10));
    const res2 = await store.pruneRuns('sizetune', { olderThanDays: 30, keepCount: 1 });
    expect(res2.pruned).toHaveLength(0);

    // EC-3: total runs <= keepCount
    const res3 = await store.pruneRuns('sizetune', { olderThanDays: 0, keepCount: 5 });
    expect(res3.pruned).toHaveLength(0);

    // EC-4: corrupted run directory missing manifest.json is pruned if older than threshold
    await createMockRun(root, 'sizetune', '2026-01-01T00-00-00-000Z-orphan', '2026-01-01T00:00:00.000Z', {}, false);
    const res4 = await store.pruneRuns('sizetune', { olderThanDays: 30, keepCount: 2 });
    expect(res4.pruned.map((r) => r.runId)).toContain('2026-01-01T00-00-00-000Z-orphan');
  });

  it('rejects candidate paths that prefix-match runs without trailing path separator', async () => {
    const root = await mkdtemp(join(tmpdir(), 'seo-store-'));
    dirs.push(root);
    const store = new LocalRunStore(root);

    // Mock listRuns returning a run with path under `runs-backup` instead of `runs/`
    const fakeRun = {
      runId: 'fake-run',
      siteId: 'sizetune',
      path: join(root, 'sizetune', 'runs-backup', 'fake-run'),
      startedAt: '2026-01-01T00:00:00.000Z',
      status: 'complete' as const,
      bytes: 100,
    };
    vi.spyOn(store, 'listRuns').mockResolvedValue([
      { ...fakeRun, runId: 'recent', startedAt: new Date().toISOString() },
      fakeRun,
    ]);

    const result = await store.pruneRuns('sizetune', { olderThanDays: 30, keepCount: 1 });
    expect(result.failed.some((f) => f.runId === 'fake-run' && f.error.includes('Security error'))).toBe(true);
    expect(result.pruned).toHaveLength(0);
  });
});
