import { describe, expect, it } from 'vitest';
import { normalizeLabReport } from '../src/technical/performance-normalizer.js';
import { comparePerformanceRuns, type PerformanceSnapshot } from '../src/technical/performance-comparison.js';
import { runPerformanceAudit } from '../src/technical/performance-adapter.js';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compareLatestPerformance } from '../src/technical/performance-audit.js';

describe('lab performance records', () => {
  it('normalizes scores, metrics, missing INP and labels records as lab data', () => {
    const [record] = normalizeLabReport([{ url: 'https://example.test/', categories: { performance: { score: 0.91 } }, audits: { 'largest-contentful-paint': { numericValue: 1200 }, 'cumulative-layout-shift': { numericValue: 0.02 } } }], 'mobile', {}, 3, 'median');
    expect(record).toMatchObject({ dataKind: 'lab', strategy: 'mobile', sampleCount: 3, selectedSample: 'median', scores: { performance: 91 }, metrics: { lcpMs: 1200, inpMs: null, cls: 0.02 } });
  });

  it('retains every route and emits one aggregate record', () => {
    const records = normalizeLabReport([{ requestedUrl: 'https://example.test/a', lighthouseVersion: '13', categories: {}, audits: {} }, { requestedUrl: 'https://example.test/b', lighthouseVersion: '13', categories: {}, audits: {} }], 'desktop');
    expect(records.map((record) => record.url)).toEqual(['https://example.test/a', 'https://example.test/b', '__aggregate__']);
  });

  it('refuses incomplete and mismatched runs, compares compatible runs', () => {
    const metric = normalizeLabReport([{ url: 'https://example.test/', scores: { performance: 0.8 }, audits: { 'largest-contentful-paint': 1000 } }], 'mobile');
    const base: PerformanceSnapshot = { schemaVersion: 1, runId: 'a', status: 'complete', strategy: 'mobile', configFingerprint: 'same', metrics: metric };
    expect(comparePerformanceRuns(base, { ...base, strategy: 'desktop' }).comparable).toBe(false);
    expect(comparePerformanceRuns(base, { ...base, configFingerprint: 'changed' }).comparable).toBe(false);
    expect(comparePerformanceRuns(base, { ...base, status: 'partial' }).comparable).toBe(false);
    expect(comparePerformanceRuns(base, { ...base, runId: 'b' }).changes).toHaveLength(14);
  });

  it('rejects malformed Unlighthouse reports', () => {
    expect(() => normalizeLabReport({ unexpected: true }, 'mobile')).toThrow(/no route records/);
  });

  it('runs the CI reporter with bounded explicit URLs and preserves its JSON output', async () => {
    const root = await mkdtemp(join(tmpdir(), 'performance-'));
    const cache = join(root, 'cache'); await mkdir(cache, { mode: 0o700 });
    const bin = join(root, 'fake-unlighthouse-ci.mjs');
    await writeFile(bin, `#!/usr/bin/env node\nimport fs from 'node:fs'; import path from 'node:path'; const a=process.argv.slice(2); const out=a[a.indexOf('--output-path')+1]; fs.mkdirSync(out,{recursive:true}); fs.writeFileSync(path.join(out,'ci-result.json'),'[]');\n`, { mode: 0o700 });
    const result = await runPerformanceAudit({ origin: 'https://example.test', urls: ['https://example.test/a', 'https://example.test/b'], outputDir: root, strategy: 'mobile', binary: bin, cacheDir: cache, maxRoutes: 1 });
    expect(result.requestedUrls).toEqual(['https://example.test/a']);
    expect(await readFile(join(result.rawDir, 'ci-result.json'), 'utf8')).toBe('[]');
    const desktop = await runPerformanceAudit({ origin: 'https://example.test', urls: ['https://example.test/a'], outputDir: root, strategy: 'desktop', binary: bin, cacheDir: cache, maxRoutes: 1 });
    expect(desktop.configFingerprint).not.toBe(result.configFingerprint);
  });

  it('requires a private runtime cache directory', async () => {
    const root = await mkdtemp(join(tmpdir(), 'performance-cache-'));
    const cache = join(root, 'public-cache'); await mkdir(cache, { mode: 0o755 });
    await expect(runPerformanceAudit({ origin: 'https://example.test', urls: ['https://example.test/'], outputDir: root, strategy: 'mobile', binary: '/missing/unlighthouse', cacheDir: cache })).rejects.toThrow(/must be private/);
  });

  it('selects the newest compatible complete pair while skipping partial and different-strategy runs', async () => {
    const root = await mkdtemp(join(tmpdir(), 'performance-history-'));
    const runs = join(root, 'example', 'runs'); await mkdir(runs, { recursive: true });
    const metric = normalizeLabReport([{ requestedUrl: 'https://example.test/', lighthouseVersion: '13', categories: { performance: { score: 0.9 } }, audits: {} }], 'mobile');
    const snapshot = (runId: string, status: 'complete' | 'partial', strategy: 'mobile' | 'desktop', fingerprint: string): PerformanceSnapshot => ({ schemaVersion: 1, runId, status, strategy, configFingerprint: fingerprint, metrics: metric.map((r) => ({ ...r, strategy })) });
    for (const [id, value] of [
      ['2026-01-04-newest-partial', snapshot('p', 'partial', 'mobile', 'same')],
      ['2026-01-03-desktop', snapshot('d', 'complete', 'desktop', 'desktop')],
      ['2026-01-02-mobile', snapshot('m2', 'complete', 'mobile', 'same')],
      ['2026-01-01-mobile', snapshot('m1', 'complete', 'mobile', 'same')],
    ] as const) { const dir = join(runs, id); await mkdir(dir); await writeFile(join(dir, 'performance.json'), JSON.stringify(value)); }
    const result = await compareLatestPerformance({ version: 1, site: { id: 'example', name: 'Example', domain: 'https://example.test' }, discovery: { sitemap: { enabled: false, urls: [] }, include: [], exclude: [], maxPages: 1 }, storage: { type: 'local', path: root } });
    expect(result.comparable).toBe(true);
    expect(result.strategy).toBe('mobile');
  });
});
