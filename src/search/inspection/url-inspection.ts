import { createHash } from 'node:crypto';
import type { TechnicalFinding } from '../../technical/siteone-normalizer.js';

/** Google Search Console URL Inspection API (needs only the webmasters.readonly scope). */
const ENDPOINT = 'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect';

export interface IndexStatus {
  url: string;
  verdict: string; // PASS | NEUTRAL | FAIL | PARTIAL | VERDICT_UNSPECIFIED
  coverageState?: string;
  indexingState?: string;
  robotsTxtState?: string;
  pageFetchState?: string;
  lastCrawlTime?: string;
  googleCanonical?: string;
  userCanonical?: string;
  error?: string;
}

export const INDEXING_RULE_IDS = ['index.not_indexed', 'index.canonical_mismatch', 'index.inspection_failed'] as const;
export function isIndexingFinding(finding: { ruleId: string }): boolean {
  return (INDEXING_RULE_IDS as readonly string[]).includes(finding.ruleId);
}

export interface InspectOptions {
  accessToken: string;
  property: string;
  urls: string[];
  maxUrls: number;
  concurrency?: number;
  fetchFn?: typeof fetch;
}

export interface InspectResult { statuses: IndexStatus[]; skipped: number; quotaExceeded: boolean }

export async function inspectUrls(options: InspectOptions): Promise<InspectResult> {
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const targets = [...options.urls].sort().slice(0, options.maxUrls);
  const statuses: IndexStatus[] = new Array(targets.length);
  let next = 0;
  const state = { quotaExceeded: false };
  const worker = async () => {
    while (next < targets.length && !state.quotaExceeded) {
      const i = next++;
      statuses[i] = await inspectOne(fetchFn, options.accessToken, options.property, targets[i]!, state);
    }
  };
  await Promise.all(Array.from({ length: Math.min(options.concurrency ?? 3, targets.length) }, worker));
  // After a sustained 429 the remaining URLs are not attempted: they are reported as skipped, not failed.
  const done = statuses.filter(Boolean);
  return { statuses: done, skipped: Math.max(0, options.urls.length - done.length), quotaExceeded: state.quotaExceeded };
}

async function inspectOne(fetchFn: typeof fetch, accessToken: string, property: string, url: string, state: { quotaExceeded: boolean }): Promise<IndexStatus> {
  let lastStatus = 'no response';
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetchFn(ENDPOINT, {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ inspectionUrl: url, siteUrl: property }),
      });
      if (res.status === 429 || res.status >= 500) {
        lastStatus = `HTTP ${res.status}`;
        if (res.status === 429 && attempt === 2) { state.quotaExceeded = true; break; }
        if (attempt < 2) await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
        continue;
      }
      if (!res.ok) {
        // Never echo the response body into findings; it can contain account details.
        return { url, verdict: 'ERROR', error: `HTTP ${res.status}` };
      }
      const body = (await res.json()) as { inspectionResult?: { indexStatusResult?: Record<string, string> } };
      const r = body.inspectionResult?.indexStatusResult;
      // An empty or unspecified result is a failed lookup, never evidence that the page is unindexed.
      if (!r || !r.verdict || r.verdict === 'VERDICT_UNSPECIFIED') return { url, verdict: 'ERROR', error: 'empty inspection result' };
      return {
        url,
        verdict: r.verdict ?? 'VERDICT_UNSPECIFIED',
        coverageState: r.coverageState,
        indexingState: r.indexingState,
        robotsTxtState: r.robotsTxtState,
        pageFetchState: r.pageFetchState,
        lastCrawlTime: r.lastCrawlTime,
        googleCanonical: r.googleCanonical,
        userCanonical: r.userCanonical,
      };
    } catch (error) {
      if (attempt === 2) return { url, verdict: 'ERROR', error: error instanceof Error ? error.message : String(error) };
      await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
    }
  }
  return { url, verdict: 'ERROR', error: `${lastStatus} after retries` };
}

function sameUrl(a: string, b: string): boolean {
  try { const x = new URL(a); const y = new URL(b); return x.origin + x.pathname.replace(/\/$/, '') + x.search === y.origin + y.pathname.replace(/\/$/, '') + y.search; }
  catch { return a === b; }
}

function finding(siteId: string, ruleId: string, title: string, severity: 'warning' | 'info', url: string, evidence: Record<string, unknown>): TechnicalFinding {
  const id = createHash('sha256').update(`${siteId}::${ruleId}::${url}::`).digest('hex').slice(0, 24);
  return {
    schemaVersion: 1, id, identity: { siteId, ruleId, target: url }, siteId, ruleId, title, severity, status: 'new',
    source: { tool: 'page-inspector', findingId: ruleId }, url, evidence, rawEvidenceRef: 'search-console:url-inspection',
  };
}

/** Turns inspection results into findings. A failed lookup is reported, never read as "not indexed". */
export function indexingFindings(statuses: IndexStatus[], siteId: string): TechnicalFinding[] {
  const out: TechnicalFinding[] = [];
  for (const s of statuses) {
    if (s.verdict === 'ERROR') {
      out.push(finding(siteId, 'index.inspection_failed', 'Search Console could not inspect this URL', 'info', s.url, { error: s.error }));
      continue;
    }
    if (s.verdict !== 'PASS') {
      // Intentional exclusions (alternate pages, noindex, redirects) are not defects to chase.
      if (s.verdict === 'NEUTRAL' && /alternate page|noindex|redirect/i.test(s.coverageState ?? '')) continue;
      out.push(finding(siteId, 'index.not_indexed', `URL is not indexed by Google: ${s.coverageState ?? s.verdict}`, 'warning', s.url, {
        verdict: s.verdict, coverageState: s.coverageState, indexingState: s.indexingState, pageFetchState: s.pageFetchState, robotsTxtState: s.robotsTxtState, lastCrawlTime: s.lastCrawlTime,
      }));
    } else if (s.googleCanonical && s.userCanonical && !sameUrl(s.googleCanonical, s.userCanonical)) {
      out.push(finding(siteId, 'index.canonical_mismatch', 'Google chose a different canonical than the page declares', 'warning', s.url, {
        googleCanonical: s.googleCanonical, userCanonical: s.userCanonical,
      }));
    }
  }
  return out;
}
