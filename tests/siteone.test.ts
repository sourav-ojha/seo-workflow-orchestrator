import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { normalizeSiteOneReport } from '../src/technical/siteone-normalizer.js';

const report = {
  crawler: { name: 'SiteOne Crawler', version: '2.5.1', command: 'siteone-crawler', hostname: 'test' },
  results: [
    { url: 'https://example.test/missing', status: '404', extras: [] },
    { url: 'https://example.test/failed', status: '000', extras: [] },
  ],
  summary: { items: [
    { aplCode: 'seo-title-missing', status: 'WARNING', text: '1 page(s) without a title' },
    { aplCode: 'ssl-protocol-unsafe', status: 'CRITICAL', text: 'SSL/TLS protocol TLSv1.0 is unsafe.' },
    { aplCode: 'unknown-future-check', status: 'CRITICAL', text: 'Do not infer a rule' },
  ] },
  tables: {
    '404': { rows: [{ url: 'https://example.test/missing', sourceUqId: 'https://example.test/', statusCode: '404' }] },
    redirects: { rows: [{ url: 'https://example.test/old', targetUrl: 'https://example.test/new', sourceUqId: 'https://example.test/', statusCode: '301' }] },
    seo: { rows: [{ urlPathAndQuery: '/no-title', title: '', description: '', h1: '', indexing: '', deniedByRobotsTxt: '1', robotsIndex: '0' }] },
    'seo-headings': { rows: [{ urlPathAndQuery: '/bad-heading', headings: '<h1>One <h3>Three', headingsErrorsCount: '1' }] },
    'non-unique-titles': { rows: [{ urlPathAndQuery: '/duplicate-title', title: 'Duplicate' }] },
    'non-unique-descriptions': { rows: [{ urlPathAndQuery: '/duplicate-description', description: 'Duplicate' }] },
  },
};

describe('SiteOne normalization', () => {
  it('maps supported evidence, ignores OK and unsupported categories, and is order independent', () => {
    const first = normalizeSiteOneReport(report, 'https://example.test/', 'raw/siteone.json');
    const reversed = normalizeSiteOneReport({ ...report, summary: { items: [...report.summary.items].reverse() }, tables: Object.fromEntries(Object.entries(report.tables).reverse()) }, 'https://example.test/', 'raw/siteone.json');
    expect(first).toEqual(reversed);
    expect(first.findings.map((finding) => finding.ruleId)).toEqual(expect.arrayContaining([
      'http.not_found', 'http.request_failed', 'http.redirect', 'seo.title_missing', 'seo.heading_structure',
      'seo.robots_disallowed', 'seo.noindex', 'seo.title_duplicate', 'seo.meta_description_duplicate',
      'security.tls_unsafe_protocol', 'seo.h1_missing',
    ]));
    expect(first.findings.some((finding) => finding.ruleId === 'unknown-future-check')).toBe(false);
    expect(first.findings.find((finding) => finding.ruleId === 'http.not_found')?.evidence).toMatchObject({ statusCode: '404' });
    expect(first.findings.find((finding) => finding.ruleId === 'http.not_found')?.identity).toMatchObject({ siteId: 'https://example.test', target: 'https://example.test/missing' });
    expect(first.findings.find((finding) => finding.ruleId === 'security.tls_unsafe_protocol')?.severity).toBe('critical');
    expect(first.findings.filter((finding) => finding.ruleId === 'seo.title_duplicate')).toHaveLength(1);
  });

  it('produces the same stable identity for findings regardless of source ordering', () => {
    const a = normalizeSiteOneReport(report, 'https://example.test/', 'raw/siteone.json');
    const b = normalizeSiteOneReport({ ...report, results: [...report.results].reverse() }, 'https://example.test/', 'raw/siteone.json');
    expect(a.findings.map((finding) => finding.id)).toEqual(b.findings.map((finding) => finding.id));
  });

  it('rejects malformed payloads and does not synthesize findings for unsupported checks', () => {
    expect(() => normalizeSiteOneReport({}, 'https://example.test/', 'raw/siteone.json')).toThrow(/SiteOne JSON/);
  });

  it('normalizes the sanitized SiteOne 2.5.1 SizeTune staging output fixture', () => {
    const fixture = JSON.parse(readFileSync(new URL('./fixtures/siteone-v2.5.1.json', import.meta.url), 'utf8'));
    const result = normalizeSiteOneReport(fixture, 'https://example.test/', 'raw/siteone.json');
    expect(result.toolVersion).toBe('2.5.1.20260627');
    expect(result.findings.map((item) => item.ruleId)).toEqual(['seo.canonical_mismatch']);
    expect(result.findings[0]?.url).toBeUndefined();
  });
});
