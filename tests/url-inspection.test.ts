import { describe, expect, it } from 'vitest';
import { indexingFindings, inspectUrls, type IndexStatus } from '../src/search/inspection/url-inspection.js';

const ok = (r: Record<string, string>) => new Response(JSON.stringify({ inspectionResult: { indexStatusResult: r } }), { status: 200 });

describe('URL inspection', () => {
  it('caps the number of inspected URLs and reports how many were skipped', async () => {
    const calls: string[] = [];
    const fetchFn = (async (_u: string, init: RequestInit) => { calls.push(JSON.parse(init.body as string).inspectionUrl); return ok({ verdict: 'PASS' }); }) as unknown as typeof fetch;
    const urls = ['https://x.test/c', 'https://x.test/a', 'https://x.test/b'];
    const res = await inspectUrls({ accessToken: 't', property: 'sc-domain:x.test', urls, maxUrls: 2, fetchFn });
    expect(res.statuses.map((s) => s.url)).toEqual(['https://x.test/a', 'https://x.test/b']);
    expect(res.skipped).toBe(1);
    expect(calls).toHaveLength(2);
  });

  it('turns an HTTP error into an ERROR status without leaking the body', async () => {
    const fetchFn = (async () => new Response('{"secret":"account-details"}', { status: 403 })) as unknown as typeof fetch;
    const res = await inspectUrls({ accessToken: 't', property: 'p', urls: ['https://x.test/a'], maxUrls: 5, fetchFn });
    expect(res.statuses[0]).toMatchObject({ verdict: 'ERROR', error: 'HTTP 403' });
    expect(JSON.stringify(res)).not.toContain('account-details');
  });

  it('classifies not-indexed, canonical mismatch and failed lookups separately', () => {
    const statuses: IndexStatus[] = [
      { url: 'https://x.test/ok', verdict: 'PASS', googleCanonical: 'https://x.test/ok/', userCanonical: 'https://x.test/ok/' },
      { url: 'https://x.test/slash', verdict: 'PASS', googleCanonical: 'https://x.test/slash', userCanonical: 'https://x.test/slash/' },
      { url: 'https://x.test/diff', verdict: 'PASS', googleCanonical: 'https://x.test/other/', userCanonical: 'https://x.test/diff/' },
      { url: 'https://x.test/new', verdict: 'NEUTRAL', coverageState: 'Discovered - currently not indexed' },
      { url: 'https://x.test/err', verdict: 'ERROR', error: 'HTTP 500' },
    ];
    const f = indexingFindings(statuses, 'x');
    expect(f.map((x) => [x.ruleId, x.url])).toEqual([
      ['index.canonical_mismatch', 'https://x.test/diff'],
      ['index.not_indexed', 'https://x.test/new'],
      ['index.inspection_failed', 'https://x.test/err'],
    ]);
    expect(f[1]?.title).toContain('Discovered - currently not indexed');
  });
});

describe('URL inspection hardening', () => {
  it('treats an empty result as a failed lookup, not as not-indexed', async () => {
    const fetchFn = (async () => new Response('{}', { status: 200 })) as unknown as typeof fetch;
    const res = await inspectUrls({ accessToken: 't', property: 'p', urls: ['https://x.test/a'], maxUrls: 5, fetchFn });
    expect(res.statuses[0]).toMatchObject({ verdict: 'ERROR' });
    expect(indexingFindings(res.statuses, 'x')[0]?.ruleId).toBe('index.inspection_failed');
  });

  it('ignores intentional exclusions such as alternate pages and noindex', () => {
    const f = indexingFindings([
      { url: 'https://x.test/a', verdict: 'NEUTRAL', coverageState: 'Alternate page with proper canonical tag' },
      { url: 'https://x.test/b', verdict: 'NEUTRAL', coverageState: "Excluded by 'noindex' tag" },
    ], 'x');
    expect(f).toHaveLength(0);
  });

  it('stops after sustained 429s and reports quota exceeded instead of failing every URL', async () => {
    let calls = 0;
    const fetchFn = (async () => { calls++; return new Response('{}', { status: 429 }); }) as unknown as typeof fetch;
    const urls = Array.from({ length: 20 }, (_, i) => `https://x.test/${i}`);
    const res = await inspectUrls({ accessToken: 't', property: 'p', urls, maxUrls: 20, concurrency: 1, fetchFn });
    expect(res.quotaExceeded).toBe(true);
    expect(calls).toBeLessThanOrEqual(3);
    expect(res.skipped).toBeGreaterThan(15);
  });
});
