import { describe, expect, it } from 'vitest';
import { normalizeSearchData } from '../src/search/normalizer/normalizer.js';
import type { GscRawRow } from '../src/search/adapter/types.js';

describe('Search Console Data Normalizer', () => {
  it('normalizes raw GSC rows into versioned SearchMetricRecords with schemaVersion 1', () => {
    const rawByQuery: GscRawRow[] = [
      { keys: ['image compressor'], clicks: 25, impressions: 500, ctr: 0.05, position: 4.2 },
    ];
    const rawByPage: GscRawRow[] = [
      { keys: ['https://sizetune.com/image-compressor'], clicks: 25, impressions: 500, ctr: 0.05, position: 4.2 },
    ];
    const rawByQueryAndPage: GscRawRow[] = [
      { keys: ['image compressor', 'https://sizetune.com/image-compressor'], clicks: 25, impressions: 500, ctr: 0.05, position: 4.2 },
    ];

    const snapshot = normalizeSearchData({
      siteId: 'sizetune',
      property: 'sc-domain:sizetune.com',
      dateRange: { startDate: '2026-10-25', endDate: '2026-11-21' },
      dataState: 'final',
      rawByQuery,
      rawByPage,
      rawByQueryAndPage,
    });

    expect(snapshot.schemaVersion).toBe(1);
    expect(snapshot.siteId).toBe('sizetune');
    expect(snapshot.property).toBe('sc-domain:sizetune.com');
    expect(snapshot.dataState).toBe('final');
    expect(snapshot.byQuery).toHaveLength(1);
    expect(snapshot.byQuery[0]?.query).toBe('image compressor');
    expect(snapshot.byQuery[0]?.clicks).toBe(25);
    expect(snapshot.byQuery[0]?.impressions).toBe(500);
    expect(snapshot.byQuery[0]?.ctr).toBe(0.05);
    expect(snapshot.byQuery[0]?.position).toBe(4.2);
    expect(snapshot.byQuery[0]?.measured).toBe(true);
    expect(snapshot.byQuery[0]?.dataKind).toBe('search');

    expect(snapshot.byPage[0]?.page).toBe('https://sizetune.com/image-compressor');
    expect(snapshot.byQueryAndPage[0]?.query).toBe('image compressor');
    expect(snapshot.byQueryAndPage[0]?.page).toBe('https://sizetune.com/image-compressor');
  });

  it('distinguishes measured zero from missing, omitted, or unobserved data', () => {
    // Row explicitly returned by GSC with 0 clicks (measured zero)
    const rawByQuery: GscRawRow[] = [
      { keys: ['obscure keyword'], clicks: 0, impressions: 30, ctr: 0, position: 18.5 },
    ];

    // Inventory includes an audited URL that does NOT appear in GSC's top-row page response
    const rawByPage: GscRawRow[] = [
      { keys: ['https://sizetune.com/active-page'], clicks: 10, impressions: 100, ctr: 0.1, position: 5.0 },
    ];
    const inventoryUrls = [
      'https://sizetune.com/active-page',
      'https://sizetune.com/brand-new-page', // Absent from GSC top rows
    ];

    const snapshot = normalizeSearchData({
      siteId: 'sizetune',
      property: 'sc-domain:sizetune.com',
      dateRange: { startDate: '2026-10-25', endDate: '2026-11-21' },
      rawByQuery,
      rawByPage,
      inventoryUrls,
    });

    // 1. Explicitly returned row with clicks: 0 is measured: true
    const zeroClickQuery = snapshot.byQuery.find((q) => q.query === 'obscure keyword');
    expect(zeroClickQuery).toBeDefined();
    expect(zeroClickQuery?.clicks).toBe(0);
    expect(zeroClickQuery?.impressions).toBe(30);
    expect(zeroClickQuery?.measured).toBe(true);

    // 2. Page in top rows is measured: true
    const activePage = snapshot.byPage.find((p) => p.page === 'https://sizetune.com/active-page');
    expect(activePage?.measured).toBe(true);
    expect(activePage?.clicks).toBe(10);

    // 3. Page absent from top rows is marked as unobserved (measured: false, clicks: null, impressions: null)
    // and NOT falsely reported as measured 0 clicks / 0 impressions
    const absentPage = snapshot.byPage.find((p) => p.page === 'https://sizetune.com/brand-new-page');
    expect(absentPage).toBeDefined();
    expect(absentPage?.measured).toBe(false);
    expect(absentPage?.clicks).toBeNull();
    expect(absentPage?.impressions).toBeNull();
    expect(absentPage?.ctr).toBeNull();
    expect(absentPage?.position).toBeNull();
  });

  it('computes accurate totals and flags partial coverage appropriately', () => {
    const rawByPage: GscRawRow[] = [
      { keys: ['https://sizetune.com/p1'], clicks: 10, impressions: 100, ctr: 0.1, position: 2.0 },
      { keys: ['https://sizetune.com/p2'], clicks: 20, impressions: 300, ctr: 0.067, position: 6.0 },
    ];

    const snapshot = normalizeSearchData({
      siteId: 'sizetune',
      property: 'sc-domain:sizetune.com',
      dateRange: { startDate: '2026-10-25', endDate: '2026-11-21' },
      rawByPage,
    });

    expect(snapshot.totals.clicks).toBe(30);
    expect(snapshot.totals.impressions).toBe(400);
    expect(snapshot.totals.ctr).toBeCloseTo(30 / 400, 4);
    // Weighted average position: (100*2 + 300*6) / 400 = 2000 / 400 = 5.0
    expect(snapshot.totals.averagePosition).toBeCloseTo(5.0, 2);
    expect(snapshot.coverageLimitation).toContain('top-row aggregated sample');
  });

  it('falls back to queryAndPage for totals calculation when byPage and byQuery are empty', () => {
    const rawByQueryAndPage: GscRawRow[] = [
      { keys: ['query a', 'https://sizetune.com/p1'], clicks: 5, impressions: 50, ctr: 0.1, position: 3.0 },
      { keys: ['query b', 'https://sizetune.com/p2'], clicks: 15, impressions: 150, ctr: 0.1, position: 5.0 },
    ];

    const snapshot = normalizeSearchData({
      siteId: 'sizetune',
      property: 'sc-domain:sizetune.com',
      dateRange: { startDate: '2026-10-25', endDate: '2026-11-21' },
      rawByQueryAndPage,
    });

    expect(snapshot.totals.clicks).toBe(20);
    expect(snapshot.totals.impressions).toBe(200);
    expect(snapshot.totals.ctr).toBeCloseTo(0.1);
    expect(snapshot.totals.averagePosition).toBeCloseTo((3.0 * 50 + 5.0 * 150) / 200);
  });
});
