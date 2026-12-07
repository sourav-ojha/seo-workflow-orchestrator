import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { SiteConfig } from '../config/schema.js';
import { LocalRunStore, type RunStep } from '../storage/local-run-store.js';
import { discoverFromSitemaps } from '../discovery/sitemap.js';
import { parseUrlList } from '../discovery/url-list.js';
import { applyUrlFilters } from '../discovery/filters.js';
import { SiteOneAdapter } from '../technical/siteone-adapter.js';
import { normalizeSiteOneReport, type TechnicalFinding } from '../technical/siteone-normalizer.js';
import { reconcileFindings } from '../technical/findings.js';
import { readFindings } from '../technical/audit.js';
import { runPerformanceAudit } from '../technical/performance-adapter.js';
import { normalizeLabReport, type LabMetricRecord } from '../technical/performance-normalizer.js';
import { FileOAuthCredentialStore } from '../search/credentials/file-store.js';
import { TokenManager } from '../search/credentials/token-manager.js';
import { SearchConsoleAdapter } from '../search/adapter/gsc-adapter.js';
import { normalizeSearchData } from '../search/normalizer/normalizer.js';
import type { SearchMetricsSnapshot } from '../search/normalizer/types.js';
import { detectOpportunities } from '../search/opportunities/rules.js';
import type { Opportunity } from '../search/opportunities/types.js';
import { redactTokens } from '../search/credentials/redact.js';
import { CruxAdapter, type CruxQueryResult } from '../performance/crux-adapter.js';
import { inspectPagesArchitectureAndSchemas } from '../architecture/page-inspector.js';
import type { LinkGraphReport } from '../architecture/types.js';
import { ONPAGE_RULE_IDS } from '../technical/onpage-rules.js';
import { buildClusters, attachAlignment, type PageCluster } from '../search/clusters.js';
import { fetchPageTextFacts } from '../search/page-facts.js';
import { inspectUrls, indexingFindings, isIndexingFinding } from '../search/inspection/url-inspection.js';
import type { ParsedSchemaItem } from '../technical/structured-data-types.js';
import {
  renderConsolidatedMarkdownReport,
  renderConsolidatedJsonReport,
  renderOpportunitiesCsvReport,
} from '../reporting/consolidated-reports.js';
import { renderCsvReport } from '../technical/reports.js';

export interface WorkflowReporter {
  onProgress?: (step: 'discover' | 'technical' | 'architecture' | 'performance' | 'search', message: string) => void;
  onLog?: (source: 'siteone' | 'unlighthouse' | 'search' | 'discovery', chunk: string) => void;
}

export interface WorkflowCustomRunners {
  discoveryFn?: (site: SiteConfig, urlListPath?: string) => Promise<string[]>;
  technicalFn?: (site: SiteConfig, urls: string[], runPath: string) => Promise<{ status: 'complete' | 'partial'; findings: TechnicalFinding[] }>;
  performanceFn?: (site: SiteConfig, urls: string[], runPath: string) => Promise<{ status: 'complete' | 'partial'; metrics: LabMetricRecord[] }>;
  searchFn?: (site: SiteConfig, urls: string[], runPath: string) => Promise<{ status: 'complete' | 'partial'; snapshot: SearchMetricsSnapshot; opportunities: Opportunity[] }>;
}

export interface WorkflowResult {
  runId: string;
  status: 'complete' | 'partial' | 'failed';
  runPath: string;
  incompleteDomains: string[];
  errors: Record<string, string>;
  technicalFindings: TechnicalFinding[];
  performanceRecords: LabMetricRecord[];
  searchSnapshot?: SearchMetricsSnapshot;
  opportunities: Opportunity[];
  crux?: CruxQueryResult;
  linkGraph?: LinkGraphReport;
  schemas?: ParsedSchemaItem[];
}

/** Findings produced by the HTML inspection pass (not by SiteOne). Reconciled separately. */
const INSPECTION_RULE_IDS = new Set<string>(['seo.og_image_missing', ...ONPAGE_RULE_IDS]);
function isInspectionFinding(finding: TechnicalFinding): boolean {
  return finding.ruleId.startsWith('seo.schema_') || INSPECTION_RULE_IDS.has(finding.ruleId);
}

function formatDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export async function runAuditWorkflow(
  site: SiteConfig,
  customRunners?: WorkflowCustomRunners,
  urlListPath?: string,
  reporter?: WorkflowReporter
): Promise<WorkflowResult> {
  const store = new LocalRunStore(site.storage.path);
  const run = await store.start(site.site.id);

  const steps: RunStep[] = [];
  const incompleteDomains: string[] = [];
  const errors: Record<string, string> = {};

  let technicalFindings: TechnicalFinding[] = [];
  let performanceRecords: LabMetricRecord[] = [];
  let searchSnapshot: SearchMetricsSnapshot | undefined;
  let opportunities: Opportunity[] = [];
  let cruxResult: CruxQueryResult | undefined;
  let linkGraphReport: LinkGraphReport | undefined;
  let schemasList: ParsedSchemaItem[] = [];
  const previousFindings = await readFindings(site);
  let technicalProduced = false;
  let inspectionFindings: TechnicalFinding[] | undefined;
  let persistedFindings: TechnicalFinding[] = previousFindings;
  let clusters: PageCluster[] = [];

  // Step 1: Discovery
  let urls: string[] = [];
  let completeSitemapScope = false;
  reporter?.onProgress?.('discover', `[1/4] Discovering in-scope URLs for ${site.site.id}...`);
  try {
    if (customRunners?.discoveryFn) {
      urls = await customRunners.discoveryFn(site, urlListPath);
    } else {
      const candidates = urlListPath
        ? parseUrlList(await readFile(urlListPath, 'utf8'), site.site.domain, site.discovery.maxPages)
        : site.discovery.sitemap.enabled
          ? await discoverFromSitemaps(site.discovery.sitemap.urls, site.site.domain, site.discovery.maxPages, site.discovery.include, site.discovery.exclude)
          : [];
      urls = applyUrlFilters([...new Set(candidates.map((c) => c.url))], site.discovery.include, site.discovery.exclude).slice(0, site.discovery.maxPages);
      // Absence of a finding may only resolve site-wide findings when the whole sitemap was in scope.
      completeSitemapScope = !urlListPath
        && site.discovery.sitemap.enabled
        && site.discovery.include.length === 0
        && site.discovery.exclude.length === 0
        && candidates.length < site.discovery.maxPages
        && urls.length === candidates.length;
    }

    if (!urls.length) {
      throw new Error('Audit workflow discovered no in-scope URLs.');
    }

    await store.writeInventory(run, urls.map((u) => ({ url: u, sources: ['workflow'] })));
    steps.push({ name: 'discover', status: 'complete', itemCount: urls.length });
    reporter?.onProgress?.('discover', `✔ Discovered ${urls.length} URLs (run: ${run.manifest.runId})`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    steps.push({ name: 'discover', status: 'failed', error: message });
    incompleteDomains.push('discover');
    errors.discover = message;
    reporter?.onProgress?.('discover', `✖ Discovery failed: ${message}`);
    await store.finish(run, 'failed', steps);
    return {
      runId: run.manifest.runId,
      status: 'failed',
      runPath: run.path,
      incompleteDomains,
      errors,
      technicalFindings: [],
      performanceRecords: [],
      opportunities: [],
    };
  }

  // Step 2: Technical SEO
  if (site.audits?.technical !== false && site.integrations?.siteone?.enabled !== false) {
    reporter?.onProgress?.('technical', '[2/4] Running SiteOne technical crawl...');
    try {
      let technicalStatus: 'complete' | 'partial' = 'complete';
      if (customRunners?.technicalFn) {
        const res = await customRunners.technicalFn(site, urls, run.path);
        technicalFindings = res.findings;
        technicalStatus = res.status;
        steps.push({ name: 'technical', status: res.status, itemCount: technicalFindings.length });
        if (res.status === 'partial') incompleteDomains.push('technical');
      } else {
        const toolResult = await new SiteOneAdapter().run({
          origin: site.site.domain,
          urls,
          outputDir: run.path,
          maxVisitedUrls: Math.min(1000, Math.max(urls.length, site.discovery.maxPages * 20)),
          onLog: reporter?.onLog ? (chunk) => reporter.onLog!('siteone', chunk) : undefined,
        });
        const normalized = normalizeSiteOneReport(toolResult.report, site.site.domain, join('runs', run.manifest.runId, 'raw', 'siteone.json'));
        const previous = previousFindings.filter((f) => !isInspectionFinding(f) && !isIndexingFinding(f));
        const visited = new Set((toolResult.report.results as { url?: unknown }[]).map((item) => item?.url).filter((u): u is string => typeof u === 'string').map((u) => {
          try { return new URL(u).toString(); } catch { return ''; }
        }));
        const auditedUrls = urls.filter((u) => visited.has(u));
        const crawlComplete = auditedUrls.length === urls.length;
        technicalFindings = reconcileFindings(previous, normalized.findings, { auditedUrls, completeSite: crawlComplete && completeSitemapScope });
        technicalStatus = crawlComplete ? 'complete' : 'partial';
        if (!crawlComplete) incompleteDomains.push('technical');
        steps.push({ name: 'technical', status: technicalStatus, itemCount: technicalFindings.length, ...(crawlComplete ? {} : { error: 'SiteOne did not return results for every requested URL; lifecycle resolution was withheld.' }) });
      }
      technicalProduced = true;
      if (technicalStatus === 'partial') {
        reporter?.onProgress?.('technical', `⚠ SiteOne crawl completed with partial results (${technicalFindings.length} findings)`);
      } else {
        reporter?.onProgress?.('technical', `✔ SiteOne crawl completed (${technicalFindings.length} findings)`);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      steps.push({ name: 'technical', status: 'failed', error: message });
      incompleteDomains.push('technical');
      errors.technical = message;
      reporter?.onProgress?.('technical', `✖ SiteOne crawl failed: ${message}`);
    }
  } else {
    reporter?.onProgress?.('technical', 'Skipping SiteOne technical crawl (disabled)');
    steps.push({ name: 'technical', status: 'skipped' });
  }

  // Step 2b: Architecture & Structured Data (JSON-LD) Validation
  if (site.audits?.technical !== false && (site.integrations?.linkGraph?.enabled !== false || site.integrations?.structuredData?.enabled !== false)) {
    try {
      const inspection = await inspectPagesArchitectureAndSchemas({
        urls,
        origin: site.site.domain,
        siteId: site.site.id,
        sitemapUrls: site.discovery.sitemap.enabled ? site.discovery.sitemap.urls : [],
      });
      linkGraphReport = inspection.linkGraph;
      schemasList = inspection.schemas;
      await store.writeArtifact(run, 'links.json', linkGraphReport);
      const reachableUrls = urls.filter((u) => !inspection.unreachable.some((p) => p.url === u));
      inspectionFindings = reconcileFindings(
        previousFindings.filter(isInspectionFinding),
        inspection.findings,
        { auditedUrls: reachableUrls, completeSite: inspection.unreachable.length === 0 },
      );
      if (inspection.unreachable.length > 0) {
        const detail = inspection.unreachable.slice(0, 5).map((p) => `${p.url} (${p.reason})`).join('; ');
        steps.push({ name: 'architecture', status: 'partial', itemCount: inspection.findings.length, error: `${inspection.unreachable.length} page(s) unreachable: ${detail}` });
        incompleteDomains.push('architecture');
        reporter?.onProgress?.('architecture', `⚠ Architecture & schemas analyzed with ${inspection.unreachable.length} unreachable page(s); link graph may be incomplete`);
      } else {
        steps.push({ name: 'architecture', status: 'complete', itemCount: inspection.findings.length });
        reporter?.onProgress?.('architecture', `✔ Architecture & schemas analyzed (${linkGraphReport.orphanPages.length} orphans, ${schemasList.length} schemas)`);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      steps.push({ name: 'architecture', status: 'failed', error: message });
      incompleteDomains.push('architecture');
      errors.architecture = message;
      reporter?.onProgress?.('architecture', `⚠ Architecture & schema inspection failed: ${message}`);
    }
  } else {
    steps.push({ name: 'architecture', status: 'skipped' });
  }

  // Persist findings once: SiteOne findings and inspection findings are reconciled independently
  // so neither pass can resolve or duplicate the other's findings.
  if (technicalProduced || inspectionFindings) {
    const siteOnePart = technicalProduced ? technicalFindings : previousFindings.filter((f) => !isInspectionFinding(f) && !isIndexingFinding(f));
    const inspectionPart = inspectionFindings ?? previousFindings.filter(isInspectionFinding);
    if (inspectionFindings) technicalFindings = [...technicalFindings, ...inspectionFindings];
    await store.writeArtifact(run, 'technical-findings.json', { schemaVersion: 1, findings: technicalFindings });
    persistedFindings = [...siteOnePart, ...inspectionPart, ...previousFindings.filter(isIndexingFinding)].sort((x, y) => x.id.localeCompare(y.id));
    await store.writeFindings(site.site.id, persistedFindings);
  }

  // Step 3: Performance (Lab)
  if (site.audits?.performance !== false && site.integrations?.unlighthouse?.enabled !== false) {
    const configuredStrategies = site.integrations?.unlighthouse?.strategy;
    const perfStrategy: 'mobile' | 'desktop' = (Array.isArray(configuredStrategies) && configuredStrategies.includes('mobile'))
      ? 'mobile'
      : (Array.isArray(configuredStrategies) && configuredStrategies[0] === 'desktop')
        ? 'desktop'
        : 'mobile';
    let perfConfigFingerprint = `${perfStrategy}-${site.discovery.maxPages}`;
    if (Array.isArray(configuredStrategies) && configuredStrategies.length > 1) {
      reporter?.onProgress?.('performance', `ℹ Multiple strategies configured (${configuredStrategies.join(', ')}); the full audit runs ${perfStrategy} only. Run 'seo audit ${site.site.id} --type performance --strategy desktop' for the other.`);
    }
    reporter?.onProgress?.('performance', `[3/4] Running Unlighthouse performance audit (${perfStrategy})...`);
    try {
      let perfStatus: 'complete' | 'partial' = 'complete';
      if (customRunners?.performanceFn) {
        const res = await customRunners.performanceFn(site, urls, run.path);
        performanceRecords = res.metrics;
        perfStatus = res.status;
        steps.push({ name: 'performance', status: res.status, itemCount: performanceRecords.length });
        if (res.status === 'partial') incompleteDomains.push('performance');
      } else {
        const result = await runPerformanceAudit({
          origin: site.site.domain,
          urls,
          outputDir: run.path,
          strategy: perfStrategy,
          maxRoutes: site.discovery.maxPages,
          onLog: reporter?.onLog ? (chunk) => reporter.onLog!('unlighthouse', chunk) : undefined,
        });
        perfConfigFingerprint = result.configFingerprint;
        const jsonFiles = result.artifacts.filter((f) => /(^|\/)lighthouse\.json$/.test(f));
        if (jsonFiles.length) {
          const rawReports = await Promise.all(jsonFiles.map(async (file) => JSON.parse(await readFile(join(result.rawDir, file), 'utf8')) as unknown));
          const firstReport = rawReports[0] as Record<string, unknown>;
          performanceRecords = normalizeLabReport(rawReports, perfStrategy, { unlighthouse: result.toolVersion, lighthouse: typeof firstReport?.lighthouseVersion === 'string' ? firstReport.lighthouseVersion : null }, result.sampleCount, result.selectedSample);
          const audited = new Set(performanceRecords.map((r) => r.url));
          const complete = result.requestedUrls.every((url) => audited.has(url));
          perfStatus = complete ? 'complete' : 'partial';
          if (!complete) incompleteDomains.push('performance');
          steps.push({ name: 'performance', status: perfStatus, itemCount: performanceRecords.length });
        } else {
          throw new Error('Unlighthouse produced no report artifacts');
        }
      }
      await store.writeArtifact(run, 'performance.json', {
        schemaVersion: 1,
        runId: run.manifest.runId,
        status: perfStatus,
        strategy: perfStrategy,
        configFingerprint: perfConfigFingerprint,
        metrics: performanceRecords,
      });
      if (perfStatus === 'partial') {
        reporter?.onProgress?.('performance', `⚠ Unlighthouse audit completed with partial results (${performanceRecords.length} routes)`);
      } else {
        reporter?.onProgress?.('performance', `✔ Unlighthouse audit completed (${performanceRecords.length} routes)`);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      steps.push({ name: 'performance', status: 'failed', error: message });
      incompleteDomains.push('performance');
      errors.performance = message;
      reporter?.onProgress?.('performance', `✖ Unlighthouse audit failed: ${message}`);
    }
  } else {
    reporter?.onProgress?.('performance', 'Skipping Unlighthouse performance audit (disabled)');
    steps.push({ name: 'performance', status: 'skipped' });
  }

  // Step 3b: Google CrUX (Field Data)
  const cruxApiKey = site.integrations?.crux?.apiKey || process.env.GOOGLE_CRUX_API_KEY || process.env.CRUX_API_KEY;
  if (site.integrations?.crux?.enabled && !cruxApiKey) {
    // The CrUX API rejects unauthenticated calls; a missing key is configuration, not a failed audit.
    steps.push({ name: 'crux', status: 'skipped' });
    reporter?.onProgress?.('performance', '⚠ CrUX enabled but no GOOGLE_CRUX_API_KEY set; skipping field data');
  } else if (site.integrations?.crux?.enabled) {
    try {
      const cruxAdapter = new CruxAdapter();
      cruxResult = await cruxAdapter.query({
        url: site.site.domain,
        apiKey: cruxApiKey,
        fallbackToOrigin: true,
        outputDir: run.path,
        formFactor: site.integrations.crux.formFactor ?? 'ALL_FORM_FACTORS',
      });
      await store.writeArtifact(run, 'crux.json', cruxResult);
      steps.push({ name: 'crux', status: 'complete' });
      reporter?.onProgress?.('performance', `✔ CrUX field data evaluated (${cruxResult.status})`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      steps.push({ name: 'crux', status: 'failed', error: message });
      incompleteDomains.push('crux');
      errors.crux = message;
      reporter?.onProgress?.('performance', `⚠ CrUX field data query failed: ${message}`);
    }
  }

  // Step 4: Search Console & Deterministic Opportunities
  if (site.audits?.searchPerformance !== false && site.integrations?.searchConsole?.enabled) {
    reporter?.onProgress?.('search', '[4/4] Evaluating Search Console opportunities...');
    try {
      let searchStatus: 'complete' | 'partial' = 'complete';
      if (customRunners?.searchFn) {
        const res = await customRunners.searchFn(site, urls, run.path);
        searchSnapshot = res.snapshot;
        opportunities = res.opportunities;
        searchStatus = res.status;
        steps.push({ name: 'search', status: res.status, itemCount: opportunities.length });
        if (res.status === 'partial') incompleteDomains.push('search');
      } else {
        const credStore = new FileOAuthCredentialStore(site.storage.path);
        const clientId = process.env.GOOGLE_CLIENT_ID ?? '';
        const clientSecret = process.env.GOOGLE_CLIENT_SECRET ?? '';
        const tokenManager = new TokenManager(credStore, { clientId, clientSecret });
        const accessToken = await tokenManager.getValidAccessToken(site.site.id);
        const property = site.integrations.searchConsole.property ?? `sc-domain:${new URL(site.site.domain).hostname}`;

        const windowDays = site.search?.windowDays ?? 28;
        const day = 24 * 3600 * 1000;
        const end = new Date(Date.now() - 2 * day); // 2 days ago for final GSC data
        const endDate = formatDate(end);
        const startDate = formatDate(new Date(end.getTime() - (windowDays - 1) * day));
        const priorEnd = new Date(end.getTime() - windowDays * day);
        const priorEndDate = formatDate(priorEnd);
        const priorStartDate = formatDate(new Date(priorEnd.getTime() - (windowDays - 1) * day));

        const adapter = new SearchConsoleAdapter();
        const currentQueryRes = await adapter.query({
          property,
          accessToken,
          startDate,
          endDate,
          dimensions: ['query'],
          dataState: site.integrations.searchConsole.dataState ?? 'final',
          outputDir: run.path,
        });
        const currentPageRes = await adapter.query({
          property,
          accessToken,
          startDate,
          endDate,
          dimensions: ['page'],
          dataState: site.integrations.searchConsole.dataState ?? 'final',
          outputDir: run.path,
        });
        const currentPairRes = await adapter.query({
          property,
          accessToken,
          startDate,
          endDate,
          dimensions: ['query', 'page'],
          dataState: site.integrations.searchConsole.dataState ?? 'final',
          outputDir: run.path,
        });

        const priorPageRes = await adapter.query({
          property,
          accessToken,
          startDate: priorStartDate,
          endDate: priorEndDate,
          dimensions: ['page'],
          dataState: 'final',
          outputDir: run.path,
        });

        searchSnapshot = normalizeSearchData({
          siteId: site.site.id,
          property,
          dateRange: { startDate, endDate },
          dataState: site.integrations.searchConsole.dataState ?? 'final',
          rawByQuery: currentQueryRes.rows,
          rawByPage: currentPageRes.rows,
          rawByQueryAndPage: currentPairRes.rows,
          inventoryUrls: urls,
        });

        const priorSnapshot = normalizeSearchData({
          siteId: site.site.id,
          property,
          dateRange: { startDate: priorStartDate, endDate: priorEndDate },
          rawByPage: priorPageRes.rows,
        });

        opportunities = detectOpportunities(searchSnapshot, priorSnapshot, site.search?.opportunities, {
          brandTerms: site.search?.brandTerms ?? [],
          ctrCurve: site.search?.ctrCurve,
        });
        steps.push({ name: 'search', status: 'complete', itemCount: opportunities.length });

        // Query clusters per page, with a check of whether each page's own text uses the searched words.
        // Isolated so a clustering problem can never discard the search results above.
        try {
          clusters = buildClusters(searchSnapshot, { brandTerms: site.search?.brandTerms ?? [], ctrCurve: site.search?.ctrCurve });
          try {
            attachAlignment(clusters, await fetchPageTextFacts(clusters.slice(0, 10).map((c) => c.page)));
          } catch {
            // alignment is optional context
          }
          await store.writeArtifact(run, 'clusters.json', { schemaVersion: 1, clusters });
        } catch (err) {
          reporter?.onProgress?.('search', `⚠ Query clusters skipped: ${redactTokens(err instanceof Error ? err.message : String(err))}`);
        }

        // Per-URL indexing status. Non-fatal: a failure here must not hide the search results.
        if (site.integrations.searchConsole.inspection?.enabled !== false) {
          try {
            const maxUrls = site.integrations.searchConsole.inspection?.maxUrls ?? 200;
            reporter?.onProgress?.('search', `Inspecting indexing status for up to ${Math.min(maxUrls, urls.length)} URLs...`);
            const inspected = await inspectUrls({ accessToken, property, urls, maxUrls });
            const fresh = indexingFindings(inspected.statuses, site.site.id);
            const inspectedUrls = inspected.statuses.filter((st) => st.verdict !== 'ERROR').map((st) => st.url);
            const reconciled = reconcileFindings(previousFindings.filter(isIndexingFinding), fresh, { auditedUrls: inspectedUrls, completeSite: false });
            persistedFindings = [...persistedFindings.filter((f) => !isIndexingFinding(f)), ...reconciled].sort((x, y) => x.id.localeCompare(y.id));
            await store.writeFindings(site.site.id, persistedFindings);
            technicalFindings = [...technicalFindings, ...reconciled];
            await store.writeArtifact(run, 'indexing.json', { schemaVersion: 1, property, skipped: inspected.skipped, quotaExceeded: inspected.quotaExceeded, statuses: inspected.statuses });
            const failed = inspected.statuses.filter((st) => st.verdict === 'ERROR').length;
            const incomplete = failed > 0 || inspected.quotaExceeded || inspected.skipped > 0;
            const note = inspected.quotaExceeded ? 'Search Console quota exceeded; remaining URLs were not inspected' : failed ? `${failed} URL(s) could not be inspected` : `${inspected.skipped} URL(s) over the inspection cap were not inspected`;
            steps.push({ name: 'indexing', status: incomplete ? 'partial' : 'complete', itemCount: inspected.statuses.length, ...(incomplete ? { error: note } : {}) });
            if (incomplete) incompleteDomains.push('indexing');
            reporter?.onProgress?.('search', `✔ Indexing inspected (${inspected.statuses.length - failed} ok, ${failed} failed, ${inspected.skipped} over cap)`);
          } catch (err) {
            const message = redactTokens(err instanceof Error ? err.message : String(err));
            steps.push({ name: 'indexing', status: 'failed', error: message });
            incompleteDomains.push('indexing');
            errors.indexing = message;
            reporter?.onProgress?.('search', `✖ Indexing inspection failed: ${message}`);
          }
        }
      }

      if (searchSnapshot) {
        await store.writeArtifact(run, 'search.json', searchSnapshot);
      }
      await store.writeArtifact(run, 'opportunities.json', opportunities);
      if (searchStatus === 'partial') {
        reporter?.onProgress?.('search', `⚠ Search opportunities evaluated with partial results (${opportunities.length} opportunities)`);
      } else {
        reporter?.onProgress?.('search', `✔ Search opportunities evaluated (${opportunities.length} opportunities)`);
      }
    } catch (err) {
      const message = redactTokens(err instanceof Error ? err.message : String(err));
      steps.push({ name: 'search', status: 'failed', error: message });
      incompleteDomains.push('search');
      errors.search = message;
      reporter?.onProgress?.('search', `✖ Search Console evaluation failed: ${message}`);
    }
  } else {
    reporter?.onProgress?.('search', 'Skipping Search Console evaluation (disabled)');
    steps.push({ name: 'search', status: 'skipped' });
  }

  // Step 5: Normalize
  steps.push({ name: 'normalize', status: 'complete' });

  // Step 6: Snapshot
  const snapshotData = {
    schemaVersion: 1,
    siteId: site.site.id,
    runId: run.manifest.runId,
    timestamp: new Date().toISOString(),
    status: incompleteDomains.length ? 'partial' : 'complete',
    incompleteDomains,
    technicalFindingCount: technicalFindings.length,
    performanceRecordCount: performanceRecords.length,
    searchOpportunitiesCount: opportunities.length,
  };
  await store.writeArtifact(run, 'snapshot.json', snapshotData);
  steps.push({ name: 'snapshot', status: 'complete' });

  // Step 7: Report
  const attempted = steps.filter((step) => !['discover', 'crux', 'normalize', 'snapshot', 'report'].includes(step.name) && step.status !== 'skipped');
  // Every domain that ran failed: report a failed run, not a partial one.
  const finalStatus: 'complete' | 'partial' | 'failed' = attempted.length > 0 && attempted.every((step) => step.status === 'failed')
    ? 'failed'
    : incompleteDomains.length ? 'partial' : 'complete';
  const reportData = {
    site: { id: site.site.id, name: site.site.name, domain: site.site.domain },
    runId: run.manifest.runId,
    status: finalStatus,
    timestamp: new Date().toISOString(),
    discoveredCount: urls.length,
    auditedCount: urls.length,
    incompleteDomains,
    errors,
    technicalFindings,
    performanceMetrics: performanceRecords,
    searchSnapshot,
    opportunities,
    clusters,
    crux: cruxResult,
    linkGraph: linkGraphReport,
    schemas: schemasList,
  };

  await store.writeArtifact(run, 'report.md', renderConsolidatedMarkdownReport(reportData));
  await store.writeArtifact(run, 'report.json', renderConsolidatedJsonReport(reportData));
  await store.writeArtifact(run, 'report.csv', renderCsvReport(technicalFindings));
  await store.writeArtifact(run, 'opportunities.csv', renderOpportunitiesCsvReport(opportunities));
  steps.push({ name: 'report', status: 'complete' });

  await store.finish(run, finalStatus, steps);

  return {
    runId: run.manifest.runId,
    status: finalStatus,
    runPath: run.path,
    incompleteDomains,
    errors,
    technicalFindings,
    performanceRecords,
    searchSnapshot,
    opportunities,
    crux: cruxResult,
    linkGraph: linkGraphReport,
    schemas: schemasList,
  };
}
