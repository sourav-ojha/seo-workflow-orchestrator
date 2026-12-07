import { describe, expect, it } from 'vitest';
import {
  detectOpportunities,
  DEFAULT_OPPORTUNITY_CONFIG,
  type OpportunityRuleConfig,
} from '../src/search/opportunities/rules.js';
import type { SearchMetricsSnapshot } from '../src/search/normalizer/types.js';

function createMockSnapshot(overrides: Partial<SearchMetricsSnapshot> = {}): SearchMetricsSnapshot {
  return {
    schemaVersion: 1,
    siteId: 'sizetune',
    property: 'sc-domain:sizetune.com',
    collectedAt: '2026-11-21T00:00:00Z',
    dateRange: { startDate: '2026-10-25', endDate: '2026-11-21' },
    dataState: 'final',
    coverageLimitation: 'sample',
    isPartial: false,
    totals: { clicks: 100, impressions: 2000, ctr: 0.05, averagePosition: 8.0 },
    byQuery: [],
    byPage: [],
    byQueryAndPage: [],
    ...overrides,
  };
}

describe('Deterministic Opportunity Rules', () => {
  describe('Rule 1: High impressions, low CTR', () => {
    it('triggers exactly at or above impressions threshold and below CTR threshold', () => {
      // 1. Below impression threshold (99 < 100) -> no opportunity
      const subThreshold = createMockSnapshot({
        byQuery: [{ query: 'q1', clicks: 1, impressions: 99, ctr: 0.01, position: 5.0, dataKind: 'search', dataState: 'final', measured: true }],
      });
      expect(detectOpportunities(subThreshold).filter((o) => o.ruleId === 'high-impressions-low-ctr')).toHaveLength(0);

      // 2. Exactly at impression threshold (100) and below CTR threshold (0.019 < 0.02) -> opportunity
      const atThreshold = createMockSnapshot({
        byQuery: [{ query: 'q2', clicks: 1, impressions: 100, ctr: 0.01, position: 5.0, dataKind: 'search', dataState: 'final', measured: true }],
      });
      const opps = detectOpportunities(atThreshold).filter((o) => o.ruleId === 'high-impressions-low-ctr');
      expect(opps).toHaveLength(1);
      expect(opps[0]?.target.query).toBe('q2');
      expect(opps[0]?.inputs.impressions).toBe(100);
      expect(opps[0]?.inputs.ctr).toBe(0.01);
      expect(opps[0]?.thresholds.minImpressions).toBe(100);
      expect(opps[0]?.thresholds.maxCtr).toBe(0.02);
      expect(opps[0]?.explanation).toContain('q2');

      // 3. At or above CTR threshold (0.02) -> no opportunity
      const highCtr = createMockSnapshot({
        byQuery: [{ query: 'q3', clicks: 2, impressions: 100, ctr: 0.02, position: 5.0, dataKind: 'search', dataState: 'final', measured: true }],
      });
      expect(detectOpportunities(highCtr).filter((o) => o.ruleId === 'high-impressions-low-ctr')).toHaveLength(0);
    });
  });

  describe('Rule 2: Striking distance keywords', () => {
    it('triggers strictly within position range [4.0, 20.0] and at/above impression threshold', () => {
      // Position 3.9 (< 4.0, already top 3) -> no striking-distance opportunity
      const top3 = createMockSnapshot({
        byQuery: [{ query: 'top-kw', clicks: 30, impressions: 100, ctr: 0.3, position: 3.9, dataKind: 'search', dataState: 'final', measured: true }],
      });
      expect(detectOpportunities(top3).filter((o) => o.ruleId === 'striking-distance')).toHaveLength(0);

      // Position 4.0 boundary -> opportunity
      const pos4 = createMockSnapshot({
        byQuery: [{ query: 'pos4-kw', clicks: 10, impressions: 50, ctr: 0.2, position: 4.0, dataKind: 'search', dataState: 'final', measured: true }],
      });
      const opp4 = detectOpportunities(pos4).filter((o) => o.ruleId === 'striking-distance');
      expect(opp4).toHaveLength(1);
      expect(opp4[0]?.target.query).toBe('pos4-kw');

      // Position 20.0 boundary -> opportunity
      const pos20 = createMockSnapshot({
        byQuery: [{ query: 'pos20-kw', clicks: 2, impressions: 50, ctr: 0.04, position: 20.0, dataKind: 'search', dataState: 'final', measured: true }],
      });
      expect(detectOpportunities(pos20).filter((o) => o.ruleId === 'striking-distance')).toHaveLength(1);

      // Position 20.1 (> 20.0) -> no opportunity
      const pos21 = createMockSnapshot({
        byQuery: [{ query: 'pos21-kw', clicks: 1, impressions: 50, ctr: 0.02, position: 20.1, dataKind: 'search', dataState: 'final', measured: true }],
      });
      expect(detectOpportunities(pos21).filter((o) => o.ruleId === 'striking-distance')).toHaveLength(0);

      // Impressions 49 (< 50) -> no opportunity
      const lowImp = createMockSnapshot({
        byQuery: [{ query: 'low-imp', clicks: 1, impressions: 49, ctr: 0.02, position: 10.0, dataKind: 'search', dataState: 'final', measured: true }],
      });
      expect(detectOpportunities(lowImp).filter((o) => o.ruleId === 'striking-distance')).toHaveLength(0);
    });
  });

  describe('Rule 3: Declining performance (prior-period comparison)', () => {
    it('detects significant drops in clicks or impressions between current and prior snapshots', () => {
      const prior = createMockSnapshot({
        dateRange: { startDate: '2026-09-27', endDate: '2026-10-24' },
        byPage: [
          { page: 'https://sizetune.com/p1', clicks: 50, impressions: 1000, ctr: 0.05, position: 4.0, dataKind: 'search', dataState: 'final', measured: true },
          { page: 'https://sizetune.com/p2', clicks: 20, impressions: 200, ctr: 0.1, position: 3.0, dataKind: 'search', dataState: 'final', measured: true },
        ],
      });

      // Current: p1 dropped from 50 to 30 (-40% and -20 clicks, above drop threshold >= 10)
      // p2 dropped from 20 to 15 (-25%, but absolute drop is 5 < 10)
      const current = createMockSnapshot({
        dateRange: { startDate: '2026-10-25', endDate: '2026-11-21' },
        byPage: [
          { page: 'https://sizetune.com/p1', clicks: 30, impressions: 800, ctr: 0.0375, position: 5.5, dataKind: 'search', dataState: 'final', measured: true },
          { page: 'https://sizetune.com/p2', clicks: 15, impressions: 180, ctr: 0.083, position: 3.2, dataKind: 'search', dataState: 'final', measured: true },
        ],
      });

      const opps = detectOpportunities(current, prior).filter((o) => o.ruleId === 'declining-performance');
      expect(opps).toHaveLength(1);
      expect(opps[0]?.target.page).toBe('https://sizetune.com/p1');
      expect(opps[0]?.inputs.priorClicks).toBe(50);
      expect(opps[0]?.inputs.currentClicks).toBe(30);
      expect(opps[0]?.comparisonPeriod?.current.startDate).toBe('2026-10-25');
      expect(opps[0]?.comparisonPeriod?.prior.startDate).toBe('2026-09-27');
      expect(opps[0]?.explanation).toMatch(/dropped by 40(\.0)?%/);
    });

    it('detects query-level decay when impressions drop significantly between periods', () => {
      const prior = createMockSnapshot({
        dateRange: { startDate: '2026-09-27', endDate: '2026-10-24' },
        byQuery: [
          { query: 'vulcon 2026', clicks: 20, impressions: 200, ctr: 0.1, position: 2.0, dataKind: 'search', dataState: 'final', measured: true },
        ],
      });
      const current = createMockSnapshot({
        dateRange: { startDate: '2026-10-25', endDate: '2026-11-21' },
        byQuery: [
          { query: 'vulcon 2026', clicks: 8, impressions: 80, ctr: 0.1, position: 5.0, dataKind: 'search', dataState: 'final', measured: true },
        ],
      });

      const opps = detectOpportunities(current, prior).filter((o) => o.ruleId === 'query-decay');
      expect(opps).toHaveLength(1);
      expect(opps[0]?.target.query).toBe('vulcon 2026');
      expect(opps[0]?.inputs.priorImpressions).toBe(200);
      expect(opps[0]?.inputs.currentImpressions).toBe(80);
      expect(opps[0]?.inputs.impressionDrop).toBe(120);
    });
  });

  describe('Rule 4: High impressions, low clicks pages', () => {
    it('triggers for pages with high impressions (>= 500) and low clicks (<= 5)', () => {
      // 500 impressions, 5 clicks -> opportunity
      const atBoundary = createMockSnapshot({
        byPage: [
          { page: 'https://sizetune.com/page-boundary', clicks: 5, impressions: 500, ctr: 0.01, position: 8.0, dataKind: 'search', dataState: 'final', measured: true },
        ],
      });
      const opps = detectOpportunities(atBoundary).filter((o) => o.ruleId === 'high-impressions-low-clicks');
      expect(opps).toHaveLength(1);
      expect(opps[0]?.target.page).toBe('https://sizetune.com/page-boundary');

      // 500 impressions, 6 clicks -> no opportunity
      const overClicks = createMockSnapshot({
        byPage: [
          { page: 'https://sizetune.com/page-over', clicks: 6, impressions: 500, ctr: 0.012, position: 8.0, dataKind: 'search', dataState: 'final', measured: true },
        ],
      });
      expect(detectOpportunities(overClicks).filter((o) => o.ruleId === 'high-impressions-low-clicks')).toHaveLength(0);

      // 499 impressions, 2 clicks -> no opportunity
      const underImpressions = createMockSnapshot({
        byPage: [
          { page: 'https://sizetune.com/page-under', clicks: 2, impressions: 499, ctr: 0.004, position: 8.0, dataKind: 'search', dataState: 'final', measured: true },
        ],
      });
      expect(detectOpportunities(underImpressions).filter((o) => o.ruleId === 'high-impressions-low-clicks')).toHaveLength(0);
    });
  });

  describe('Rule 5: Query cannibalization candidate', () => {
    it('triggers only when multiple pages share substantial impression overlap for the same query', () => {
      // 2 pages with 50% / 50% split on 200 impressions -> cannibalization candidate
      const overlapping = createMockSnapshot({
        byQueryAndPage: [
          { query: 'image compressor', page: 'https://sizetune.com/compress', clicks: 10, impressions: 100, ctr: 0.1, position: 5.0, dataKind: 'search', dataState: 'final', measured: true },
          { query: 'image compressor', page: 'https://sizetune.com/tools/compress', clicks: 8, impressions: 100, ctr: 0.08, position: 6.0, dataKind: 'search', dataState: 'final', measured: true },
        ],
      });

      const opps = detectOpportunities(overlapping).filter((o) => o.ruleId === 'cannibalization-candidate');
      expect(opps).toHaveLength(1);
      expect(opps[0]?.isCandidate).toBe(true);
      expect(opps[0]?.confidence).toBe('medium');
      expect(opps[0]?.title.toLowerCase()).toContain('candidate');
      expect(opps[0]?.target.query).toBe('image compressor');
      expect(opps[0]?.target.pages).toEqual(['https://sizetune.com/compress', 'https://sizetune.com/tools/compress']);
      expect(opps[0]?.explanation).toContain('candidate signal');
      expect(opps[0]?.explanation).toContain('SERP');
    });

    it('consolidates impressions across duplicate or multi-day rows for the same (query, page) pair', () => {
      const partitioned = createMockSnapshot({
        byQueryAndPage: [
          // Day 1 for page 1: 50 impressions
          { query: 'image compressor', page: 'https://sizetune.com/compress', clicks: 5, impressions: 50, ctr: 0.1, position: 5.0, dataKind: 'search', dataState: 'final', measured: true },
          // Day 2 for page 1: 50 impressions (total for page 1 = 100)
          { query: 'image compressor', page: 'https://sizetune.com/compress', clicks: 5, impressions: 50, ctr: 0.1, position: 5.0, dataKind: 'search', dataState: 'final', measured: true },
          // Page 2: 100 impressions
          { query: 'image compressor', page: 'https://sizetune.com/tools/compress', clicks: 8, impressions: 100, ctr: 0.08, position: 6.0, dataKind: 'search', dataState: 'final', measured: true },
        ],
      });

      const opps = detectOpportunities(partitioned).filter((o) => o.ruleId === 'cannibalization-candidate');
      expect(opps).toHaveLength(1);
      expect(opps[0]?.target.pages).toEqual(['https://sizetune.com/compress', 'https://sizetune.com/tools/compress']);
      expect(opps[0]?.inputs.totalQueryImpressions).toBe(200);
      expect(opps[0]?.inputs.qualifyingPagesCount).toBe(2);
    });

    it('does NOT trigger when one page dominates and the other is negligible noise (< 15% share)', () => {
      // 1 page with 190 impressions (95%), 2nd page with 10 impressions (5% < 15%)
      const dominant = createMockSnapshot({
        byQueryAndPage: [
          { query: 'image compressor', page: 'https://sizetune.com/main', clicks: 20, impressions: 190, ctr: 0.1, position: 3.0, dataKind: 'search', dataState: 'final', measured: true },
          { query: 'image compressor', page: 'https://sizetune.com/noise', clicks: 0, impressions: 10, ctr: 0.0, position: 19.0, dataKind: 'search', dataState: 'final', measured: true },
        ],
      });

      const opps = detectOpportunities(dominant).filter((o) => o.ruleId === 'cannibalization-candidate');
      expect(opps).toHaveLength(0);
    });
  });

  describe('Explanation and Reason Stability', () => {
    it('produces identical deterministic explanations given identical metrics', () => {
      const snap = createMockSnapshot({
        byQuery: [{ query: 'stable-query', clicks: 2, impressions: 200, ctr: 0.01, position: 8.5, dataKind: 'search', dataState: 'final', measured: true }],
      });

      const run1 = detectOpportunities(snap);
      const run2 = detectOpportunities(snap);
      expect(run1).toEqual(run2);
      expect(run1[0]?.explanation).toBe(run2[0]?.explanation);
      expect(run1[0]?.id).toBe(run2[0]?.id);
    });
  });
});

describe('Phase 2: brand terms and per-site thresholds', () => {
  const row = (query: string, page: string, impressions: number, clicks = 1) => ({
    query, page, clicks, impressions, ctr: clicks / impressions, position: 3, dataKind: 'search' as const, dataState: 'final' as const, measured: true,
  });

  it('excludes brand queries from cannibalization but keeps non-brand ones', () => {
    const snap = createMockSnapshot({
      byQueryAndPage: [
        row('SizeTune', 'https://sizetune.com/', 150),
        row('SizeTune', 'https://sizetune.com/about/', 120),
        row('resize photo', 'https://sizetune.com/a/', 150),
        row('resize photo', 'https://sizetune.com/b/', 120),
      ],
    });
    const cannibal = detectOpportunities(snap, undefined, undefined, { brandTerms: ['sizetune'] }).filter((o) => o.ruleId === 'cannibalization-candidate');
    expect(cannibal.map((o) => o.target.query)).toEqual(['resize photo']);
    const without = detectOpportunities(snap).filter((o) => o.ruleId === 'cannibalization-candidate');
    expect(without).toHaveLength(2);
  });

  it('keeps brand queries in low-CTR but tags them isBrand', () => {
    const snap = createMockSnapshot({
      byQuery: [{ query: 'sizetune app', clicks: 2, impressions: 275, ctr: 0.0073, position: 1.2, dataKind: 'search', dataState: 'final', measured: true }],
    });
    const opps = detectOpportunities(snap, undefined, undefined, { brandTerms: ['SizeTune'] }).filter((o) => o.ruleId === 'high-impressions-low-ctr');
    expect(opps).toHaveLength(1);
    expect(opps[0]?.isBrand).toBe(true);
  });

  it('subtracts brand impressions before flagging high-impression low-click pages', () => {
    const page = (p: string, impressions: number, clicks = 0) => ({
      page: p, clicks, impressions, ctr: clicks / impressions, position: 4, dataKind: 'search' as const, dataState: 'final' as const, measured: true,
    });
    const snap = createMockSnapshot({
      byPage: [page('https://sizetune.com/about/', 406), page('https://sizetune.com/tools/', 600)],
      byQueryAndPage: [
        row('sizetune', 'https://sizetune.com/about/', 401, 0),
        row('about sizetune', 'https://sizetune.com/about/', 3, 0),
        row('image tools', 'https://sizetune.com/tools/', 600, 0),
      ],
    });
    const opts = { brandTerms: ['sizetune'] };
    const pages = (o?: typeof opts) => detectOpportunities(snap, undefined, { highImpressionsLowClicks: { minImpressions: 100 } }, o).filter((x) => x.ruleId === 'high-impressions-low-clicks');
    // without brand terms both pages fire; with them /about/ drops out (2 non-brand impressions left)
    expect(pages().map((o) => o.target.page).sort()).toEqual(['https://sizetune.com/about/', 'https://sizetune.com/tools/']);
    expect(pages(opts).map((o) => o.target.page)).toEqual(['https://sizetune.com/tools/']);
  });

  it('reports non-brand impressions and the excluded brand amount for a page that still qualifies', () => {
    const snap = createMockSnapshot({
      byPage: [{ page: 'https://sizetune.com/tools/', clicks: 0, impressions: 700, ctr: 0, position: 4, dataKind: 'search', dataState: 'final', measured: true }],
      byQueryAndPage: [row('sizetune', 'https://sizetune.com/tools/', 200, 0), row('image tools', 'https://sizetune.com/tools/', 500, 0)],
    });
    const [opp] = detectOpportunities(snap, undefined, { highImpressionsLowClicks: { minImpressions: 100 } }, { brandTerms: ['sizetune'] }).filter((x) => x.ruleId === 'high-impressions-low-clicks');
    expect(opp?.inputs.impressions).toBe(500);
    expect(opp?.inputs.brandImpressionsExcluded).toBe(200);
  });

  it('lets per-site overrides lower thresholds and marks sub-default matches low confidence', () => {
    const snap = createMockSnapshot({
      byQuery: [{ query: 'small q', clicks: 0, impressions: 40, ctr: 0, position: 8, dataKind: 'search', dataState: 'final', measured: true }],
    });
    expect(detectOpportunities(snap).filter((o) => o.ruleId === 'high-impressions-low-ctr')).toHaveLength(0);
    const opps = detectOpportunities(snap, undefined, { highImpressionsLowCtr: { minImpressions: 30 } }).filter((o) => o.ruleId === 'high-impressions-low-ctr');
    expect(opps).toHaveLength(1);
    expect(opps[0]?.confidence).toBe('low');
    expect(opps[0]?.isBrand).toBeUndefined();
  });
});
