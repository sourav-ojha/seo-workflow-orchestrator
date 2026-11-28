import { describe, expect, it, vi } from 'vitest';
import { inspectPagesArchitectureAndSchemas } from '../src/architecture/page-inspector.js';

describe('inspectPagesArchitectureAndSchemas', () => {
  it('crawls page HTML concurrently and extracts link graph and structured data schemas', async () => {
    const htmlMap: Record<string, string> = {
      'https://vulncon.in/': `
        <html>
          <head>
            <meta property="og:title" content="Vulncon" />
            <meta property="og:image" content="https://vulncon.in/logo.png" />
            <script type="application/ld+json">
              { "@context": "https://schema.org", "@type": "Organization", "name": "Vulncon" }
            </script>
          </head>
          <body>
            <a href="/about">About</a>
            <a href="/events">Events</a>
          </body>
        </html>
      `,
      'https://vulncon.in/about': `
        <html>
          <head>
            <meta property="og:title" content="About" />
            <meta property="og:image" content="https://vulncon.in/logo.png" />
          </head>
          <body>
            <a href="/">Home</a>
          </body>
        </html>
      `,
      'https://vulncon.in/events': `
        <html>
          <head>
            <meta property="og:title" content="Events" />
            <meta property="og:image" content="https://vulncon.in/logo.png" />
          </head>
          <body>
            <a href="/">Home</a>
          </body>
        </html>
      `,
      'https://vulncon.in/orphan': `
        <html>
          <head></head>
          <body>Orphan page with no links in or out</body>
        </html>
      `,
    };

    const mockFetch = vi.fn().mockImplementation(async (url: string) => {
      const content = htmlMap[url];
      if (!content) return { ok: false, status: 404 };
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'text/html' }),
        text: async () => content,
      };
    });

    const result = await inspectPagesArchitectureAndSchemas({
      urls: Object.keys(htmlMap),
      origin: 'https://vulncon.in',
      siteId: 'vulncon',
      fetchFn: mockFetch as unknown as typeof fetch,
      concurrency: 2,
    });

    expect(result.linkGraph.totalPages).toBe(4);
    expect(result.linkGraph.orphanPages).toContain('https://vulncon.in/orphan');
    expect(result.schemas.some((s) => s.type === 'Organization')).toBe(true);
    expect(result.findings.some((f) => f.ruleId === 'seo.og_image_missing')).toBe(true); // orphan is missing og:image
  });
});
