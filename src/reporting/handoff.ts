import { readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { SiteConfig } from '../config/schema.js';
import type { SearchMetricsSnapshot } from '../search/normalizer/types.js';
import type { Opportunity } from '../search/opportunities/types.js';
import type { PageCluster } from '../search/clusters.js';
import type { IndexStatus } from '../search/inspection/url-inspection.js';
import type { TechnicalFinding } from '../technical/siteone-normalizer.js';
import { renderClustersMarkdown, technicalAction } from './consolidated-reports.js';

export interface HandoffInput {
  site: { id: string; name: string; domain: string };
  generatedAt: string;
  search?: { snapshot: SearchMetricsSnapshot; runId: string };
  opportunities: Opportunity[];
  clusters: PageCluster[];
  indexing?: { statuses: IndexStatus[]; runId: string };
  findings: TechnicalFinding[];
  cruxStatus?: string;
}

/** Wraps bare <tags> in code spans so they survive markdown rendering. */
const md = (text: string): string => text.replace(/<([a-z][a-z0-9-]*)>/gi, '`<$1>`');

const SEVERITY_ORDER: Record<string, number> = { critical: 0, warning: 1, info: 2 };

function groupFindings(findings: TechnicalFinding[]): Map<string, TechnicalFinding[]> {
  const groups = new Map<string, TechnicalFinding[]>();
  for (const f of findings) groups.set(f.ruleId, [...(groups.get(f.ruleId) ?? []), f]);
  return groups;
}

/** A developer-facing work list built from the latest audit artifacts. Pure: no I/O. */
export function renderHandoff(input: HandoffInput): string {
  const out: string[] = [];
  const open = input.findings.filter((f) => f.status !== 'resolved');
  const statuses = input.indexing?.statuses ?? [];
  const notIndexed = open.filter((f) => f.ruleId === 'index.not_indexed');
  const otherFindings = open.filter((f) => !f.ruleId.startsWith('index.'));

  out.push(`# SEO handoff: ${input.site.name}`, '', `${input.site.domain} · generated ${input.generatedAt.slice(0, 10)}`, '');

  out.push('## Where the site stands');
  if (input.search) {
    const s = input.search.snapshot;
    out.push(`- Search Console ${s.dateRange.startDate} to ${s.dateRange.endDate}: ${s.totals.clicks} clicks, ${s.totals.impressions} impressions, average position ${s.totals.averagePosition.toFixed(1)}.`);
  } else {
    out.push('- No Search Console data in the latest runs.');
  }
  if (statuses.length) {
    const indexed = statuses.filter((s) => s.verdict === 'PASS').length;
    const failed = statuses.filter((s) => s.verdict === 'ERROR').length;
    out.push(`- Indexing: ${indexed} of ${statuses.length} inspected URLs are indexed${failed ? ` (${failed} could not be checked)` : ''}.`);
  }
  if (input.cruxStatus === 'insufficient_data') out.push('- Core Web Vitals field data is unavailable (traffic is below the Chrome UX Report threshold), so rely on lab results for now.');
  out.push('');

  let n = 0;
  out.push('## Work list (in priority order)', '');

  const work = (title: string, body: string[]) => { n += 1; out.push(`### ${n}. ${title}`, '', ...body, ''); };

  if (notIndexed.length) {
    const byReason = new Map<string, string[]>();
    for (const f of notIndexed) byReason.set(String(f.evidence.coverageState ?? f.evidence.verdict ?? 'unknown'), [...(byReason.get(String(f.evidence.coverageState ?? f.evidence.verdict ?? 'unknown')) ?? []), f.url ?? '']);
    const body = [`Google is not indexing ${notIndexed.length} URL(s) that are in the sitemap. A page that is not indexed cannot rank, so this comes before any on-page tuning.`, ''];
    for (const [reason, urls] of [...byReason].sort((a, b) => b[1].length - a[1].length)) {
      body.push(`- **${reason}** (${urls.length}): ${urls.sort().map((u) => `\`${u.replace(input.site.domain.replace(/\/$/, ''), '') || '/'}\``).join(', ')}`);
    }
    body.push('', `Action: ${technicalAction('index.not_indexed', '')}`, 'Pages "discovered, not indexed" usually need stronger content and more internal links pointing to them. "Unknown to Google" pages may be missing from the sitemap Google last read.');
    work('Get unindexed pages indexed', body);
  }

  const groups = [...groupFindings(otherFindings)].sort((a, b) => (SEVERITY_ORDER[a[1][0]!.severity] ?? 9) - (SEVERITY_ORDER[b[1][0]!.severity] ?? 9) || b[1].length - a[1].length);
  for (const [ruleId, list] of groups) {
    const first = list[0]!;
    const siteWide = list.length === 1 && !first.url;
    const body = [`Severity: ${first.severity}, ${siteWide ? 'site-wide' : `${list.length} URL(s)`}.`];
    if (first.evidence.count && Array.isArray(first.evidence.examples)) body.push(`Affects ${first.evidence.count} URLs, for example: ${(first.evidence.examples as string[]).map((u) => `\`${u}\``).join(', ')}.`);
    else if (!siteWide) body.push(`URLs: ${list.slice(0, 8).map((f) => `\`${f.url}\``).join(', ')}${list.length > 8 ? `, and ${list.length - 8} more` : ''}.`);
    body.push(`Action: ${md(technicalAction(ruleId, first.rawEvidenceRef))}`);
    work(md(first.title.replace(/\s*\(\d+ URLs\)$/, '')), body);
  }

  if (input.clusters.length) {
    const ranked = input.clusters.slice(0, 8);
    work('Align pages with the searches they already get', [
      'Each row is one page and the non-brand searches Google already shows it for. "Est. gain" is clicks per reporting window if the page reached roughly the top 5 for those queries, using a generic click-rate curve. It is a ranking aid, not a forecast.',
      '',
      ...renderClustersMarkdown(ranked, 8).slice(1),
      'Where the check says the title or H1 lacks a word people searched, add the phrase naturally to the title and H1 (and body), keeping each title under about 60 characters.',
    ]);
  }

  if (!n) out.push('Nothing actionable found in the latest runs.', '');

  const brand = input.opportunities.filter((o) => o.isBrand);
  out.push('## Leave alone');
  out.push('- Brand-name searches produce sitelink impressions on pages like `/about/` and `/tools/` with no clicks. That is normal and is excluded from the work list above.');
  if (brand.length) out.push(`- ${brand.length} brand finding(s) are recorded for reference only.`);
  out.push('');

  out.push('## How to verify', '', '```', `pnpm seo audit ${input.site.id}                 # full audit`, `pnpm seo audit ${input.site.id} --type search   # Search Console, indexing, clusters`, `pnpm seo handoff ${input.site.id}               # regenerate this file`, '```', '');
  out.push('## Reading these numbers', '', '- Search Console omits rare queries, so a missing query means "not seen", not zero. At low traffic every figure is a weak signal: use it to choose which pages to strengthen, then re-measure.');
  if (input.search) out.push(`- Search data from run ${input.search.runId}${input.indexing ? `; indexing from run ${input.indexing.runId}` : ''}.`);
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
  const indexing = await latestArtifact<{ statuses: IndexStatus[] }>(runsDir, runNames, 'indexing.json');
  const crux = await latestArtifact<{ status?: string }>(runsDir, runNames, 'crux.json');
  return {
    site: { id: site.site.id, name: site.site.name, domain: site.site.domain },
    generatedAt: now.toISOString(),
    search: search ? { snapshot: search.value, runId: search.runId } : undefined,
    opportunities: opps?.value ?? [],
    clusters: clusters?.value.clusters ?? [],
    indexing: indexing ? { statuses: indexing.value.statuses, runId: indexing.runId } : undefined,
    findings,
    cruxStatus: crux?.value.status,
  };
}
