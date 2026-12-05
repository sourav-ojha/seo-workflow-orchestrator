import { createHash } from 'node:crypto';

export type FindingSeverity = 'critical' | 'warning' | 'info';
export type FindingStatus = 'new' | 'open' | 'resolved' | 'reopened';

export interface TechnicalFinding {
  schemaVersion: 1;
  id: string;
  identity: { siteId: string; ruleId: string; target: string; variant?: string };
  siteId: string;
  ruleId: string;
  title: string;
  severity: FindingSeverity;
  status: FindingStatus;
  source: { tool: 'siteone-crawler' | 'page-inspector'; findingId: string };
  url?: string;
  evidence: Record<string, unknown>;
  rawEvidenceRef: string;
  firstSeenAt?: string;
  lastSeenAt?: string;
}

export interface NormalizedSiteOneReport { schemaVersion: 1; toolVersion: string; findings: TechnicalFinding[] }
type JsonRecord = Record<string, unknown>;

const summaryRules: Record<string, { title: string; ruleId: string }> = {
  'seo-canonical-missing': { title: 'Missing canonical URL', ruleId: 'seo.canonical_missing' },
  'seo-canonical-mismatch': { title: 'Canonical points to a different host', ruleId: 'seo.canonical_mismatch' },
  'ssl-protocol-unsafe': { title: 'Unsafe TLS protocol is enabled', ruleId: 'security.tls_unsafe_protocol' },
};

function record(value: unknown): JsonRecord | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : undefined;
}
function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.length ? value : undefined;
}
function sourceRows(report: JsonRecord, name: string): JsonRecord[] {
  const tables = record(report.tables);
  const table = record(tables?.[name]);
  return Array.isArray(table?.rows) ? table.rows.map(record).filter((row): row is JsonRecord => !!row) : [];
}
function pageUrl(origin: string, path: unknown): string | undefined {
  if (typeof path !== 'string' || !path) return undefined;
  try {
    const url = new URL(path, origin);
    if (url.origin !== new URL(origin).origin) return undefined;
    url.hash = '';
    return url.toString();
  } catch { return undefined; }
}

export function normalizeSiteOneReport(input: unknown, origin: string, rawEvidenceRef: string): NormalizedSiteOneReport {
  const report = record(input);
  const crawler = record(report?.crawler);
  const results = report?.results;
  const summary = record(report?.summary);
  if (!report || !crawler || !Array.isArray(results) || !summary || !Array.isArray(summary.items) || !record(report.tables)) {
    throw new Error('Invalid SiteOne JSON: expected crawler, results, summary.items, and tables');
  }
  const canonicalOrigin = new URL(origin).origin;
  const siteId = canonicalOrigin;
  const findings = new Map<string, TechnicalFinding>();
  const add = (ruleId: string, title: string, severity: FindingSeverity, findingId: string, url: string | undefined, evidence: JsonRecord, identity = '') => {
    const stableTarget = url ?? canonicalOrigin;
    const id = createHash('sha256').update(`${siteId}\0${ruleId}\0${stableTarget}${identity ? `\0${identity}` : ''}`).digest('hex').slice(0, 24);
    const stableVariant = identity ? createHash('sha256').update(identity).digest('hex').slice(0, 12) : undefined;
    if (!findings.has(id)) findings.set(id, { schemaVersion: 1, id, identity: { siteId, ruleId, target: stableTarget, ...(stableVariant ? { variant: stableVariant } : {}) }, siteId, ruleId, title, severity, status: 'new', source: { tool: 'siteone-crawler', findingId }, ...(url ? { url } : {}), evidence, rawEvidenceRef });
  };

  for (const itemValue of summary.items) {
    const item = record(itemValue);
    if (!item || (item.status !== 'CRITICAL' && item.status !== 'WARNING')) continue;
    const aplCode = text(item.aplCode);
    const mapped = aplCode ? summaryRules[aplCode] : undefined;
    if (!mapped) continue;
    const evidence = { aplCode, status: item.status, text: item.text };
    const stableEvidence = aplCode === 'ssl-protocol-unsafe' ? text(item.text)?.match(/TLSv[\d.]+/i)?.[0] ?? '' : '';
    add(mapped.ruleId, mapped.title, item.status === 'CRITICAL' ? 'critical' : 'warning', aplCode!, undefined, evidence, stableEvidence);
  }

  for (const row of sourceRows(report, '404')) {
    const url = text(row.url);
    if (url) add('http.not_found', 'URL returns 404', 'warning', '404', url, { ...row });
  }
  for (const value of Array.isArray(results) ? results : []) {
    const result = record(value);
    const url = text(result?.url);
    const rawStatus = result?.status;
    const validStatus = typeof rawStatus === 'number' || (typeof rawStatus === 'string' && /^\d+$/.test(rawStatus));
    const status = validStatus ? Number(rawStatus) : Number.NaN;
    if (url && status === 0) add('http.request_failed', 'HTTP request failed', 'critical', 'http-status-0', url, { status: String(rawStatus) });
    else if (url && Number.isFinite(status) && status >= 400) add(status === 404 ? 'http.not_found' : 'http.status_error', `URL returned HTTP ${status}`, 'critical', `http-status-${status}`, url, { status: String(rawStatus) });
  }
  for (const row of sourceRows(report, 'redirects')) {
    const url = text(row.url);
    if (url) add('http.redirect', 'URL redirects', 'info', 'redirects', url, { ...row });
  }

  for (const row of sourceRows(report, 'seo')) {
    const url = pageUrl(origin, row.urlPathAndQuery);
    if (!url) continue;
    if (row.title === '') add('seo.title_missing', 'Missing page title', 'warning', 'seo-title-missing', url, { field: 'title', value: row.title });
    if (row.description === '') add('seo.meta_description_missing', 'Missing meta description', 'warning', 'seo-meta-description-missing', url, { field: 'description', value: row.description });
    if (row.h1 === '') add('seo.h1_missing', 'Page has no H1 heading', 'warning', 'pages-without-h1', url, { field: 'h1', value: row.h1 });
    if (row.deniedByRobotsTxt === '1' || row.deniedByRobotsTxt === 'true') add('seo.robots_disallowed', 'Page is blocked by robots.txt', 'warning', 'robots.txt', url, { deniedByRobotsTxt: row.deniedByRobotsTxt });
    if (row.robotsIndex === '0') add('seo.noindex', 'Page is marked noindex', 'warning', 'robotsIndex', url, { robotsIndex: row.robotsIndex, indexing: row.indexing });
  }
  for (const row of sourceRows(report, 'seo-headings')) {
    const count = Number(row.headingsErrorsCount);
    const url = pageUrl(origin, row.urlPathAndQuery);
    if (url && Number.isFinite(count) && count > 0) add('seo.heading_structure', 'Heading structure has errors', 'warning', 'seo-headings', url, { headings: row.headings, headingsErrorsCount: String(row.headingsErrorsCount) });
    const headings = text(row.headings) ?? '';
    if (url && (headings.match(/<h1\b/gi)?.length ?? 0) > 1) add('seo.h1_multiple', 'Page has multiple H1 headings', 'warning', 'pages-with-multiple-h1', url, { headings });
  }
  for (const [tableName, ruleId, title] of [
    ['non-unique-titles', 'seo.title_duplicate', 'Duplicate page title'],
    ['non-unique-descriptions', 'seo.meta_description_duplicate', 'Duplicate meta description'],
  ] as const) {
    for (const row of sourceRows(report, tableName)) {
      const url = pageUrl(origin, row.urlPathAndQuery ?? row.url);
      const value = text(row.title) ?? text(row.description) ?? JSON.stringify(row);
      add(ruleId, title, 'warning', tableName, url, { ...row }, value);
    }
  }

  return {
    schemaVersion: 1,
    toolVersion: text(crawler.version) ?? 'unknown',
    findings: [...findings.values()].sort((a, b) => a.id.localeCompare(b.id)),
  };
}
