import { describe, expect, it } from 'vitest';
import { parseUrlList } from '../src/discovery/url-list.js';
import { siteConfigSchema } from '../src/config/schema.js';

describe('parseUrlList', () => {
  it('keeps only unique HTTPS URLs on the configured origin and respects the cap', () => {
    const result = parseUrlList('# comment\nhttps://sizetune-staging.subhamojha9.workers.dev/\nhttps://sizetune-staging.subhamojha9.workers.dev/tools/\nhttps://evil.example/\nhttp://sizetune-staging.subhamojha9.workers.dev/x\nhttps://sizetune-staging.subhamojha9.workers.dev/tools/', 'https://sizetune-staging.subhamojha9.workers.dev/', 1);
    expect(result).toEqual([{ url: 'https://sizetune-staging.subhamojha9.workers.dev/', sources: ['url-list'] }]);
  });

  it('returns no URLs when the remaining capacity is zero or negative', () => {
    expect(parseUrlList('https://example.com/a/', 'https://example.com/', 0)).toEqual([]);
    expect(parseUrlList('https://example.com/a/', 'https://example.com/', -1)).toEqual([]);
  });
});

describe('siteConfigSchema', () => {
  it('fills safe defaults for discovery and local storage', () => {
    const config = siteConfigSchema.parse({
      version: 1,
      site: { id: 'sizetune', name: 'SizeTune Staging', domain: 'https://sizetune-staging.subhamojha9.workers.dev/' },
    });
    expect(config.discovery.maxPages).toBe(50);
    expect(config.discovery.sitemap.enabled).toBe(true);
    expect(config.storage).toEqual({ type: 'local', path: '.seo-data' });
  });
});
