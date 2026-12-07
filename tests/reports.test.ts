import { describe, expect, it } from 'vitest';
import {
  renderConsolidatedMarkdownReport,
  renderConsolidatedJsonReport,
  renderOpportunitiesCsvReport,
  type ConsolidatedReportData,
} from '../src/reporting/consolidated-reports.js';

describe('Consolidated Reports', () => {
  const mockReportData: ConsolidatedReportData = {
    site: { id: 'sizetune', name: 'SizeTune Production', domain: 'https://sizetune.com' },
    runId: '2026-11-22T10-00-00-000Z-12345678',
    status: 'complete',
    timestamp: '2026-11-22T10:00:00.000Z',
    discoveredCount: 25,
    auditedCount: 25,
    incompleteDomains: [],
    errors: {},
    technicalFindings: [
      {
        schemaVersion: 1,
        id: 'tech-1',
        identity: { siteId: 'sizetune', ruleId: 'missing-meta-description', target: 'https://sizetune.com/tools/compress' },
        siteId: 'sizetune',
        ruleId: 'missing-meta-description',
        title: 'Missing meta description',
        severity: 'warning',
        status: 'new',
        url: 'https://sizetune.com/tools/compress',
        rawEvidenceRef: 'siteone.json',
        evidence: { tag: 'meta' },
        source: { tool: 'siteone-crawler', findingId: 'f1' },
      },
    ],
    performanceMetrics: [
      {
        schemaVersion: 1,
        url: 'https://sizetune.com/tools/compress',
        strategy: 'mobile',
        dataKind: 'lab',
        sampleCount: 1,
        selectedSample: 'median',
        scores: { performance: 0.95, accessibility: 0.98, bestPractices: 0.96, seo: 1.0 },
        metrics: { lcpMs: 1400, cls: 0.01, tbtMs: 40, fcpMs: 900, inpMs: null, speedIndexMs: 1200 },
        versions: { browser: 'Chrome', unlighthouse: '0.20.0', lighthouse: '13.6.0' },
        environment: { userAgent: 'HeadlessChrome', formFactor: 'mobile' },
      },
    ],
    searchSnapshot: {
      schemaVersion: 1,
      siteId: 'sizetune',
      property: 'sc-domain:sizetune.com',
      collectedAt: '2026-11-22T10:00:00.000Z',
      dateRange: { startDate: '2026-10-25', endDate: '2026-11-21' },
      dataState: 'final',
      coverageLimitation: 'Search Console data reflects top-row aggregated samples; queries and pages below privacy thresholds or long-tail impressions are omitted by Google.',
      isPartial: false,
      totals: { clicks: 120, impressions: 3500, ctr: 0.0343, averagePosition: 6.8 },
      byQuery: [
        { query: 'image compressor online', clicks: 45, impressions: 900, ctr: 0.05, position: 4.1, dataKind: 'search', dataState: 'final', measured: true },
      ],
      byPage: [
        { page: 'https://sizetune.com/tools/compress', clicks: 120, impressions: 3500, ctr: 0.0343, position: 6.8, dataKind: 'search', dataState: 'final', measured: true },
      ],
      byQueryAndPage: [],
    },
    opportunities: [
      {
        id: 'opp_striking_123',
        ruleId: 'striking-distance',
        category: 'search',
        title: "Striking distance query: 'image compressor online'",
        target: { query: 'image compressor online' },
        inputs: { position: 4.1, impressions: 900, clicks: 45 },
        thresholds: { minPosition: 4.0, maxPosition: 20.0, minImpressions: 50 },
        confidence: 'high',
        isCandidate: false,
        explanation: "Query 'image compressor online' ranks at position 4.1 with 900 impressions.",
        suggestedAction: 'Enhance target page content depth and add relevant internal links.',
      },
    ],
  };

  it('keeps brand opportunities out of the action plan and counts', () => {
    const base = mockReportData.opportunities[0]!;
    const data: ConsolidatedReportData = {
      ...mockReportData,
      opportunities: [base, { ...base, id: 'opp_brand', title: "Low CTR on high-impression query: 'sizetune'", target: { query: 'sizetune' }, isBrand: true }],
    };
    const md = renderConsolidatedMarkdownReport(data);
    expect(md).not.toContain("| Low CTR on high-impression query: 'sizetune'");
    expect(md).toContain('(+1 brand, informational)');
    const json = JSON.parse(renderConsolidatedJsonReport(data));
    expect(json.actionPlan.some((a: { title: string }) => a.title.includes("'sizetune'"))).toBe(false);
    expect(json.summary.opportunitiesCount).toBe(1);
    expect(json.summary.brandOpportunitiesCount).toBe(1);
    expect(json.opportunities).toHaveLength(2); // raw data keeps the brand finding
  });

  it('renders consolidated Markdown report with executive summary, technical, performance, search, and action plan', () => {
    const md = renderConsolidatedMarkdownReport(mockReportData);

    expect(md).toContain('# SEO Audit Consolidated Report: SizeTune Production (sizetune)');
    expect(md).toContain('## Executive Summary');
    expect(md).toContain('Total URLs Discovered: 25');
    expect(md).toContain('Total URLs Audited: 25');
    expect(md).toContain('Audit Status: **COMPLETE**');

    expect(md).toContain('## Technical SEO Findings');
    expect(md).toContain('Missing meta description');
    expect(md).toContain('https://sizetune.com/tools/compress');

    expect(md).toContain('## Lab Performance Audit (Unlighthouse)');
    expect(md).toContain('Lab data notice:');
    expect(md).toContain('0.95');

    expect(md).toContain('## Search Performance (Google Search Console)');
    expect(md).toContain('Total Organic Clicks: 120');
    expect(md).toContain('Total Organic Impressions: 3500');
    expect(md).toContain('Search Console data reflects top-row aggregated samples');

    expect(md).toContain('## Consolidated Action Plan');
    expect(md).toContain('Striking distance query');
    expect(md).toContain('Enhance target page content depth');
  });

  it('renders consolidated JSON report adhering to schema version 1', () => {
    const jsonStr = renderConsolidatedJsonReport(mockReportData);
    const parsed = JSON.parse(jsonStr);

    expect(parsed.schemaVersion).toBe(1);
    expect(parsed.site.id).toBe('sizetune');
    expect(parsed.status).toBe('complete');
    expect(parsed.summary.technicalFindingsCount).toBe(1);
    expect(parsed.summary.opportunitiesCount).toBe(1);
    expect(parsed.actionPlan).toHaveLength(2); // 1 technical + 1 search opportunity
    expect(parsed.actionPlan[0].priority).toBe('medium'); // warning severity maps to medium
    expect(parsed.actionPlan[1].priority).toBe('high'); // high confidence maps to high
  });

  it('renders CSV export of opportunities with all required columns', () => {
    const csv = renderOpportunitiesCsvReport(mockReportData.opportunities);
    expect(csv).toContain('id,ruleId,category,title,target,confidence,isCandidate,explanation,suggestedAction');
    expect(csv).toContain('opp_striking_123');
    expect(csv).toContain('striking-distance');
    expect(csv).toContain('image compressor online');
  });
});
