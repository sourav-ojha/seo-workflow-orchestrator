import { readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { SiteConfig } from '../config/schema.js';
import { discoverFromSitemaps } from '../discovery/sitemap.js';
import { parseUrlList } from '../discovery/url-list.js';
import { applyUrlFilters } from '../discovery/filters.js';
import { LocalRunStore } from '../storage/local-run-store.js';
import { runPerformanceAudit } from './performance-adapter.js';
import { normalizeLabReport } from './performance-normalizer.js';
import { comparePerformanceRuns, type PerformanceSnapshot } from './performance-comparison.js';
import { renderPerformanceMarkdown } from './performance-reports.js';

export async function runPerformanceAuditForSite(site: SiteConfig, strategy: 'mobile' | 'desktop', urlListPath?: string) {
  const store = new LocalRunStore(site.storage.path); const run = await store.start(site.site.id);
  const urls = urlListPath ? parseUrlList(await readFile(urlListPath, 'utf8'), site.site.domain, site.discovery.maxPages).map((x) => x.url)
    : site.discovery.sitemap.enabled ? (await discoverFromSitemaps(site.discovery.sitemap.urls, site.site.domain, site.discovery.maxPages, site.discovery.include, site.discovery.exclude)).map((x) => x.url) : [];
  const filtered = applyUrlFilters([...new Set(urls)], site.discovery.include, site.discovery.exclude).slice(0, site.discovery.maxPages);
  try {
    if (!filtered.length) throw new Error('Performance audit has no in-scope URLs. Provide --url-list or configure a same-origin sitemap.');
    await store.writeInventory(run, filtered);
    const result = await runPerformanceAudit({ origin: site.site.domain, urls: filtered, outputDir: run.path, strategy, maxRoutes: site.discovery.maxPages });
    const jsonFile = result.artifacts.find((f) => /(^|\/)lighthouse\.json$/.test(f)) ?? result.artifacts.find((f) => f.endsWith('.json'));
    if (!jsonFile) throw new Error('Unlighthouse JSON reporter did not produce a JSON artifact.');
    const raw = JSON.parse(await readFile(join(result.rawDir, jsonFile), 'utf8'));
    const records = normalizeLabReport(raw, strategy, { unlighthouse: result.toolVersion, lighthouse: typeof raw.lighthouseVersion === 'string' ? raw.lighthouseVersion : null }, result.sampleCount, result.selectedSample);
    const audited = new Set(records.map((record) => record.url));
    const complete = result.requestedUrls.every((url) => audited.has(url));
    const snapshot: PerformanceSnapshot = { schemaVersion: 1, runId: run.manifest.runId, status: complete ? 'complete' : 'partial', strategy, configFingerprint: result.configFingerprint, metrics: records };
    await store.writeArtifact(run, 'performance.json', snapshot);
    await store.writeArtifact(run, 'performance.md', renderPerformanceMarkdown(snapshot));
    await store.finish(run, snapshot.status, [{ name: 'discover', status: 'complete', itemCount: filtered.length }, { name: 'performance', status: snapshot.status, itemCount: records.length, ...(complete ? {} : { error: `Only ${records.length} of ${filtered.length} requested routes were audited; comparison is withheld.` }) }]);
    return { ...snapshot, path: run.path };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await store.finish(run, 'failed', [{ name: 'performance', status: 'failed', error: message }]);
    throw new Error(`Performance run ${run.manifest.runId} failed: ${message}`);
  }
}

export async function compareLatestPerformance(site: SiteConfig) {
  const root = resolve(site.storage.path, site.site.id, 'runs');
  const dirs = (await readdir(root, { withFileTypes: true }).catch(() => [])).filter((d) => d.isDirectory()).map((d) => d.name).sort().reverse();
  const snapshots: PerformanceSnapshot[] = [];
  for (const dir of dirs) { try { snapshots.push(JSON.parse(await readFile(join(root, dir, 'performance.json'), 'utf8')) as PerformanceSnapshot); } catch {} if (snapshots.length === 2) break; }
  if (snapshots.length < 2) throw new Error('At least two performance runs are required for comparison.');
  return comparePerformanceRuns(snapshots[1]!, snapshots[0]!);
}
