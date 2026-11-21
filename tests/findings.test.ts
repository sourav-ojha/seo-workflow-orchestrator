import { describe, expect, it } from 'vitest';
import { reconcileFindings } from '../src/technical/findings.js';
import { renderCsvReport, renderMarkdownReport } from '../src/technical/reports.js';
import type { TechnicalFinding } from '../src/technical/siteone-normalizer.js';

const finding: TechnicalFinding = {
  schemaVersion: 1, id: 'abc', identity: { siteId: 'https://example.test', ruleId: 'seo.title_missing', target: 'https://example.test/a' }, siteId: 'https://example.test', ruleId: 'seo.title_missing', title: 'Missing, "title"',
  severity: 'warning', status: 'new', source: { tool: 'siteone-crawler', findingId: 'seo-title-missing' },
  url: 'https://example.test/a', evidence: { text: 'Missing, "title"' }, rawEvidenceRef: 'runs/run-1/raw/siteone.json',
};

describe('finding lifecycle and reports', () => {
  it('preserves first seen, updates last seen, reopens resolved findings, and resolves only on complete runs', () => {
    const completeScope = { auditedUrls: ['https://example.test/a'], completeSite: true };
    const first = reconcileFindings([], [finding], completeScope, '2026-01-01T00:00:00.000Z');
    expect(first[0]).toMatchObject({ status: 'new', firstSeenAt: '2026-01-01T00:00:00.000Z', lastSeenAt: '2026-01-01T00:00:00.000Z' });
    const resolved = reconcileFindings(first, [], completeScope, '2026-01-02T00:00:00.000Z');
    expect(resolved[0]).toMatchObject({ status: 'resolved', firstSeenAt: '2026-01-01T00:00:00.000Z' });
    const reopened = reconcileFindings(resolved, [finding], completeScope, '2026-01-03T00:00:00.000Z');
    expect(reopened[0]).toMatchObject({ status: 'reopened', firstSeenAt: '2026-01-01T00:00:00.000Z', lastSeenAt: '2026-01-03T00:00:00.000Z' });
    expect(reconcileFindings(reopened, [], { auditedUrls: [], completeSite: false }, '2026-01-04T00:00:00.000Z')).toEqual(reopened);
  });

  it('does not resolve findings outside an explicitly audited URL subset', () => {
    const otherPage = { ...finding, id: 'other', url: 'https://example.test/other', identity: { ...finding.identity, target: 'https://example.test/other' } };
    const sitewide = { ...finding, id: 'sitewide', url: undefined, identity: { ...finding.identity, target: 'https://example.test' } };
    const previous = [finding, otherPage, sitewide].map((item) => ({ ...item, status: 'open' as const, firstSeenAt: '2026-01-01T00:00:00.000Z', lastSeenAt: '2026-01-01T00:00:00.000Z' }));
    const result = reconcileFindings(previous, [], { auditedUrls: ['https://example.test/a'], completeSite: false }, '2026-01-02T00:00:00.000Z');
    expect(result.find((item) => item.id === finding.id)?.status).toBe('resolved');
    expect(result.find((item) => item.id === 'other')?.status).toBe('open');
    expect(result.find((item) => item.id === 'sitewide')?.status).toBe('open');
  });

  it('resolves site-wide findings only after a complete sitemap audit', () => {
    const sitewide = { ...finding, id: 'sitewide', url: undefined, identity: { ...finding.identity, target: 'https://example.test' }, status: 'open' as const };
    const result = reconcileFindings([sitewide], [], { auditedUrls: ['https://example.test/a'], completeSite: true }, '2026-01-02T00:00:00.000Z');
    expect(result[0]?.status).toBe('resolved');
  });

  it('renders Markdown and escaped CSV with immutable evidence references', () => {
    expect(renderMarkdownReport([finding])).toContain('runs/run-1/raw/siteone.json');
    const csv = renderCsvReport([finding]);
    expect(csv).toContain('"Missing, ""title"""');
    expect(csv).toContain('runs/run-1/raw/siteone.json');
  });
});
