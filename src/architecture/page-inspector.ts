import { extractInternalLinks, buildLinkGraph, type LinkGraphReport } from './link-graph.js';
import {
  validateStructuredDataAndSocial,
  type ParsedSchemaItem,
} from '../technical/structured-data-validator.js';
import type { TechnicalFinding } from '../technical/siteone-normalizer.js';
import {
  aggregateSlashlessRedirects,
  evaluateOnPageRules,
  evaluateSitemapRules,
  extractPageFacts,
  sitemapStats,
  type PageFacts,
  type RedirectHop,
} from '../technical/onpage-rules.js';

const MAX_REDIRECT_HOPS = 5;
const MAX_LINK_TARGET_PROBES = 100;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const LEGAL_PATH = /\/(privacy|terms|cookies?|legal|disclaimer)(\/|$)/i;

export interface PageInspectionOptions {
  urls: string[];
  origin: string;
  siteId: string;
  fetchFn?: typeof fetch;
  concurrency?: number;
  timeoutMs?: number;
  /** Sitemap URLs to check for <lastmod>. */
  sitemapUrls?: string[];
}

export interface UnreachablePage {
  url: string;
  reason: string;
}

export interface PageInspectionResult {
  linkGraph: LinkGraphReport;
  schemas: ParsedSchemaItem[];
  findings: TechnicalFinding[];
  /** Facts gathered per page (redirects, headers, title/description/canonical, word count). */
  pages: PageFacts[];
  /** Pages that could not be fetched as HTML; their links are unknown, not empty. */
  unreachable: UnreachablePage[];
}

export async function inspectPagesArchitectureAndSchemas(
  options: PageInspectionOptions
): Promise<PageInspectionResult> {
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const concurrency = Math.max(1, Math.min(options.concurrency ?? 5, 20));
  const timeoutMs = options.timeoutMs ?? 10000;

  const linkMap = new Map<string, string[]>();
  const allSchemas: ParsedSchemaItem[] = [];
  const allFindings: TechnicalFinding[] = [];
  const unreachable: UnreachablePage[] = [];
  const pages: PageFacts[] = [];

  // Work queue with concurrency
  const queue = [...options.urls];
  const workers = Array.from({ length: concurrency }, async () => {
    while (queue.length > 0) {
      const url = queue.shift();
      if (!url) break;

      const fetchOnce = async (target: string): Promise<Response> => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
          return await fetchFn(target, {
            redirect: 'manual',
            signal: controller.signal,
            headers: {
              'User-Agent': 'SEO-Workflow-Orchestrator/1.0',
              Accept: 'text/html,application/xhtml+xml',
            },
          });
        } finally {
          clearTimeout(timer);
        }
      };

      try {
        const redirects: RedirectHop[] = [];
        let currentUrl = url;
        let response: Response;
        for (;;) {
          try {
            response = await fetchOnce(currentUrl);
          } catch {
            response = await fetchOnce(currentUrl); // one retry for transient network errors/timeouts
          }
          const location = response.headers?.get?.('location');
          if (REDIRECT_STATUSES.has(response.status) && location && redirects.length < MAX_REDIRECT_HOPS) {
            const next = new URL(location, currentUrl).toString();
            redirects.push({ url: currentUrl, status: response.status, location: next });
            currentUrl = next;
            continue;
          }
          break;
        }

        if (!response.ok) {
          unreachable.push({ url, reason: `HTTP ${response.status}` });
          continue;
        }

        const contentType = response.headers.get('content-type') ?? '';
        if (!contentType.includes('html')) {
          linkMap.set(url, []); // reachable but not HTML: genuinely no links
          continue;
        }

        const html = await response.text();
        const finalUrl = currentUrl;

        // 1. Link extraction
        const outlinks = extractInternalLinks(html, finalUrl, options.origin);
        linkMap.set(url, outlinks);

        // 2. Structured data and social tags validation
        const valResult = validateStructuredDataAndSocial(html, url, options.siteId);
        allSchemas.push(...valResult.schemas);
        allFindings.push(...valResult.findings);

        // 3. Deterministic on-page rules
        const headers: Record<string, string> = {};
        response.headers.forEach?.((value, key) => { headers[key.toLowerCase()] = value; });
        const facts: PageFacts = { url, finalUrl, redirects, headers, ...extractPageFacts(html) };
        pages.push(facts);
        allFindings.push(...evaluateOnPageRules(facts, options.siteId, {
          isHomepage: new URL(url).pathname === '/',
          exemptFromThinContent: LEGAL_PATH.test(new URL(url).pathname),
        }));
      } catch (error) {
        unreachable.push({ url, reason: error instanceof Error ? error.message : String(error) });
      }
    }
  });

  await Promise.all(workers);

  // Probe internal link targets that are not in the audited set (e.g. non-canonical hrefs such as
  // "/about" that redirect to "/about/"), so redirect problems reached via links are visible.
  const audited = new Set(options.urls);
  // Also probe the slashless variant of each trailing-slash URL: users, links and old backlinks use it.
  const slashless = options.urls.filter((u) => { const p = new URL(u).pathname; return p.length > 1 && p.endsWith('/'); }).map((u) => u.replace(/\/$/, ''));
  const probeTargets = [...new Set([...[...linkMap.values()].flat(), ...slashless])].filter((t) => !audited.has(t)).slice(0, MAX_LINK_TARGET_PROBES);
  for (const target of probeTargets) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const res = await fetchFn(target, { redirect: 'manual', signal: controller.signal, headers: { 'User-Agent': 'SEO-Workflow-Orchestrator/1.0' } }).finally(() => clearTimeout(timer));
      const location = res.headers?.get?.('location');
      if (REDIRECT_STATUSES.has(res.status) && location) {
        const hop: RedirectHop = { url: target, status: res.status, location: new URL(location, target).toString() };
        allFindings.push(...evaluateOnPageRules(
          { url: target, finalUrl: hop.location, redirects: [hop], headers: {}, title: null, description: null, canonical: null, wordCount: Number.MAX_SAFE_INTEGER },
          options.siteId,
        ));
      }
    } catch {
      // probe is best-effort; link targets are not part of the audited inventory
    }
  }

  for (const sitemapUrl of options.sitemapUrls ?? []) {
    try {
      const res = await fetchFn(sitemapUrl, { redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) { unreachable.push({ url: sitemapUrl, reason: `sitemap HTTP ${res.status}` }); continue; }
      allFindings.push(...evaluateSitemapRules(sitemapStats(await res.text()), options.siteId, sitemapUrl));
    } catch (error) {
      unreachable.push({ url: sitemapUrl, reason: `sitemap: ${error instanceof Error ? error.message : String(error)}` });
    }
  }

  const linkGraph = buildLinkGraph(linkMap, options.origin);

  return {
    linkGraph,
    schemas: allSchemas,
    findings: aggregateSlashlessRedirects(allFindings, options.siteId, options.origin),
    pages,
    unreachable,
  };
}
