import { describe, expect, it } from 'vitest';
import { estimateClickGain, expectedCtr } from '../src/search/opportunities/scoring.js';
import { detectOpportunities } from '../src/search/opportunities/rules.js';
import type { SearchMetricsSnapshot } from '../src/search/normalizer/types.js';

const q = (query: string, impressions: number, clicks: number, position: number) => ({ query, impressions, clicks, ctr: clicks / impressions, position, dataKind: 'search' as const, dataState: 'final' as const, measured: true });
const snap = (byQuery: ReturnType<typeof q>[]): SearchMetricsSnapshot => ({
  schemaVersion: 1, siteId: 's', property: 'p', collectedAt: '', dateRange: { startDate: 'a', endDate: 'b' }, dataState: 'final', coverageLimitation: '', isPartial: false,
  totals: { clicks: 0, impressions: 0, ctr: 0, averagePosition: 0 }, byQuery, byPage: [], byQueryAndPage: [],
});

describe('click-gain scoring', () => {
  it('uses a decreasing curve and clamps deep positions', () => {
    expect(expectedCtr(1)).toBeGreaterThan(expectedCtr(5));
    expect(expectedCtr(5)).toBeGreaterThan(expectedCtr(15));
    expect(expectedCtr(15)).toBeGreaterThan(expectedCtr(30));
    expect(expectedCtr(30)).toBeGreaterThan(expectedCtr(90));
    expect(expectedCtr(0.2)).toBe(expectedCtr(1));
  });
  it('never returns a negative gain', () => {
    expect(estimateClickGain(100, 0.5, 0.1)).toBe(0);
    expect(estimateClickGain(100, 0, 0.06)).toBe(6);
  });
  it('scores deep striking-distance queries against a page-one target and honours a custom curve', () => {
    const s = snap([q('deep', 100, 0, 15), q('near', 100, 0, 4.2)]);
    const opps = detectOpportunities(s, undefined, { strikingDistance: { minImpressions: 10, maxPosition: 40 } }).filter((o) => o.ruleId === 'striking-distance');
    const deep = opps.find((o) => o.target.query === 'deep')!;
    const near = opps.find((o) => o.target.query === 'near')!;
    expect(deep.estimatedClickGain).toBe(2); // 100 x (0.02 - 0): reach the bottom of page one
    expect(near.estimatedClickGain).toBeGreaterThan(0); // target is one rank better than where it sits
    const custom = detectOpportunities(s, undefined, { strikingDistance: { minImpressions: 10, maxPosition: 40 } }, { ctrCurve: [0.5, 0.4, 0.3, 0.2, 0.1, 0.05, 0.04, 0.03, 0.02, 0.01] });
    expect(custom.filter((o) => o.ruleId === 'striking-distance').find((o) => o.target.query === 'deep')!.estimatedClickGain).toBe(1);
  });
});
