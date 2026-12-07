import { createHash } from 'node:crypto';
import type { FindingSeverity, TechnicalFinding } from './siteone-normalizer.js';

/** Deterministic on-page rules evaluated on facts gathered by the page inspector. */

export interface RedirectHop { url: string; status: number; location: string }

export interface PageFacts {
  /** URL requested (from the sitemap / inventory). */
  url: string;
  /** URL that finally served the HTML. */
  finalUrl: string;
  /** Redirect hops followed from `url` to `finalUrl` (empty when served directly). */
  redirects: RedirectHop[];
  headers: Record<string, string>;
  title: string | null;
  description: string | null;
  canonical: string | null;
  wordCount: number;
}

export interface OnPageThresholds {
  titleMin: number;
  titleMax: number;
  descriptionMin: number;
  descriptionMax: number;
  thinWords: number;
  maxRedirectHops: number;
}

export const DEFAULT_ONPAGE_THRESHOLDS: OnPageThresholds = {
  titleMin: 20,
  titleMax: 60,
  descriptionMin: 70,
  descriptionMax: 160,
  thinWords: 300,
  maxRedirectHops: 1,
};

/** Rule IDs owned by the inspection pass (reconciled separately from SiteOne findings). */
export const ONPAGE_RULE_IDS = [
  'seo.title_length',
  'seo.description_length',
  'seo.canonical_not_self',
  'http.temporary_redirect',
  'http.redirect_chain',
  'sitemap.missing_lastmod',
  'security.headers_missing',
  'content.thin',
] as const;

const REQUIRED_SECURITY_HEADERS: Array<{ header: string; label: string }> = [
  { header: 'strict-transport-security', label: 'Strict-Transport-Security (HSTS)' },
  { header: 'x-content-type-options', label: 'X-Content-Type-Options' },
  { header: 'referrer-policy', label: 'Referrer-Policy' },
];

function makeFinding(
  siteId: string,
  ruleId: string,
  title: string,
  severity: FindingSeverity,
  url: string | undefined,
  evidence: Record<string, unknown>,
  target: string | undefined = url,
): TechnicalFinding {
  if (!target) throw new Error('Finding needs a url or an explicit target');
  const id = createHash('sha256').update(`${siteId}::${ruleId}::${target}::`).digest('hex').slice(0, 24);
  return {
    schemaVersion: 1,
    id,
    identity: { siteId, ruleId, target },
    siteId,
    ruleId,
    title,
    severity,
    status: 'new',
    source: { tool: 'page-inspector', findingId: ruleId },
    ...(url ? { url } : {}),
    evidence,
    rawEvidenceRef: 'html:inspection',
  };
}

function comparable(value: string): string {
  try {
    const u = new URL(value);
    return `${u.origin}${u.pathname}${u.search}`;
  } catch {
    return value;
  }
}

export function evaluateOnPageRules(
  page: PageFacts,
  siteId: string,
  options: { isHomepage?: boolean; exemptFromThinContent?: boolean; thresholds?: Partial<OnPageThresholds> } = {},
): TechnicalFinding[] {
  const t = { ...DEFAULT_ONPAGE_THRESHOLDS, ...options.thresholds };
  const out: TechnicalFinding[] = [];
  const url = page.url;

  if (page.title !== null && page.title.length > 0 && (page.title.length < t.titleMin || page.title.length > t.titleMax)) {
    out.push(makeFinding(siteId, 'seo.title_length', page.title.length > t.titleMax ? 'Title is too long and may be truncated in results' : 'Title is very short', 'info', url, { length: page.title.length, min: t.titleMin, max: t.titleMax, title: page.title }));
  }
  if (page.description !== null && page.description.length > 0 && (page.description.length < t.descriptionMin || page.description.length > t.descriptionMax)) {
    out.push(makeFinding(siteId, 'seo.description_length', page.description.length > t.descriptionMax ? 'Meta description is too long and may be truncated' : 'Meta description is very short', 'info', url, { length: page.description.length, min: t.descriptionMin, max: t.descriptionMax }));
  }
  if (page.canonical && comparable(page.canonical) !== comparable(page.finalUrl)) {
    out.push(makeFinding(siteId, 'seo.canonical_not_self', 'Canonical URL differs from the served URL', 'warning', url, { canonical: page.canonical, servedUrl: page.finalUrl }));
  }

  const temporary = page.redirects.filter((hop) => hop.status === 302 || hop.status === 303 || hop.status === 307);
  if (temporary.length > 0) {
    out.push(makeFinding(siteId, 'http.temporary_redirect', 'URL uses a temporary redirect where a permanent one is expected', 'warning', url, { hops: page.redirects }));
  }
  if (page.redirects.length > t.maxRedirectHops) {
    out.push(makeFinding(siteId, 'http.redirect_chain', 'Redirect chain has more than one hop', 'warning', url, { hops: page.redirects }));
  }

  if (!options.exemptFromThinContent && page.wordCount < t.thinWords) {
    out.push(makeFinding(siteId, 'content.thin', 'Page has little indexable text', 'info', url, { wordCount: page.wordCount, min: t.thinWords }));
  }

  if (options.isHomepage) {
    const missing = REQUIRED_SECURITY_HEADERS.filter(({ header }) => !page.headers[header]).map(({ label }) => label);
    if (missing.length > 0) {
      out.push(makeFinding(siteId, 'security.headers_missing', 'Recommended security headers are missing', 'info', undefined, { missing, checkedUrl: page.finalUrl }, new URL(page.finalUrl).origin));
    }
  }
  return out;
}

function isSlashlessRedirect(finding: TechnicalFinding): boolean {
  const hops = (finding.evidence.hops ?? []) as RedirectHop[];
  if (finding.ruleId !== 'http.temporary_redirect' || hops.length !== 1 || !finding.url) return false;
  try {
    const from = new URL(hops[0]!.url);
    const to = new URL(hops[0]!.location);
    return from.origin === to.origin && from.search === to.search && to.pathname === `${from.pathname}/`;
  } catch {
    return false;
  }
}

/**
 * Per-URL temporary-redirect findings for "/path" -> "/path/" share one root cause (the host's
 * trailing-slash rule), so they collapse into a single site-level finding. Needs at least `minGroup`
 * URLs; other temporary redirects stay individual. The target is stable, so the finding id does not
 * change as the affected count changes between runs.
 */
export function aggregateSlashlessRedirects(findings: TechnicalFinding[], siteId: string, origin: string, minGroup = 2): TechnicalFinding[] {
  const grouped = new Map<number, TechnicalFinding[]>();
  for (const f of findings) {
    if (!isSlashlessRedirect(f)) continue;
    const status = (f.evidence.hops as RedirectHop[])[0]!.status;
    grouped.set(status, [...(grouped.get(status) ?? []), f]);
  }
  const drop = new Set<TechnicalFinding>();
  const aggregates: TechnicalFinding[] = [];
  for (const [status, group] of grouped) {
    if (group.length < minGroup) continue;
    group.forEach((f) => drop.add(f));
    const urls = group.map((f) => f.url!).sort();
    aggregates.push(makeFinding(
      siteId,
      'http.temporary_redirect',
      `Slashless URLs redirect with a temporary ${status} instead of a permanent 301 (${urls.length} URLs)`,
      'warning',
      undefined,
      { rootCause: 'trailing-slash redirect', status, count: urls.length, examples: urls.slice(0, 5), urls },
      `${origin}#slashless-redirect-${status}`,
    ));
  }
  return [...findings.filter((f) => !drop.has(f)), ...aggregates];
}

export interface SitemapStats { entries: number; withoutLastmod: number }

/** Parses <url> blocks of a urlset document and counts entries lacking <lastmod>. */
export function sitemapStats(xml: string): SitemapStats {
  const blocks = [...xml.matchAll(/<url\b[^>]*>([\s\S]*?)<\/url\s*>/gi)];
  return { entries: blocks.length, withoutLastmod: blocks.filter((b) => !/<lastmod>\s*\S/i.test(b[1]!)).length };
}

export function evaluateSitemapRules(stats: SitemapStats, siteId: string, sitemapUrl: string): TechnicalFinding[] {
  if (stats.entries === 0 || stats.withoutLastmod === 0) return [];
  return [makeFinding(siteId, 'sitemap.missing_lastmod', 'Sitemap entries have no <lastmod>', 'info', sitemapUrl, { entries: stats.entries, withoutLastmod: stats.withoutLastmod })];
}

// --- lightweight HTML fact extraction (no DOM dependency) ---

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&apos;': "'" };
function decode(value: string): string {
  return value.replace(/&(?:amp|lt|gt|quot|apos|#39);/g, (m) => ENTITIES[m] ?? m).trim();
}

function attrs(tag: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const m of tag.matchAll(/([a-zA-Z:_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) result[m[1]!.toLowerCase()] = m[2] ?? m[3] ?? '';
  return result;
}

export function extractPageFacts(html: string): Pick<PageFacts, 'title' | 'description' | 'canonical' | 'wordCount'> {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  let description: string | null = null;
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const a = attrs(m[0]);
    if (a.name?.toLowerCase() === 'description' && a.content !== undefined) { description = decode(a.content); break; }
  }
  let canonical: string | null = null;
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const a = attrs(m[0]);
    if (a.rel?.toLowerCase().split(/\s+/).includes('canonical') && a.href) { canonical = a.href; break; }
  }
  const text = html
    .replace(/<head\b[\s\S]*?<\/head\s*>/gi, ' ')
    .replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ');
  const wordCount = decode(text).split(/\s+/).filter(Boolean).length;
  return { title: titleMatch ? decode(titleMatch[1]!.replace(/<[^>]+>/g, '')) : null, description, canonical, wordCount };
}
