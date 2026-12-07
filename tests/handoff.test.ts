import { describe, expect, it } from 'vitest';
import { renderHandoff, type HandoffInput } from '../src/reporting/handoff.js';
import type { TechnicalFinding } from '../src/technical/siteone-normalizer.js';

const finding = (ruleId: string, title: string, severity: 'warning' | 'info', url: string | undefined, evidence: Record<string, unknown> = {}, status: TechnicalFinding['status'] = 'new'): TechnicalFinding => ({
  schemaVersion: 1, id: `${ruleId}-${url ?? 'site'}`, identity: { siteId: 'x', ruleId, target: url ?? 'https://x.test' }, siteId: 'x', ruleId, title, severity, status,
  source: { tool: 'page-inspector', findingId: ruleId }, ...(url ? { url } : {}), evidence, rawEvidenceRef: 'r',
});
const base = (over: Partial<HandoffInput> = {}): HandoffInput => ({
  site: { id: 'x', name: 'X Site', domain: 'https://x.test' }, generatedAt: '2026-12-06T00:00:00Z', opportunities: [], clusters: [], findings: [], ...over,
});

describe('handoff', () => {
  it('puts indexing before technical findings and groups unindexed URLs by reason', () => {
    const md = renderHandoff(base({
      findings: [
        finding('http.temporary_redirect', 'Slashless URLs redirect with a temporary 307 (37 URLs)', 'warning', undefined, { count: 37, examples: ['https://x.test/a'] }),
        finding('index.not_indexed', 'URL is not indexed by Google: Discovered - currently not indexed', 'warning', 'https://x.test/new/', { coverageState: 'Discovered - currently not indexed' }),
      ],
    }));
    expect(md.indexOf('Get unindexed pages indexed')).toBeLessThan(md.indexOf('Slashless URLs'));
    expect(md).toContain('**Discovered - currently not indexed** (1): `/new/`');
    expect(md).toContain('Affects 37 URLs');
  });

  it('omits resolved findings and escapes bare tags', () => {
    const md = renderHandoff(base({
      findings: [
        finding('sitemap.missing_lastmod', 'Sitemap entries have no <lastmod>', 'info', 'https://x.test/sitemap.xml'),
        finding('content.thin', 'Page has little indexable text', 'info', 'https://x.test/old/', {}, 'resolved'),
      ],
    }));
    expect(md).toContain('`<lastmod>`');
    expect(md).not.toContain('little indexable text');
  });

  it('says so when there is nothing to do and still explains the brand exclusion', () => {
    const md = renderHandoff(base());
    expect(md).toContain('Nothing actionable found');
    expect(md).toContain('Leave alone');
  });
});

describe('internal link advice for unindexed pages', () => {
  it('counts inlinks and suggests indexed, high-traffic pages that do not link yet', async () => {
    const { linkAdvice } = await import('../src/reporting/handoff.js');
    const node = (url: string, inlinks: string[]) => ({ url, inlinks, outlinks: [], inlinkCount: inlinks.length, outlinkCount: 0, clickDepth: 1, isOrphan: false });
    const graph = { totalPages: 4, orphanPages: [], maxClickDepth: 2, nodes: {
      'https://x.test/': node('https://x.test/', []),
      'https://x.test/a/': node('https://x.test/a/', []),
      'https://x.test/b/': node('https://x.test/b/', []),
      'https://x.test/new/': node('https://x.test/new/', ['https://x.test/a/', 'https://x.test/new/', 'https://x.test/unindexed/']),
    } };
    const indexed = new Set(['https://x.test/', 'https://x.test/a/', 'https://x.test/b/']);
    const imp = new Map([['https://x.test/b/', 50], ['https://x.test/', 10]]);
    const a = linkAdvice('https://x.test/new/', graph, indexed, imp);
    expect(a).toEqual({ total: 2, fromIndexed: 1, fromHome: false, suggest: ['https://x.test/b/', 'https://x.test/'] });
  });
});
