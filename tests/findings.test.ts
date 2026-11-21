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
    const first = reconcileFindings([], [finding], true, '2026-01-01T00:00:00.000Z');
    expect(first[0]).toMatchObject({ status: 'new', firstSeenAt: '2026-01-01T00:00:00.000Z', lastSeenAt: '2026-01-01T00:00:00.000Z' });
    const resolved = reconcileFindings(first, [], true, '2026-01-02T00:00:00.000Z');
    expect(resolved[0]).toMatchObject({ status: 'resolved', firstSeenAt: '2026-01-01T00:00:00.000Z' });
    const reopened = reconcileFindings(resolved, [finding], true, '2026-01-03T00:00:00.000Z');
    expect(reopened[0]).toMatchObject({ status: 'reopened', firstSeenAt: '2026-01-01T00:00:00.000Z', lastSeenAt: '2026-01-03T00:00:00.000Z' });
    expect(reconcileFindings(reopened, [], false, '2026-01-04T00:00:00.000Z')).toEqual(reopened);
  });

  it('renders Markdown and escaped CSV with immutable evidence references', () => {
    expect(renderMarkdownReport([finding])).toContain('runs/run-1/raw/siteone.json');
    const csv = renderCsvReport([finding]);
    expect(csv).toContain('"Missing, ""title"""');
    expect(csv).toContain('runs/run-1/raw/siteone.json');
  });
});
