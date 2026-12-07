import { describe, expect, it } from 'vitest';
import { alignQuery, attachAlignment, buildClusters, extractH1, queryTerms } from '../src/search/clusters.js';
import type { SearchMetricsSnapshot } from '../src/search/normalizer/types.js';

const row = (query: string, page: string, impressions: number, position: number, clicks = 0) => ({ query, page, impressions, clicks, ctr: clicks / impressions, position, dataKind: 'search' as const, dataState: 'final' as const, measured: true });
const snap = (rows: ReturnType<typeof row>[]): SearchMetricsSnapshot => ({
  schemaVersion: 1, siteId: 's', property: 'p', collectedAt: '', dateRange: { startDate: 'a', endDate: 'b' }, dataState: 'final', coverageLimitation: '', isPartial: false,
  totals: { clicks: 0, impressions: 0, ctr: 0, averagePosition: 0 }, byQuery: [], byPage: [], byQueryAndPage: rows,
});

describe('page query clusters', () => {
  it('assigns each query to the page with most impressions and excludes brand queries', () => {
    const c = buildClusters(snap([
      row('youtube thumbnail resizer', 'https://x.test/yt/', 30, 34),
      row('youtube thumbnail resizer', 'https://x.test/tools/', 5, 40),
      row('youtube thumbnail resize', 'https://x.test/yt/', 6, 15),
      row('photo pixel checker', 'https://x.test/check/', 8, 12),
      row('x brand', 'https://x.test/about/', 300, 3),
    ]), { brandTerms: ['brand'] });
    expect(c.map((x) => x.page).sort()).toEqual(['https://x.test/check/', 'https://x.test/yt/']);
    const yt = c.find((x) => x.page.endsWith('/yt/'))!;
    expect(yt.queries.map((q) => q.query)).toEqual(['youtube thumbnail resizer', 'youtube thumbnail resize']);
    expect(yt.impressions).toBe(41); // 35 + 6, the cross-page impressions of a query follow the query
    expect(yt.estimatedClickGain).toBeGreaterThan(0); // only the position-15 query counts; the position-34 one is too deep
  });

  it('is deterministic regardless of input order', () => {
    const rows = [row('a b', 'https://x.test/1/', 10, 20), row('c d', 'https://x.test/2/', 10, 20)];
    expect(buildClusters(snap(rows))).toEqual(buildClusters(snap([...rows].reverse())));
  });
});

describe('query to page alignment', () => {
  it('normalises units, plurals and filler words', () => {
    expect(queryTerms('youtube thumbnails')).toHaveLength(2);
    expect(queryTerms('how to resize the image for free')).toEqual(queryTerms('resize image'));
    expect(queryTerms('resize image to 20 kb')).toContain('20kb');
    expect(queryTerms('resize')).toEqual(queryTerms('resizer'));
    expect(queryTerms('image')).toEqual(queryTerms('images'));
  });
  it('flags the words missing from the title', () => {
    const facts = { title: 'YouTube Thumbnail Maker', h1: 'Thumbnail tool', description: null };
    const a = alignQuery('youtube thumbnail converter', facts);
    expect(a?.inTitle).toBe(false);
    expect(a?.missingInTitle).toEqual(['converter']);
    expect(a?.inH1).toBe(false);
    expect(alignQuery('youtube thumbnail', facts)?.inTitle).toBe(true);
    expect(alignQuery('thumbnail', { title: 't', h1: null, description: null })?.inH1).toBeNull();
  });
  it('matches common inflections without false gaps', () => {
    const pairs: [string, string][] = [
      ['youtube thumbnail size', 'YouTube Thumbnail Sizes'], ['image file', 'Image Files'], ['thumbnail maker', 'Make Thumbnails'],
      ['page speed', 'Page Speeds'], ['ip address', 'IP Addresses'], ['compress image', 'Compressing Images'], ['photo gallery', 'Photo Galleries'],
      ['cafe menu', 'Café Menu'],
    ];
    for (const [query, title] of pairs) {
      const a = alignQuery(query, { title, h1: null, description: null });
      expect(a?.missingInTitle, `${query} vs ${title}`).toEqual([]);
    }
  });
  it('does not claim a gap for queries with no meaningful terms or in other scripts', () => {
    expect(alignQuery('how to', { title: 'x', h1: null, description: null })).toBeUndefined();
    expect(alignQuery('изменить размер', { title: 'Изменить размер фото', h1: null, description: null })?.inTitle).toBe(true);
  });
  it('skips zero-position rows and gives deep queries no estimated gain', () => {
    const c = buildClusters(snap([row('zero', 'https://x.test/z/', 10, 0), row('deep', 'https://x.test/d/', 50, 80), row('near', 'https://x.test/n/', 10, 12)]));
    expect(c.map((x) => x.page)).toEqual(['https://x.test/n/', 'https://x.test/d/']);
    expect(c.find((x) => x.page.endsWith('/d/'))!.estimatedClickGain).toBe(0);
    expect(c.find((x) => x.page.endsWith('/n/'))!.queries[0]!.position).toBe(12);
  });
  it('attaches alignment only to pages whose text was fetched', () => {
    const clusters = buildClusters(snap([row('a b', 'https://x.test/1/', 10, 20), row('c d', 'https://x.test/2/', 9, 20)]));
    attachAlignment(clusters, new Map([['https://x.test/1/', { title: 'a b', h1: null, description: null }]]));
    expect(clusters.find((c) => c.page.endsWith('/1/'))!.queries[0]!.alignment?.inTitle).toBe(true);
    expect(clusters.find((c) => c.page.endsWith('/2/'))!.queries[0]!.alignment).toBeUndefined();
  });
  it('extracts the first H1 text', () => {
    expect(extractH1('<h1 class="x">Resize <b>YouTube</b> thumbnails</h1><h1>two</h1>')).toBe('Resize YouTube thumbnails');
    expect(extractH1('<p>none</p>')).toBeNull();
  });
});
