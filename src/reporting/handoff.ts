import { readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { SiteConfig } from '../config/schema.js';
import type { SearchMetricsSnapshot } from '../search/normalizer/types.js';
import type { Opportunity } from '../search/opportunities/types.js';
import type { PageCluster } from '../search/clusters.js';
import type { IndexStatus } from '../search/inspection/url-inspection.js';
import type { TechnicalFinding } from '../technical/siteone-normalizer.js';
import type { LinkGraphReport } from '../architecture/types.js';
import { renderClustersMarkdown, technicalAction } from './consolidated-reports.js';

export interface HandoffInput {
  site: { id: string; name: string; domain: string };
  generatedAt: string;
  search?: { snapshot: SearchMetricsSnapshot; runId: string };
  opportunities: Opportunity[];
  clusters: PageCluster[];
  indexing?: { statuses: IndexStatus[]; runId: string; skipped?: number; quotaExceeded?: boolean };
  findings: TechnicalFinding[];
  cruxStatus?: string;
  brandTerms?: string[];
  linkGraph?: LinkGraphReport;
}

/** Wraps bare <tags> in code spans so they survive markdown rendering. */
const md = (text: string): string => text.includes('`') ? text : text.replace(/<([a-z][a-z0-9-]*)>/gi, '`<$1>`');

const SEVERITY_ORDER: Record<string, number> = { critical: 0, warning: 1, info: 2 };

function groupFindings(findings: TechnicalFinding[]): [string, TechnicalFinding[]][] {
  const groups = new Map<string, TechnicalFinding[]>();
  for (const f of findings) groups.set(f.ruleId, [...(groups.get(f.ruleId) ?? []), f]);
  return [...groups].sort((a, b) => (SEVERITY_ORDER[a[1][0]!.severity] ?? 9) - (SEVERITY_ORDER[b[1][0]!.severity] ?? 9) || b[1].length - a[1].length);
}

/** Internal-link facts for one unindexed page, and indexed pages that could link to it. */
export function linkAdvice(url: string, graph: LinkGraphReport, indexed: Set<string>, impressionsByPage: Map<string, number>): { total: number; fromIndexed: number; fromHome: boolean; suggest: string[] } {
  const node = graph.nodes[url];
  const inlinks = (node?.inlinks ?? []).filter((u) => u !== url);
  const home = Object.keys(graph.nodes).find((u) => new URL(u).pathname === '/');
  const linked = new Set(inlinks);
  const suggest = [...indexed]
    .filter((u) => u !== url && !linked.has(u) && graph.nodes[u])
    .sort((a, b) => (impressionsByPage.get(b) ?? 0) - (impressionsByPage.get(a) ?? 0) || a.localeCompare(b))
    .slice(0, 3);
  return { total: inlinks.length, fromIndexed: inlinks.filter((u) => indexed.has(u)).length, fromHome: !!home && linked.has(home), suggest };
}

function windowDays(s: SearchMetricsSnapshot): number {
  return Math.round((Date.parse(s.dateRange.endDate) - Date.parse(s.dateRange.startDate)) / 86400000) + 1;
}

function findingBody(ruleId: string, list: TechnicalFinding[]): string[] {
  const first = list[0]!;
  const siteWide = list.length === 1 && !first.url;
  const body = [`Severity: ${first.severity}, ${siteWide ? 'site-wide' : `${list.length} URL(s)`}.`];
  if (first.evidence.count && Array.isArray(first.evidence.examples)) body.push(`Affects ${first.evidence.count} URLs, for example: ${(first.evidence.examples as string[]).map((u) => `\`${u}\``).join(', ')}.`);
  else if (!siteWide) body.push(`URLs: ${list.slice(0, 8).map((f) => `\`${f.url}\``).join(', ')}${list.length > 8 ? `, and ${list.length - 8} more` : ''}.`);
  body.push(`Action: ${md(technicalAction(ruleId, first.rawEvidenceRef))}`);
  return body;
}

/** A developer-facing work list built from the latest audit artifacts. Pure: no I/O. */
export function renderHandoff(input: HandoffInput): string {
  const out: string[] = [];
  const open = input.findings.filter((f) => f.status !== 'resolved');
  const statuses = input.indexing?.statuses ?? [];
  const notIndexed = open.filter((f) => f.ruleId === 'index.not_indexed');
  const technical = groupFindings(open.filter((f) => !f.ruleId.startsWith('index.')));
  const important = technical.filter(([, list]) => list[0]!.severity !== 'info');
  const housekeeping = technical.filter(([, list]) => list[0]!.severity === 'info');
  const brandTerms = (input.brandTerms ?? []).map((t) => t.toLowerCase());
  const isBrand = (q: string | undefined) => !!q && brandTerms.some((t) => q.toLowerCase().includes(t));

  out.push(`# SEO handoff: ${input.site.name}`, '', `${input.site.domain} · generated ${input.generatedAt.slice(0, 10)}. This file is built from the most recent audit data; regenerating it does not fetch new data (run \`pnpm seo audit ${input.site.id}\` first).`, '');

  out.push('## Where the site stands');
  const s = input.search?.snapshot;
  if (s) {
    out.push(`- Google Search (${s.dateRange.startDate} to ${s.dateRange.endDate}, ${windowDays(s)} days): ${s.totals.clicks} clicks, ${s.totals.impressions} impressions, average position ${s.totals.averagePosition.toFixed(1)}.`);
    const brandRows = s.byQuery.filter((q) => q.measured && isBrand(q.query));
    const brandImpr = brandRows.reduce((sum, q) => sum + (q.impressions ?? 0), 0);
    const brandClicks = brandRows.reduce((sum, q) => sum + (q.clicks ?? 0), 0);
    if (brandRows.length) out.push(`- Searches for the brand name account for ${brandImpr} of those impressions and ${brandClicks} of the ${s.totals.clicks} clicks, so almost all traffic today is people who already know the site.`);
  } else {
    out.push('- No Search Console data in the latest runs.');
  }
  if (statuses.length) {
    const ok = statuses.filter((x) => x.verdict === 'PASS').length;
    const failed = statuses.filter((x) => x.verdict === 'ERROR').length;
    const excluded = statuses.length - ok - failed - notIndexed.length;
    out.push(`- Indexing: ${ok} of ${statuses.length} checked URLs are in Google's index, ${notIndexed.length} are not${excluded > 0 ? `, ${excluded} are excluded on purpose (alternate, noindex or redirect)` : ''}${failed ? `, ${failed} could not be checked` : ''}.`);
    if (input.indexing?.quotaExceeded) out.push('- The indexing check stopped early because Search Console limited requests; the numbers above are incomplete. Run it again tomorrow.');
    else if (input.indexing?.skipped) out.push(`- ${input.indexing.skipped} more URLs were not checked because of the per-run cap (\`searchConsole.inspection.maxUrls\`).`);
  }
  if (input.cruxStatus === 'insufficient_data') out.push('- Google has no real-visitor speed data for this site yet (too little traffic), so page-speed checks come from lab tests only (`pnpm seo audit ' + input.site.id + ' --type performance`).');
  out.push('');

  let n = 0;
  out.push('## Work list (in priority order)', '');
  const work = (title: string, body: string[]) => { n += 1; out.push(`### ${n}. ${title}`, '', ...body, ''); };

  if (notIndexed.length) {
    const reasonOf = (f: TechnicalFinding) => String(f.evidence.coverageState ?? f.evidence.verdict ?? 'unknown');
    const byReason = new Map<string, TechnicalFinding[]>();
    for (const f of notIndexed) byReason.set(reasonOf(f), [...(byReason.get(reasonOf(f)) ?? []), f]);
    const body = [`Google is not indexing ${notIndexed.length} audited URL(s). A page that is not indexed cannot rank, so this comes before on-page tuning.`, ''];
    for (const [reason, list] of [...byReason].sort((a, b) => b[1].length - a[1].length)) {
      const label = (f: TechnicalFinding) => `\`${(f.url ?? '').replace(input.site.domain.replace(/\/$/, ''), '') || '/'}\`${f.evidence.lastCrawlTime ? ` (last crawled ${String(f.evidence.lastCrawlTime).slice(0, 10)})` : ''}`;
      body.push(`- **${reason}** (${list.length}): ${list.sort((a, b) => (a.url ?? '').localeCompare(b.url ?? '')).map(label).join(', ')}`);
    }
    if (input.linkGraph) {
      const home = input.site.domain.replace(/\/$/, '');
      const short = (u: string) => `\`${u.replace(home, '') || '/'}\``;
      const indexed = new Set(statuses.filter((x) => x.verdict === 'PASS').map((x) => x.url));
      const impressions = new Map((input.search?.snapshot.byPage ?? []).filter((p) => p.page).map((p) => [p.page!, p.impressions ?? 0]));
      body.push('', 'Internal links to each unindexed page (from the last crawl). Few links, or links only from other unindexed pages, make a page hard for Google to value:', '', '| Page | Links in | From indexed pages | Linked from home | Add a link from (indexed, highest traffic, not linking yet) |', '|---|---|---|---|---|');
      for (const f of [...notIndexed].sort((a, b) => (a.url ?? '').localeCompare(b.url ?? ''))) {
        const a = linkAdvice(f.url ?? '', input.linkGraph, indexed, impressions);
        body.push(`| ${short(f.url ?? '')} | ${a.total} | ${a.fromIndexed} | ${a.fromHome ? 'yes' : 'no'} | ${a.suggest.map(short).join(', ') || '-'} |`);
      }
      body.push('', 'Suggested source pages are chosen by traffic only, not topic. Pick the ones where a link makes sense for a reader.');
    }
    body.push('', `Action: ${md(technicalAction('index.not_indexed', ''))}`, 'On a new, low-authority site, "discovered, not indexed" is common and can take weeks to clear; the levers are internal links from already-indexed pages and clearly useful content. For "unknown to Google" pages, confirm they appear in the sitemap you submitted in Search Console. "Request indexing" in Search Console has a small daily quota, so use it for the pages you care about most.');
    work('Get unindexed pages indexed', body);
  }

  for (const [ruleId, list] of important) work(md(list[0]!.title.replace(/\s*\(\d+ URLs\)$/, '')), findingBody(ruleId, list));

  if (input.clusters.length) {
    const ranked = input.clusters.slice(0, 8);
    const days = s ? windowDays(s) : 90;
    const gainSum = Number(ranked.reduce((sum, c) => sum + c.estimatedClickGain, 0).toFixed(1));
    const cover = s ? (() => {
      const nonBrand = s.byQuery.filter((q) => q.measured && !isBrand(q.query)).reduce((sum, q) => sum + (q.impressions ?? 0), 0);
      const inTable = ranked.reduce((sum, c) => sum + c.impressions, 0);
      return nonBrand ? ` These rows cover ${inTable} of ${nonBrand} non-brand impressions.` : '';
    })() : '';
    work('Align pages with the searches they already get', [
      `Each row is one page and the non-brand searches Google already shows it for. "Est. clicks gain" is extra clicks per ${days} days if the page's queries reached the bottom of page one, using a generic click-rate curve. Together the rows add up to about ${gainSum} ${gainSum === 1 ? 'click' : 'clicks'}${s ? ` against ${s.totals.clicks} earned in the same period` : ''}: use it to order the work, not as a target.${cover} Title checks use the page's static HTML and only run for queries with 5+ impressions; "photo", "image" and "picture" count as the same word.`,
      '',
      ...renderClustersMarkdown(ranked, 8).slice(1),
      ...ranked.filter((c) => c.pageText && c.queries.some((q) => q.alignment && !q.alignment.inTitle)).slice(0, 5).flatMap((c) => [`- \`${c.page.replace(input.site.domain.replace(/\/$/, ''), '') || '/'}\` now: title "${c.pageText!.title ?? '(none)'}", H1 "${c.pageText!.h1 ?? '(none)'}"`]),
      '',
      'Where the check says the title or H1 lacks a word people searched, work that phrase in naturally and keep the title under about 60 characters. Do not try to cover every query: pick the one or two with the most impressions.',
    ]);
  }

  if (housekeeping.length) {
    work('Housekeeping (low impact, quick)', housekeeping.flatMap(([ruleId, list]) => [`**${md(list[0]!.title)}**`, ...findingBody(ruleId, list).map((l) => `- ${l}`), '']));
  }

  if (!n) out.push('Nothing actionable found in the latest runs.', '');

  out.push('## Leave alone');
  const brandPages = new Map<string, number>();
  if (s) for (const r of s.byQueryAndPage) if (r.measured && isBrand(r.query) && r.page && r.impressions) brandPages.set(r.page, (brandPages.get(r.page) ?? 0) + r.impressions);
  const topBrand = [...brandPages].filter(([page]) => page.replace(input.site.domain.replace(/\/$/, ''), '') !== '/' && !/^https?:\/\/[^/]+\/?$/.test(page)).sort((a, b) => b[1] - a[1]).slice(0, 4);
  if (topBrand.length) {
    const home = input.site.domain.replace(/\/$/, '');
    out.push(`- Searches for the brand name also show other pages alongside the home page: ${topBrand.map(([page, impr]) => `\`${page.replace(home, '') || '/'}\` (${impr})`).join(', ')}. Those impressions have no click intent, so low click rates on those pages are expected and are excluded from the work list.`);
  } else {
    out.push('- Impressions from searches for the brand name are excluded from the work list (no brand terms found in the data).');
  }
  out.push('');

  out.push('## After you ship changes', '', '- Wait 4 to 6 weeks, run `pnpm seo audit ' + input.site.id + '`, then `pnpm seo handoff ' + input.site.id + '`.', '- At this traffic level, judge progress by indexed-page count and by impressions and position for the queries in the table, not by total clicks.', '- This handoff cannot judge backlinks or brand awareness; for a new site those usually matter more than further on-page tuning.', '');
  out.push('## Reading these numbers', '', '- Search Console omits rare queries, so a missing query means "not seen", not zero.');
  if (s) out.push(`- Search data covers ${s.dateRange.startDate} to ${s.dateRange.endDate}${input.indexing ? '; indexing was checked in the run that produced it' : ''}.`);
  out.push('');
  return out.join('\n');
}

async function latestArtifact<T>(runsDir: string, runNames: string[], file: string): Promise<{ value: T; runId: string } | undefined> {
  for (const runId of runNames) {
    try { return { value: JSON.parse(await readFile(join(runsDir, runId, file), 'utf8')) as T, runId }; } catch { /* try the previous run */ }
  }
  return undefined;
}

/** Collects the newest copy of each artifact (a search-only run has no technical data and vice versa). */
export async function loadHandoffInput(site: SiteConfig, findings: TechnicalFinding[], now = new Date()): Promise<HandoffInput> {
  const runsDir = resolve(site.storage.path, site.site.id, 'runs');
  let runNames: string[] = [];
  try { runNames = (await readdir(runsDir)).sort().reverse(); } catch { /* no runs yet */ }
  const search = await latestArtifact<SearchMetricsSnapshot>(runsDir, runNames, 'search.json');
  const opps = await latestArtifact<Opportunity[]>(runsDir, runNames, 'opportunities.json');
  const clusters = await latestArtifact<{ clusters: PageCluster[] }>(runsDir, runNames, 'clusters.json');
  const indexing = await latestArtifact<{ statuses: IndexStatus[]; skipped?: number; quotaExceeded?: boolean }>(runsDir, runNames, 'indexing.json');
  const links = await latestArtifact<LinkGraphReport>(runsDir, runNames, 'links.json');
  const crux = await latestArtifact<{ status?: string }>(runsDir, runNames, 'crux.json');
  return {
    site: { id: site.site.id, name: site.site.name, domain: site.site.domain },
    generatedAt: now.toISOString(),
    search: search ? { snapshot: search.value, runId: search.runId } : undefined,
    opportunities: opps?.value ?? [],
    clusters: clusters?.value.clusters ?? [],
    indexing: indexing ? { statuses: indexing.value.statuses, runId: indexing.runId, skipped: indexing.value.skipped, quotaExceeded: indexing.value.quotaExceeded } : undefined,
    brandTerms: site.search?.brandTerms ?? [],
    linkGraph: links?.value,
    findings,
    cruxStatus: crux?.value.status,
  };
}
