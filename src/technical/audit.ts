import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { discoverFromSitemaps } from '../discovery/sitemap.js';
import { parseUrlList } from '../discovery/url-list.js';
import { applyUrlFilters } from '../discovery/filters.js';
import { LocalRunStore } from '../storage/local-run-store.js';
import type { SiteConfig } from '../config/schema.js';
import { SiteOneAdapter } from './siteone-adapter.js';
import { normalizeSiteOneReport, type TechnicalFinding } from './siteone-normalizer.js';
import { reconcileFindings } from './findings.js';
import { renderCsvReport, renderJsonReport, renderMarkdownReport } from './reports.js';
import type { WorkflowReporter } from '../workflow/runner.js';

async function readPriorFindings(path: string): Promise<TechnicalFinding[]> {
  try {
    const value: unknown = JSON.parse(await readFile(path, 'utf8'));
    if (!Array.isArray(value)) throw new Error(`Invalid findings index: ${path}`);
    return value as TechnicalFinding[];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

export async function runTechnicalAudit(
  site: SiteConfig,
  urlListPath?: string,
  reporter?: WorkflowReporter
): Promise<{ runId: string; status: 'complete' | 'partial' | 'failed'; findings: TechnicalFinding[]; path: string; error?: string }> {
  const store = new LocalRunStore(site.storage.path);
  const run = await store.start(site.site.id);
  const steps: { name: string; status: 'complete' | 'partial' | 'failed'; itemCount?: number; error?: string }[] = [];
  try {
    reporter?.onProgress?.('discover', `[1/2] Discovering in-scope URLs for ${site.site.id}...`);
    const candidates = urlListPath
      ? parseUrlList(await readFile(urlListPath, 'utf8'), site.site.domain, site.discovery.maxPages)
      : site.discovery.sitemap.enabled
        ? await discoverFromSitemaps(site.discovery.sitemap.urls, site.site.domain, site.discovery.maxPages, site.discovery.include, site.discovery.exclude)
        : [];
    const urls = applyUrlFilters([...new Set(candidates.map((item) => item.url))], site.discovery.include, site.discovery.exclude).slice(0, site.discovery.maxPages);
    if (!urls.length) throw new Error('Technical audit has no in-scope URLs. Provide --url-list or configure a same-origin sitemap.');
    steps.push({ name: 'discover', status: 'complete', itemCount: urls.length });
    await store.writeInventory(run, urls.map((url) => ({ url, sources: candidates.find((item) => item.url === url)?.sources ?? ['sitemap'] })));
    reporter?.onProgress?.('discover', `✔ Discovered ${urls.length} URLs (run: ${run.manifest.runId})`);

    reporter?.onProgress?.('technical', '[2/2] Running SiteOne technical crawl...');
    const toolResult = await new SiteOneAdapter().run({
      origin: site.site.domain,
      urls,
      outputDir: run.path,
      maxVisitedUrls: Math.min(1000, Math.max(urls.length, site.discovery.maxPages * 20)),
      onLog: reporter?.onLog ? (chunk) => reporter.onLog!('siteone', chunk) : undefined,
    });
    const normalized = normalizeSiteOneReport(toolResult.report, site.site.domain, join('runs', run.manifest.runId, 'raw', 'siteone.json'));
    const visited = new Set((toolResult.report.results as { url?: unknown }[]).map((item) => item?.url).filter((url): url is string => typeof url === 'string').map((url) => {
      try { return new URL(url).toString(); } catch { return ''; }
    }));
    const auditedUrls = urls.filter((url) => visited.has(url));
    const completed = auditedUrls.length === urls.length;
    const completeSitemapScope = !urlListPath
      && site.discovery.sitemap.enabled
      && site.discovery.include.length === 0
      && site.discovery.exclude.length === 0
      && candidates.length < site.discovery.maxPages
      && urls.length === candidates.length;
    const findingsPath = resolve(site.storage.path, site.site.id, 'findings.json');
    const previous = await readPriorFindings(findingsPath);
    const findings = reconcileFindings(previous, normalized.findings, { auditedUrls, completeSite: completed && completeSitemapScope });
    await store.writeArtifact(run, 'technical-findings.json', { schemaVersion: normalized.schemaVersion, toolVersion: toolResult.version, findings });
    await store.writeArtifact(run, 'report.json', renderJsonReport(findings));
    await store.writeArtifact(run, 'report.md', renderMarkdownReport(findings));
    await store.writeArtifact(run, 'report.csv', renderCsvReport(findings));
    await store.writeFindings(site.site.id, findings);
    steps.push({ name: 'technical', status: completed ? 'complete' : 'partial', itemCount: normalized.findings.length, ...(completed ? {} : { error: 'SiteOne did not return results for every requested URL; lifecycle resolution was withheld.' }) });
    await store.finish(run, completed ? 'complete' : 'partial', steps);
    if (completed) {
      reporter?.onProgress?.('technical', `✔ SiteOne crawl completed (${findings.length} findings)`);
    } else {
      reporter?.onProgress?.('technical', `⚠ SiteOne crawl completed with partial results (${findings.length} findings)`);
    }
    return { runId: run.manifest.runId, status: completed ? 'complete' : 'partial', findings, path: run.path, ...(completed ? {} : { error: 'SiteOne did not return results for every requested URL; lifecycle resolution was withheld.' }) };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    reporter?.onProgress?.('technical', `✖ SiteOne crawl failed: ${message}`);
    steps.push({ name: 'technical', status: 'failed', error: message });
    await store.finish(run, 'failed', steps);
    return { runId: run.manifest.runId, status: 'failed', findings: [], path: run.path, error: message };
  }
}

export async function readFindings(site: SiteConfig): Promise<TechnicalFinding[]> {
  return readPriorFindings(resolve(site.storage.path, site.site.id, 'findings.json'));
}
