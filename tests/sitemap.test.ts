import { describe, expect, it } from 'vitest';
import { discoverFromSitemaps } from '../src/discovery/sitemap.js';

describe('discoverFromSitemaps', () => {
  it('rejects sitemap URLs outside the configured origin', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => new Response('<urlset><url><loc>https://evil.example/</loc></url></urlset>');
    try {
      await expect(discoverFromSitemaps(['https://staging.example/sitemap.xml'], 'https://staging.example/', 10)).resolves.toEqual([]);
    } finally { globalThis.fetch = originalFetch; }
  });

  it('rejects malformed sitemap XML instead of reporting an empty successful inventory', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => new Response('<urlset><url><loc>https://staging.example/a/</loc>');
    try {
      await expect(discoverFromSitemaps(['https://staging.example/sitemap.xml'], 'https://staging.example/', 10)).rejects.toThrow(/malformed/i);
    } finally { globalThis.fetch = originalFetch; }
  });

  it('continues past excluded sitemap entries until it finds the matching page cap', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => new Response('<urlset><url><loc>https://staging.example/no/</loc></url><url><loc>https://staging.example/yes/</loc></url></urlset>');
    try {
      await expect(discoverFromSitemaps(['https://staging.example/sitemap.xml'], 'https://staging.example/', 1, ['/yes/']))
        .resolves.toMatchObject([{ url: 'https://staging.example/yes/' }]);
    } finally { globalThis.fetch = originalFetch; }
  });

  it('extracts CDATA locations and deduplicates sitemap source provenance across repeated entries and index cycles', async () => {
    const originalFetch = globalThis.fetch;
    const responses = new Map([
      ['https://staging.example/index.xml', '<sitemapindex><sitemap><loc>https://staging.example/pages.xml</loc></sitemap><sitemap><loc>https://staging.example/index.xml</loc></sitemap></sitemapindex>'],
      ['https://staging.example/pages.xml', '<urlset><url><loc><![CDATA[https://staging.example/a/?x=1&y=2]]></loc></url><url><loc>https://staging.example/a/?x=1&amp;y=2</loc></url></urlset>'],
    ]);
    globalThis.fetch = async (input) => new Response(responses.get(String(input)));
    try {
      const result = await discoverFromSitemaps(['https://staging.example/index.xml'], 'https://staging.example/', 10);
      expect(result).toEqual([{ url: 'https://staging.example/a/?x=1&y=2', sources: ['sitemap'] }]);
    } finally { globalThis.fetch = originalFetch; }
  });
});
