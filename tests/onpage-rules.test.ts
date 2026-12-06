import { describe, expect, it, vi } from 'vitest';
import { aggregateSlashlessRedirects, evaluateOnPageRules, evaluateSitemapRules, extractPageFacts, sitemapStats, type PageFacts } from '../src/technical/onpage-rules.js';
import { inspectPagesArchitectureAndSchemas } from '../src/architecture/page-inspector.js';

const base: PageFacts = {
  url: 'https://sizetune.com/x/', finalUrl: 'https://sizetune.com/x/', redirects: [], headers: {},
  title: 'Resize Image to 50 KB Online | SizeTune', description: 'D'.repeat(120),
  canonical: 'https://sizetune.com/x/', wordCount: 900,
};
const rules = (page: Partial<PageFacts>, opts = {}) => evaluateOnPageRules({ ...base, ...page }, 'sizetune', opts).map((f) => f.ruleId);

describe('on-page rules', () => {
  it('emits nothing for a healthy page', () => {
    expect(rules({})).toEqual([]);
  });
  it('flags title and description length outside bounds, but not missing ones (SiteOne owns those)', () => {
    expect(rules({ title: 'T'.repeat(61) })).toEqual(['seo.title_length']);
    expect(rules({ title: 'Short' })).toEqual(['seo.title_length']);
    expect(rules({ description: 'D'.repeat(161) })).toEqual(['seo.description_length']);
    expect(rules({ description: 'D'.repeat(160) })).toEqual([]);
    expect(rules({ title: null, description: null })).toEqual([]);
  });
  it('flags a canonical that does not match the served URL, ignoring hash and trailing host case', () => {
    expect(rules({ canonical: 'https://sizetune.com/other/' })).toEqual(['seo.canonical_not_self']);
    expect(rules({ canonical: 'https://sizetune.com/x/#top' })).toEqual([]);
  });
  it('distinguishes temporary redirects and chains from a single permanent redirect', () => {
    const hop = (status: number, i: number) => ({ url: `https://sizetune.com/a${i}`, status, location: `https://sizetune.com/a${i + 1}` });
    expect(rules({ redirects: [hop(301, 0)] })).toEqual([]);
    expect(rules({ redirects: [hop(307, 0)] })).toEqual(['http.temporary_redirect']);
    expect(rules({ redirects: [hop(301, 0), hop(308, 1)] })).toEqual(['http.redirect_chain']);
  });
  it('flags thin content except on exempt pages', () => {
    expect(rules({ wordCount: 120 })).toEqual(['content.thin']);
    expect(rules({ wordCount: 120 }, { exemptFromThinContent: true })).toEqual([]);
  });
  it('checks security headers on the homepage only, as a site-level finding', () => {
    expect(rules({}, { isHomepage: false })).toEqual([]);
    const home = evaluateOnPageRules({ ...base, url: 'https://sizetune.com/', finalUrl: 'https://sizetune.com/', canonical: 'https://sizetune.com/', headers: { 'strict-transport-security': 'max-age=1' } }, 'sizetune', { isHomepage: true });
    expect(home).toHaveLength(1);
    expect(home[0]).toMatchObject({ ruleId: 'security.headers_missing', identity: { target: 'https://sizetune.com' } });
    expect(home[0]!.url).toBeUndefined();
    expect((home[0]!.evidence.missing as string[]).length).toBe(2);
  });
  it('produces stable ids across evaluations', () => {
    const a = evaluateOnPageRules({ ...base, wordCount: 5 }, 'sizetune')[0]!;
    const b = evaluateOnPageRules({ ...base, wordCount: 6 }, 'sizetune')[0]!;
    expect(a.id).toBe(b.id);
  });
});

describe('sitemap rules and HTML facts', () => {
  it('counts entries without lastmod', () => {
    const xml = '<urlset><url><loc>a</loc></url><url><loc>b</loc><lastmod>2026-01-01</lastmod></url></urlset>';
    expect(sitemapStats(xml)).toEqual({ entries: 2, withoutLastmod: 1 });
    expect(evaluateSitemapRules(sitemapStats(xml), 'sizetune', 'https://sizetune.com/sitemap-0.xml')[0]).toMatchObject({ ruleId: 'sitemap.missing_lastmod', evidence: { entries: 2, withoutLastmod: 1 } });
    expect(evaluateSitemapRules({ entries: 2, withoutLastmod: 0 }, 'sizetune', 'u')).toEqual([]);
  });
  it('extracts facts regardless of attribute order and quoting, and ignores script/style text', () => {
    const html = `<html><head><title> A &amp; B </title><meta content='It&#39;s fine' name="description"><link href="/c/" rel="canonical"><style>.a{}</style></head><body><script>var x = "many words here";</script><p>one two three</p></body></html>`;
    expect(extractPageFacts(html)).toEqual({ title: 'A & B', description: "It's fine", canonical: '/c/', wordCount: 3 + 0 });
  });
});

describe('inspector integration', () => {
  it('reports temporary redirects reached via internal links and a sitemap without lastmod', async () => {
    const page = (links: string) => `<html><head><title>${'T'.repeat(30)}</title><link rel="canonical" href="https://s.test/"><meta property="og:image" content="x"></head><body>${links} ${'word '.repeat(400)}</body></html>`;
    const fetchFn = vi.fn(async (url: string) => {
      if (url === 'https://s.test/') return new Response(page('<a href="/about">About</a>'), { status: 200, headers: { 'content-type': 'text/html' } });
      if (url === 'https://s.test/about') return new Response(null, { status: 307, headers: { location: '/about/' } });
      if (url === 'https://s.test/sitemap.xml') return new Response('<urlset><url><loc>https://s.test/</loc></url></urlset>', { status: 200 });
      return new Response('', { status: 404 });
    });
    const result = await inspectPagesArchitectureAndSchemas({ urls: ['https://s.test/'], origin: 'https://s.test', siteId: 's', fetchFn: fetchFn as unknown as typeof fetch, sitemapUrls: ['https://s.test/sitemap.xml'] });
    const ids = result.findings.map((f) => f.ruleId);
    expect(ids).toContain('http.temporary_redirect');
    expect(ids).toContain('sitemap.missing_lastmod');
    expect(ids).toContain('security.headers_missing');
    expect(result.findings.find((f) => f.ruleId === 'http.temporary_redirect')?.url).toBe('https://s.test/about');
    expect(result.pages).toHaveLength(1);
    expect(result.unreachable).toEqual([]);
  });

  it('probes slashless variants of trailing-slash URLs and flags 307s', async () => {
    const html = `<html><head><title>${'T'.repeat(30)}</title><meta name="description" content="${'d'.repeat(100)}"><link rel="canonical" href="https://s.test/a/"></head><body>${'word '.repeat(400)}</body></html>`;
    const fetchFn = vi.fn(async (url: string) => {
      if (url === 'https://s.test/a/') return new Response(html, { status: 200, headers: { 'content-type': 'text/html' } });
      if (url === 'https://s.test/a') return new Response(null, { status: 307, headers: { location: '/a/' } });
      return new Response('', { status: 404 });
    });
    const result = await inspectPagesArchitectureAndSchemas({ urls: ['https://s.test/a/'], origin: 'https://s.test', siteId: 's', fetchFn: fetchFn as unknown as typeof fetch });
    const redirect = result.findings.find((f) => f.ruleId === 'http.temporary_redirect');
    expect(redirect?.url).toBe('https://s.test/a');
    expect(redirect?.evidence).toMatchObject({ hops: [{ status: 307, location: 'https://s.test/a/' }] });
  });
});

describe('slashless redirect aggregation', () => {
  const hopPage = (path: string, status = 307, location = `https://x.test${path}/`): PageFacts => ({
    url: `https://x.test${path}`, finalUrl: location, redirects: [{ url: `https://x.test${path}`, status, location }],
    headers: {}, title: null, description: null, canonical: null, wordCount: 1000,
  });
  const run = (pages: PageFacts[]) => aggregateSlashlessRedirects(pages.flatMap((p) => evaluateOnPageRules(p, 'x')), 'x', 'https://x.test');

  it('collapses many slashless temporary redirects into one site-level finding with a stable id', () => {
    const a = run(['/a', '/b', '/c'].map((p) => hopPage(p)));
    const b = run(['/a', '/b', '/c', '/d'].map((p) => hopPage(p)));
    expect(a).toHaveLength(1);
    expect(a[0]?.evidence.count).toBe(3);
    expect(a[0]?.evidence.urls).toEqual(['https://x.test/a', 'https://x.test/b', 'https://x.test/c']);
    expect(a[0]?.url).toBeUndefined();
    expect(b[0]?.id).toBe(a[0]?.id);
    expect(b[0]?.evidence.count).toBe(4);
  });

  it('leaves unrelated and lone temporary redirects as individual findings', () => {
    const out = run([hopPage('/a'), hopPage('/old', 302, 'https://x.test/new/')]);
    expect(out).toHaveLength(2);
    expect(out.every((f) => f.url)).toBe(true);
  });
});
