import type { TechnicalFinding } from '../technical/siteone-normalizer.js';
import type { LabMetricRecord } from '../technical/performance-normalizer.js';
import type { SearchMetricsSnapshot } from '../search/normalizer/types.js';
import type { Opportunity } from '../search/opportunities/types.js';
import type { PageCluster } from '../search/clusters.js';
import type { CruxQueryResult } from '../performance/crux-types.js';
import type { LinkGraphReport } from '../architecture/types.js';
import type { ParsedSchemaItem } from '../technical/structured-data-types.js';

export interface ConsolidatedReportData {
  site: { id: string; name: string; domain: string };
  runId: string;
  status: 'complete' | 'partial' | 'failed';
  timestamp: string;
  discoveredCount: number;
  auditedCount: number;
  incompleteDomains: string[];
  errors: Record<string, string>;
  technicalFindings: TechnicalFinding[];
  performanceMetrics: LabMetricRecord[];
  searchSnapshot?: SearchMetricsSnapshot;
  opportunities: Opportunity[];
  clusters?: PageCluster[];
  crux?: CruxQueryResult;
  linkGraph?: LinkGraphReport;
  schemas?: ParsedSchemaItem[];
}

function csvEscape(val: unknown): string {
  const str = typeof val === 'string' ? val : JSON.stringify(val ?? '');
  return `"${str.replaceAll('"', '""')}"`;
}

function alignmentNote(a: PageCluster['queries'][number]['alignment']): string {
  if (!a) return '';
  if (a.inTitle) return 'title ok';
  return `title lacks: ${a.missingInTitle.join(', ') || 'phrase'}${a.inH1 === false ? '; H1 lacks it too' : ''}`;
}

/** Non-brand queries grouped under the page that earns their impressions. */
const cell = (text: string): string => text.replace(/\|/g, '\\|').replace(/</g, '&lt;');

export function renderClustersMarkdown(clusters: PageCluster[], limit = 8): string[] {
  const lines: string[] = ['### Page query clusters (non-brand)', '| Page | Impr. | Best pos. | Est. clicks gain | Leading queries (title check, 5+ impressions) |', '|---|---|---|---|---|'];
  for (const c of clusters.slice(0, limit)) {
    const qs = c.queries.slice(0, 4).map((q) => `${cell(q.query)} (${q.impressions}${q.alignment ? `; ${alignmentNote(q.alignment)}` : ''})`).join('<br>');
    lines.push(`| ${cell(c.page)} | ${c.impressions} | ${c.bestPosition} | +${c.estimatedClickGain.toFixed(1)} | ${qs} |`);
  }
  lines.push('');
  return lines;
}

const TECHNICAL_ACTIONS: Record<string, string> = {
  'http.temporary_redirect': 'Change the redirect to a permanent 301/308 at the host or framework level; verify with `curl -sI <url>`.',
  'http.redirect_chain': 'Point links, sitemap and the first redirect straight at the final URL so there is one hop.',
  'http.redirect': 'Update internal links and the sitemap to the final URL so users and crawlers skip the redirect.',
  'http.not_found': 'Restore the page, 301 it to the closest replacement, or remove internal links and sitemap entries pointing to it.',
  'http.status_error': 'Fix the server error for this URL, then re-run the audit to confirm a 200.',
  'http.request_failed': 'Check the URL is reachable from outside (DNS, TLS, firewall, bot protection) and re-run.',
  'seo.canonical_not_self': 'Make the canonical tag point to the URL actually served, or fix the redirect that changes it.',
  'seo.canonical_missing': 'Add a self-referencing <link rel="canonical"> to the page head.',
  'seo.canonical_mismatch': 'Point the canonical at the same host as the page; check for staging or www/non-www leaks.',
  'seo.title_length': 'Rewrite the title to roughly 20–60 characters with the primary phrase near the start.',
  'seo.title_missing': 'Add a unique <title> that names the page topic.',
  'seo.title_duplicate': 'Give each page its own title; find the template default that repeats.',
  'seo.description_length': 'Rewrite the meta description to roughly 70–160 characters that sells the click.',
  'seo.meta_description_missing': 'Add a unique meta description (70–160 characters).',
  'seo.meta_description_duplicate': 'Write a distinct description per page; find the template default that repeats.',
  'seo.heading_structure': 'Use exactly one H1 and keep heading levels in order.',
  'seo.noindex': 'Remove noindex if the page should rank; otherwise drop it from the sitemap.',
  'seo.robots_disallowed': 'Allow the path in robots.txt if it should be indexed.',
  'seo.og_image_missing': 'Add og:image (1200×630) so shared links render a preview.',
  'seo.schema_malformed': 'Fix the JSON-LD syntax; validate in the Rich Results Test.',
  'seo.schema_missing_required': 'Add the missing required properties to the structured data.',
  'sitemap.missing_lastmod': 'Emit <lastmod> per URL from the real content change date, not the build time.',
  'security.headers_missing': 'Add the missing response headers at the host or CDN (HSTS, X-Content-Type-Options, Referrer-Policy).',
  'security.tls_unsafe_protocol': 'Disable TLS 1.0/1.1 at the host or CDN.',
  'index.not_indexed': 'Open the URL in Search Console, read the coverage reason, fix it (quality, internal links, noindex, robots), then request indexing.',
  'index.canonical_mismatch': 'Google picked another canonical: make the two pages distinct, or align the canonical tag, redirects and internal links to one URL.',
  'index.inspection_failed': 'The URL Inspection lookup failed; re-run later. This does not mean the page is unindexed.',
  'content.thin': 'Expand the page with useful, specific content (aim above 300 words) or merge it into a stronger page.',
};

export function technicalAction(ruleId: string, rawEvidenceRef: string): string {
  return TECHNICAL_ACTIONS[ruleId] ?? `Review ${ruleId}: inspect raw evidence ${rawEvidenceRef}.`;
}

export function renderOpportunitiesCsvReport(opportunities: Opportunity[]): string {
  const header = ['id', 'ruleId', 'category', 'title', 'target', 'confidence', 'isCandidate', 'explanation', 'suggestedAction'];
  const rows = opportunities.map((opp) => {
    const targetStr = opp.target.query
      ? `query:${opp.target.query}`
      : opp.target.page
        ? `page:${opp.target.page}`
        : opp.target.pages
          ? `pages:${opp.target.pages.join(';')}`
          : '';
    return [
      opp.id,
      opp.ruleId,
      opp.category,
      opp.title,
      targetStr,
      opp.confidence,
      String(opp.isCandidate),
      opp.explanation,
      opp.suggestedAction,
    ].map(csvEscape).join(',');
  });

  return `${header.join(',')}\n${rows.join('\n')}${rows.length ? '\n' : ''}`;
}

export function renderConsolidatedMarkdownReport(data: ConsolidatedReportData): string {
  const lines: string[] = [
    `# SEO Audit Consolidated Report: ${data.site.name} (${data.site.id})`,
    '',
    `**Domain:** ${data.site.domain}  `,
    `**Run ID:** \`${data.runId}\`  `,
    `**Audit Status:** **${data.status.toUpperCase()}**  `,
    `**Generated:** ${data.timestamp}  `,
    '',
  ];

  if (data.incompleteDomains.length) {
    lines.push('## Incomplete Domains and Warnings');
    for (const domain of data.incompleteDomains) {
      lines.push(`- **Incomplete domain: ${domain}**: ${data.errors[domain] ?? 'Incomplete or unverified results'}`);
    }
    lines.push('');
  }

  // Executive Summary
  lines.push(
    '## Executive Summary',
    `- Total URLs Discovered: ${data.discoveredCount}`,
    `- Total URLs Audited: ${data.auditedCount}`,
    `- Audit Status: **${data.status.toUpperCase()}**`,
    `- Technical Issues: ${data.technicalFindings.length} (${data.technicalFindings.filter((f) => f.severity === 'critical').length} critical, ${data.technicalFindings.filter((f) => f.severity === 'warning').length} warning, ${data.technicalFindings.filter((f) => f.severity === 'info').length} info)`,
    `- Lab Performance Routes Audited: ${data.performanceMetrics.length}`,
    `- Search Performance: ${data.searchSnapshot ? `${data.searchSnapshot.totals.clicks} clicks, ${data.searchSnapshot.totals.impressions} impressions, ${(data.searchSnapshot.totals.ctr * 100).toFixed(2)}% CTR` : 'Not configured or skipped'}`,
    `- Actionable Opportunities Identified: ${data.opportunities.filter((o) => !o.isBrand).length}${data.opportunities.some((o) => o.isBrand) ? ` (+${data.opportunities.filter((o) => o.isBrand).length} brand, informational)` : ''}`,
    ''
  );

  // Technical SEO Findings
  lines.push('## Technical SEO Findings');
  if (!data.technicalFindings.length) {
    lines.push('No technical findings detected.');
  } else {
    lines.push('| Severity | Status | Rule | URL | Evidence |');
    lines.push('|---|---|---|---|---|');
    for (const f of data.technicalFindings) {
      const evidenceStr = JSON.stringify(f.evidence).replaceAll('|', '\\|');
      lines.push(`| ${f.severity} | ${f.status} | ${f.title} (${f.ruleId}) | ${f.url ?? 'Site-wide'} | ${evidenceStr} [${f.rawEvidenceRef}] |`);
    }
  }
  lines.push('');

  // Performance (Lab)
  lines.push('## Lab Performance Audit (Unlighthouse)');
  lines.push('> [!NOTE]');
  lines.push('> Lab data notice: These metrics are synthetic lab simulations executed in headless Chrome and should not be treated as real-user field data.');
  lines.push('');
  if (!data.performanceMetrics.length) {
    lines.push('No performance metrics available.');
  } else {
    lines.push('| URL | Strategy | Performance | Accessibility | Best Practices | SEO | LCP | CLS | TBT |');
    lines.push('|---|---|---|---|---|---|---|---|---|');
    for (const m of data.performanceMetrics) {
      lines.push(
        `| ${m.url} | ${m.strategy} | ${m.scores.performance ?? '-'} | ${m.scores.accessibility ?? '-'} | ${m.scores.bestPractices ?? '-'} | ${m.scores.seo ?? '-'} | ${m.metrics.lcpMs ? `${(m.metrics.lcpMs / 1000).toFixed(2)}s` : '-'} | ${m.metrics.cls?.toFixed(3) ?? '-'} | ${m.metrics.tbtMs ? `${m.metrics.tbtMs}ms` : '-'} |`
      );
    }
  }
  lines.push('');

  // Performance (Field - CrUX)
  if (data.crux?.metrics) {
    lines.push('## Field Performance (Google CrUX 28-Day Real User Data)');
    lines.push('> [!NOTE]');
    lines.push(`> Field data reflects real-user 75th percentile Core Web Vitals collected by Chrome. Target: \`${data.crux.target}\` (${data.crux.isOriginFallback ? 'Origin-level aggregate' : 'URL-level'}).`);
    lines.push('');
    lines.push('| Metric | Real-User p75 | Rating |');
    lines.push('|---|---|---|');
    const m = data.crux.metrics;
    if (m.lcpMs !== undefined) lines.push(`| Largest Contentful Paint (LCP) | ${(m.lcpMs / 1000).toFixed(2)}s | ${(m.lcpRating ?? 'unknown').toUpperCase()} |`);
    if (m.inpMs !== undefined) lines.push(`| Interaction to Next Paint (INP) | ${m.inpMs}ms | ${(m.inpRating ?? 'unknown').toUpperCase()} |`);
    if (m.cls !== undefined) lines.push(`| Cumulative Layout Shift (CLS) | ${m.cls.toFixed(3)} | ${(m.clsRating ?? 'unknown').toUpperCase()} |`);
    if (m.fcpMs !== undefined) lines.push(`| First Contentful Paint (FCP) | ${(m.fcpMs / 1000).toFixed(2)}s | ${(m.fcpRating ?? 'unknown').toUpperCase()} |`);
    if (m.ttfbMs !== undefined) lines.push(`| Time to First Byte (TTFB) | ${m.ttfbMs}ms | ${(m.ttfbRating ?? 'unknown').toUpperCase()} |`);
    lines.push('');
  }

  // Site Architecture & Link Graph
  if (data.linkGraph) {
    lines.push('## Site Architecture & Internal Link Graph');
    lines.push(`- Total Pages in Graph: ${data.linkGraph.totalPages}`);
    lines.push(`- Maximum Click Depth from Homepage: ${data.linkGraph.maxClickDepth}`);
    lines.push(`- Orphan Pages Detected: ${data.linkGraph.orphanPages.length ? data.linkGraph.orphanPages.join(', ') : 'None (All pages reachable via internal links)'}`);
    lines.push('');
  }

  // Structured Data (Schema.org) Summary
  if (data.schemas?.length) {
    lines.push('## Structured Data (Schema.org) Summary');
    lines.push('| Schema Type | Validity | Issues / Details |');
    lines.push('|---|---|---|');
    for (const s of data.schemas) {
      lines.push(`| ${s.type} | ${s.valid ? 'Valid' : 'Invalid'} | ${s.errors?.join('; ') ?? 'Compliant with Schema.org specifications'} |`);
    }
    lines.push('');
  }

  // Search Performance
  lines.push('## Search Performance (Google Search Console)');
  if (!data.searchSnapshot) {
    lines.push('Google Search Console data was not collected for this audit.');
  } else {
    lines.push(`- Property: \`${data.searchSnapshot.property ?? 'unknown'}\``);
    if (data.searchSnapshot.dateRange) {
      lines.push(`- Date Range: ${data.searchSnapshot.dateRange.startDate} to ${data.searchSnapshot.dateRange.endDate}`);
    }
    if (data.searchSnapshot.totals) {
      lines.push(`- Total Organic Clicks: ${data.searchSnapshot.totals.clicks}`);
      lines.push(`- Total Organic Impressions: ${data.searchSnapshot.totals.impressions}`);
      lines.push(`- Average CTR: ${(data.searchSnapshot.totals.ctr * 100).toFixed(2)}%`);
      lines.push(`- Average Position: ${data.searchSnapshot.totals.averagePosition.toFixed(1)}`);
    }
    if (data.searchSnapshot.coverageLimitation) {
      lines.push(`- Coverage Notice: ${data.searchSnapshot.coverageLimitation}`);
    }
    lines.push('');

    if (data.searchSnapshot.byQuery?.length) {
      lines.push('### Top Queries');
      lines.push('| Query | Clicks | Impressions | CTR | Position |');
      lines.push('|---|---|---|---|---|');
      const topQueries = [...data.searchSnapshot.byQuery]
        .filter((q) => q.measured)
        .sort((a, b) => (b.clicks ?? 0) - (a.clicks ?? 0) || (b.impressions ?? 0) - (a.impressions ?? 0))
        .slice(0, 10);
      for (const q of topQueries) {
        lines.push(`| ${q.query} | ${q.clicks ?? 0} | ${q.impressions ?? 0} | ${((q.ctr ?? 0) * 100).toFixed(2)}% | ${q.position?.toFixed(1) ?? '-'} |`);
      }
      lines.push('');
    }
  }

  if (data.clusters?.length) {
    lines.push(...renderClustersMarkdown(data.clusters, 8));
  }

  // Consolidated Action Plan
  lines.push('## Consolidated Action Plan');
  const actionItems: Array<{
    priority: 'high' | 'medium' | 'low';
    category: string;
    item: string;
    impact: string;
    effort: string;
    target: string;
    recommendedAction: string;
  }> = [];

  // Add critical/warning/info technical findings
  for (const f of data.technicalFindings) {
    if (f.status === 'resolved') continue;
    actionItems.push({
      priority: f.severity === 'critical' ? 'high' : f.severity === 'warning' ? 'medium' : 'low',
      category: 'Technical',
      item: f.title,
      impact: f.severity === 'critical' ? 'High' : f.severity === 'warning' ? 'Medium' : 'Low',
      effort: 'Low',
      target: f.url ?? 'Site-wide',
      recommendedAction: technicalAction(f.ruleId, f.rawEvidenceRef),
    });
  }

  // Add search opportunities (brand queries are informational, never action items)
  const rankedOpps = data.opportunities.filter((o) => !o.isBrand).sort((a, b) => (b.estimatedClickGain ?? -1) - (a.estimatedClickGain ?? -1) || a.id.localeCompare(b.id));
  for (const opp of rankedOpps) {
    const target = opp.target.query
      ? `Query: '${opp.target.query}'`
      : opp.target.page
        ? `Page: ${opp.target.page}`
        : opp.target.pages
          ? `Pages: ${opp.target.pages.join(', ')}`
          : 'Site';
    actionItems.push({
      priority: opp.confidence === 'high' ? 'high' : opp.confidence === 'medium' ? 'medium' : 'low',
      category: 'Search',
      item: opp.estimatedClickGain !== undefined ? `${opp.title} (est. +${opp.estimatedClickGain} clicks/window)` : opp.title,
      impact: opp.confidence === 'high' ? 'High' : opp.confidence === 'medium' ? 'Medium' : 'Low',
      effort: 'Medium',
      target,
      recommendedAction: opp.suggestedAction,
    });
  }

  if (!actionItems.length) {
    lines.push('No action items generated.');
  } else {
    lines.push('| Priority | Category | Item | Impact | Effort | Target | Recommended Action |');
    lines.push('|---|---|---|---|---|---|---|');
    for (const act of actionItems) {
      lines.push(`| ${act.priority.toUpperCase()} | ${act.category} | ${act.item} | ${act.impact} | ${act.effort} | ${act.target} | ${act.recommendedAction} |`);
    }
  }
  lines.push('');

  return lines.join('\n');
}

export function renderConsolidatedJsonReport(data: ConsolidatedReportData): string {
  const actionPlan = [
    ...data.technicalFindings.filter((f) => f.status !== 'resolved').map((f) => ({
      priority: f.severity === 'critical' ? 'high' : 'medium',
      category: 'technical',
      title: f.title,
      target: f.url ?? 'site-wide',
      recommendedAction: technicalAction(f.ruleId, f.rawEvidenceRef),
    })),
    ...data.opportunities.filter((o) => !o.isBrand).map((o) => ({
      priority: o.confidence === 'high' ? 'high' : 'medium',
      category: 'search',
      title: o.title,
      target: o.target.query ?? o.target.page ?? (o.target.pages?.join(', ') || 'site'),
      recommendedAction: o.suggestedAction,
    })),
  ];

  const payload = {
    schemaVersion: 1,
    site: data.site,
    runId: data.runId,
    status: data.status,
    timestamp: data.timestamp,
    summary: {
      discoveredCount: data.discoveredCount,
      auditedCount: data.auditedCount,
      technicalFindingsCount: data.technicalFindings.length,
      performanceMetricsCount: data.performanceMetrics.length,
      opportunitiesCount: data.opportunities.filter((o) => !o.isBrand).length,
      brandOpportunitiesCount: data.opportunities.filter((o) => o.isBrand).length,
      incompleteDomains: data.incompleteDomains,
    },
    technical: data.technicalFindings,
    performance: data.performanceMetrics,
    search: data.searchSnapshot,
    opportunities: data.opportunities,
    crux: data.crux,
    linkGraph: data.linkGraph,
    schemas: data.schemas,
    actionPlan,
  };

  return JSON.stringify(payload, null, 2) + '\n';
}
