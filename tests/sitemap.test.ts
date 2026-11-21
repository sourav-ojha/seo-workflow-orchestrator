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
});
