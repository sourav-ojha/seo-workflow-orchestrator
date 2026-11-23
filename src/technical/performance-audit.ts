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
import type { WorkflowReporter } from '../workflow/runner.js';

export async function runPerformanceAuditForSite(site: SiteConfig, strategy: 'mobile' | 'desktop', urlListPath?: string, reporter?: WorkflowReporter) {
  const store = new LocalRunStore(site.storage.path); const run = await store.start(site.site.id);
  try {
    reporter?.onProgress?.('discover', `[1/2] Discovering in-scope URLs for ${site.site.id}...`);
    const urls = urlListPath ? parseUrlList(await readFile(urlListPath, 'utf8'), site.site.domain, site.discovery.maxPages).map((x) => x.url)
      : site.discovery.sitemap.enabled ? (await discoverFromSitemaps(site.discovery.sitemap.urls, site.site.domain, site.discovery.maxPages, site.discovery.include, site.discovery.exclude)).map((x) => x.url) : [];
    const filtered = applyUrlFilters([...new Set(urls)], site.discovery.include, site.discovery.exclude).slice(0, site.discovery.maxPages);
    if (!filtered.length) throw new Error('Performance audit has no in-scope URLs. Provide --url-list or configure a same-origin sitemap.');
    await store.writeInventory(run, filtered);
    reporter?.onProgress?.('discover', `✔ Discovered ${filtered.length} URLs (run: ${run.manifest.runId})`);

    reporter?.onProgress?.('performance', `[2/2] Running Unlighthouse performance audit (${strategy})...`);
    const result = await runPerformanceAudit({
      origin: site.site.domain,
      urls: filtered,
      outputDir: run.path,
      strategy,
      maxRoutes: site.discovery.maxPages,
      onLog: reporter?.onLog ? (chunk) => reporter.onLog!('unlighthouse', chunk) : undefined,
    });
    const jsonFiles = result.artifacts.filter((f) => /(^|\/)lighthouse\.json$/.test(f));
    if (!jsonFiles.length) throw new Error('Unlighthouse produced no Lighthouse JSON artifacts.');
    const rawReports = await Promise.all(jsonFiles.map(async (file) => JSON.parse(await readFile(join(result.rawDir, file), 'utf8')) as unknown));
    const firstReport = rawReports[0] as Record<string, unknown>;
    const records = normalizeLabReport(rawReports, strategy, { unlighthouse: result.toolVersion, lighthouse: typeof firstReport.lighthouseVersion === 'string' ? firstReport.lighthouseVersion : null }, result.sampleCount, result.selectedSample);
    const audited = new Set(records.map((record) => record.url));
    const complete = result.requestedUrls.every((url) => audited.has(url));
    const snapshot: PerformanceSnapshot = { schemaVersion: 1, runId: run.manifest.runId, status: complete ? 'complete' : 'partial', strategy, configFingerprint: result.configFingerprint, metrics: records };
    await store.writeArtifact(run, 'performance.json', snapshot);
    await store.writeArtifact(run, 'performance.md', renderPerformanceMarkdown(snapshot));
    await store.finish(run, snapshot.status, [{ name: 'discover', status: 'complete', itemCount: filtered.length }, { name: 'performance', status: snapshot.status, itemCount: records.length, ...(complete ? {} : { error: `Only ${records.length} of ${filtered.length} requested routes were audited; comparison is withheld.` }) }]);
    if (complete) {
      reporter?.onProgress?.('performance', `✔ Unlighthouse audit completed (${records.length} routes)`);
    } else {
      reporter?.onProgress?.('performance', `⚠ Unlighthouse audit completed with partial results (${records.length} routes)`);
    }
    return { ...snapshot, path: run.path };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    reporter?.onProgress?.('performance', `✖ Unlighthouse audit failed: ${message}`);
    await store.finish(run, 'failed', [{ name: 'performance', status: 'failed', error: message }]);
    throw new Error(`Performance run ${run.manifest.runId} failed: ${message}`);
  }
}

export async function compareLatestPerformance(site: SiteConfig) {
  const root = resolve(site.storage.path, site.site.id, 'runs');
  const dirs = (await readdir(root, { withFileTypes: true }).catch(() => [])).filter((d) => d.isDirectory()).map((d) => d.name).sort().reverse();
  const snapshots: PerformanceSnapshot[] = [];
  for (const dir of dirs) {
    try {
      const snapshot = JSON.parse(await readFile(join(root, dir, 'performance.json'), 'utf8')) as PerformanceSnapshot;
      if (snapshot.schemaVersion === 1 && snapshot.status === 'complete' && (snapshot.strategy === 'mobile' || snapshot.strategy === 'desktop')) snapshots.push(snapshot);
    } catch {}
  }
  for (let newest = 0; newest < snapshots.length; newest++) {
    for (let previous = newest + 1; previous < snapshots.length; previous++) {
      const a = snapshots[newest]!; const b = snapshots[previous]!;
      if (a.strategy !== b.strategy || a.configFingerprint !== b.configFingerprint) continue;
      const comparison = comparePerformanceRuns(b, a);
      if (comparison.comparable) return comparison;
    }
  }
  throw new Error('No two complete performance runs with matching strategy, configuration, and overlapping routes are available to compare.');
}
