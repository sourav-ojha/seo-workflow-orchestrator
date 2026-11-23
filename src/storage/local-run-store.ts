import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';

export type RunStatus = 'running' | 'complete' | 'partial' | 'failed';
export interface RunStep { name: string; status: 'complete' | 'partial' | 'failed' | 'skipped'; itemCount?: number; error?: string }
export interface RunManifest { runId: string; siteId: string; status: RunStatus; startedAt: string; completedAt?: string; steps: RunStep[] }
export interface ActiveRun { path: string; manifest: RunManifest }

export interface RunInfo {
  runId: string;
  siteId: string;
  path: string;
  startedAt: string;
  completedAt?: string;
  status: RunStatus | 'unknown';
  bytes: number;
  manifest?: RunManifest;
}

export interface PruneOptions {
  olderThanDays?: number;
  keepCount?: number;
  preview?: boolean;
  dryRun?: boolean;
}

export interface PruneCandidate {
  runId: string;
  path: string;
  startedAt: string;
  bytes: number;
  reason?: string;
}

export interface PrunedRun {
  runId: string;
  path: string;
  bytes: number;
}

export interface ProtectedRun {
  runId: string;
  path: string;
  reason: string;
}

export interface PruneFailure {
  runId: string;
  path: string;
  error: string;
}

export interface PruneResult {
  siteId: string;
  totalRuns: number;
  candidates: PruneCandidate[];
  pruned: PrunedRun[];
  preserved: ProtectedRun[];
  failed: PruneFailure[];
  reclaimedBytes: number;
  preview: boolean;
}

async function calculateDirSize(dirPath: string): Promise<number> {
  let total = 0;
  try {
    const entries = await readdir(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = join(dirPath, entry.name);
      try {
        if (entry.isDirectory()) {
          total += await calculateDirSize(fullPath);
        } else if (entry.isFile()) {
          const s = await stat(fullPath);
          total += s.size;
        }
      } catch {}
    }
  } catch {}
  return total;
}

function parseRunDate(runId: string, fallbackMtime?: Date): Date {
  const match = runId.match(/^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})(?:-(\d{3}))?Z/);
  if (match && match[1] && match[2] && match[3] && match[4]) {
    const [, ymd, h, m, s, ms] = match;
    const iso = `${ymd}T${h}:${m}:${s}.${ms ?? '000'}Z`;
    const d = new Date(iso);
    if (!isNaN(d.getTime())) return d;
  }
  const isoMatch = runId.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z)/);
  if (isoMatch && isoMatch[1]) {
    const d = new Date(isoMatch[1]);
    if (!isNaN(d.getTime())) return d;
  }
  const datePrefixMatch = runId.match(/^(\d{4}-\d{2}-\d{2})/);
  if (datePrefixMatch && datePrefixMatch[1]) {
    const d = new Date(datePrefixMatch[1]);
    if (!isNaN(d.getTime())) return d;
  }
  if (fallbackMtime && !isNaN(fallbackMtime.getTime())) {
    return fallbackMtime;
  }
  return new Date(0);
}

export class LocalRunStore {
  constructor(private readonly root: string) {}

  async start(siteId: string): Promise<ActiveRun> {
    const runId = `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`;
    const path = resolve(this.root, siteId, 'runs', runId);
    const manifest: RunManifest = { runId, siteId, status: 'running', startedAt: new Date().toISOString(), steps: [] };
    await mkdir(path, { recursive: true });
    await this.writeAtomic(join(path, 'manifest.json'), manifest);
    return { path, manifest };
  }

  async finish(run: ActiveRun, status: Exclude<RunStatus, 'running'>, steps: RunStep[]): Promise<void> {
    run.manifest.status = status;
    run.manifest.completedAt = new Date().toISOString();
    run.manifest.steps = steps;
    await this.writeAtomic(join(run.path, 'manifest.json'), run.manifest);
  }

  async writeInventory(run: ActiveRun, inventory: unknown): Promise<void> {
    await this.writeArtifact(run, 'inventory.json', inventory);
  }

  async writeArtifact(run: ActiveRun, name: string, value: unknown): Promise<void> {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(name)) throw new Error('Artifact name must be a simple file name');
    const contents = typeof value === 'string' ? value : `${JSON.stringify(value, null, 2)}\n`;
    await this.writeAtomic(join(run.path, name), contents);
  }

  async writeFindings(siteId: string, findings: unknown): Promise<void> {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(siteId)) throw new Error('Invalid site ID');
    const path = resolve(this.root, siteId, 'findings.json');
    await this.writeAtomic(path, `${JSON.stringify(findings, null, 2)}\n`);
  }

  async listRuns(siteId: string): Promise<RunInfo[]> {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(siteId)) throw new Error('Invalid site ID');
    const runsDir = resolve(this.root, siteId, 'runs');
    let entries;
    try {
      entries = await readdir(runsDir, { withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }

    const results: RunInfo[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const runId = entry.name;
      const runPath = join(runsDir, runId);
      let bytes = 0;
      let manifest: RunManifest | undefined;
      let startedAt = '';
      let completedAt: string | undefined;
      let status: RunStatus | 'unknown' = 'unknown';

      try {
        bytes = await calculateDirSize(runPath);
      } catch {}

      try {
        const manifestContent = await readFile(join(runPath, 'manifest.json'), 'utf8');
        manifest = JSON.parse(manifestContent) as RunManifest;
        if (manifest && typeof manifest === 'object') {
          startedAt = manifest.startedAt ?? '';
          completedAt = manifest.completedAt;
          status = manifest.status ?? 'unknown';
        }
      } catch {}

      if (!startedAt) {
        let mtime: Date | undefined;
        try {
          const s = await stat(runPath);
          mtime = s.mtime;
        } catch {}
        startedAt = parseRunDate(runId, mtime).toISOString();
      }

      results.push({
        runId,
        siteId,
        path: runPath,
        startedAt,
        completedAt,
        status,
        bytes,
        manifest,
      });
    }

    return results.sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime());
  }

  async inspectRun(siteId: string, runId: string): Promise<RunInfo | null> {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(siteId)) throw new Error('Invalid site ID');
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(runId)) throw new Error('Invalid run ID');
    const runPath = resolve(this.root, siteId, 'runs', runId);
    try {
      const s = await stat(runPath);
      if (!s.isDirectory()) return null;
    } catch {
      return null;
    }
    const runs = await this.listRuns(siteId);
    return runs.find((r) => r.runId === runId) ?? null;
  }

  async pruneRuns(siteId: string, options?: PruneOptions): Promise<PruneResult> {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(siteId)) throw new Error('Invalid site ID');
    const olderThanDays = options?.olderThanDays ?? 90;
    const keepCount = options?.keepCount ?? 5;
    const preview = Boolean(options?.preview || options?.dryRun);

    if (!Number.isFinite(olderThanDays) || olderThanDays < 0) {
      throw new Error('olderThanDays must be a non-negative number');
    }
    if (!Number.isFinite(keepCount) || keepCount < 0) {
      throw new Error('keepCount must be a non-negative number');
    }

    const allRuns = await this.listRuns(siteId);
    const totalRuns = allRuns.length;

    const result: PruneResult = {
      siteId,
      totalRuns,
      candidates: [],
      pruned: [],
      preserved: [],
      failed: [],
      reclaimedBytes: 0,
      preview,
    };

    if (totalRuns <= keepCount) {
      return result;
    }

    const findingsPath = resolve(this.root, siteId, 'findings.json');
    let findingsText = '';
    try {
      findingsText = await readFile(findingsPath, 'utf8');
    } catch {}

    const cutoffTime = Date.now() - (olderThanDays * 86400 * 1000);
    const candidateRuns = allRuns.slice(keepCount);

    for (const run of candidateRuns) {
      const runTime = new Date(run.startedAt).getTime();
      if (runTime >= cutoffTime) {
        continue;
      }

      if (findingsText && (findingsText.includes(`runs/${run.runId}/`) || findingsText.includes(`"${run.runId}"`) || findingsText.includes(run.runId))) {
        result.preserved.push({
          runId: run.runId,
          path: run.path,
          reason: 'referenced in findings.json',
        });
        continue;
      }

      result.candidates.push({
        runId: run.runId,
        path: run.path,
        startedAt: run.startedAt,
        bytes: run.bytes,
      });

      if (preview) {
        result.reclaimedBytes += run.bytes;
      } else {
        const safeBoundary = resolve(this.root, siteId, 'runs');
        const resolvedTarget = resolve(run.path);
        const safeBoundaryPrefix = safeBoundary.endsWith(sep) ? safeBoundary : safeBoundary + sep;
        if (!resolvedTarget.startsWith(safeBoundaryPrefix) || resolvedTarget === safeBoundary) {
          result.failed.push({
            runId: run.runId,
            path: run.path,
            error: 'Security error: run path escapes runs boundary',
          });
          continue;
        }

        try {
          await rm(run.path, { recursive: true, force: true });
          result.pruned.push({
            runId: run.runId,
            path: run.path,
            bytes: run.bytes,
          });
          result.reclaimedBytes += run.bytes;
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          result.failed.push({
            runId: run.runId,
            path: run.path,
            error: message,
          });
          console.warn(`Warning: failed to delete '${run.path}': ${message}`);
        }
      }
    }

    return result;
  }

  private async writeAtomic(path: string, value: unknown): Promise<void> {
    await mkdir(dirname(path), { recursive: true });
    const temporary = `${path}.${randomUUID()}.tmp`;
    const contents = typeof value === 'string' ? value : `${JSON.stringify(value, null, 2)}\n`;
    await writeFile(temporary, contents, { flag: 'wx', mode: 0o600 });
    await rename(temporary, path);
  }
}
