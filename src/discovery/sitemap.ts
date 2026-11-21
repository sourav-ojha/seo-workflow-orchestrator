import { parseUrlList, type DiscoveredUrl } from './url-list.js';

export async function discoverFromSitemaps(sitemaps: string[], origin: string, maxPages: number): Promise<DiscoveredUrl[]> {
  const urls = new Map<string, DiscoveredUrl>();
  const pending = [...sitemaps];
  const visited = new Set<string>();
  while (pending.length && urls.size < maxPages) {
    const sitemap = pending.shift()!;
    if (visited.has(sitemap)) continue;
    if (new URL(sitemap).origin !== new URL(origin).origin) throw new Error(`Sitemap is outside the configured origin: ${sitemap}`);
    visited.add(sitemap);
    const response = await fetch(sitemap, { redirect: 'manual', signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error(`Sitemap request failed (${response.status}); redirects are not followed: ${sitemap}`);
    const body = await response.text();
    const isIndex = /<sitemapindex\b/i.test(body);
    const root = isIndex ? 'sitemapindex' : 'urlset';
    if (!new RegExp(`<${root}\\b[^>]*>[\\s\\S]*<\\/${root}\\s*>`, 'i').test(body)) {
      throw new Error(`Sitemap XML is malformed or has an unsupported root element: ${sitemap}`);
    }
    const blocks = [...body.matchAll(new RegExp(`<${isIndex ? 'sitemap' : 'url'}\\b[^>]*>([\\s\\S]*?)<\\/${isIndex ? 'sitemap' : 'url'}\\s*>`, 'gi'))];
    if (blocks.some((block) => !/<loc>\s*[^<]+\s*<\/loc>/i.test(block[1]!))) {
      throw new Error(`Sitemap contains an entry without a valid <loc>: ${sitemap}`);
    }
    const locations = blocks.map((block) => block[1]!.match(/<loc>\s*([^<]+?)\s*<\/loc>/i)![1]!.trim().replaceAll('&amp;', '&'));
    if (isIndex) {
      pending.push(...locations.filter((url) => {
        try { return new URL(url).origin === new URL(origin).origin; } catch { return false; }
      }));
      continue;
    }
    for (const item of parseUrlList(locations.join('\n'), origin, maxPages - urls.size)) {
      const existing = urls.get(item.url);
      if (existing) existing.sources.push('sitemap');
      else urls.set(item.url, { ...item, sources: ['sitemap'] });
    }
  }
  return [...urls.values()];
}
