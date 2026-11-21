import { parseUrlList, type DiscoveredUrl } from './url-list.js';
import { applyUrlFilters } from './filters.js';

export async function discoverFromSitemaps(sitemaps: string[], origin: string, maxPages: number, includes: string[] = [], excludes: string[] = []): Promise<DiscoveredUrl[]> {
  if (maxPages <= 0) return [];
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
    const locPattern = /<loc>\s*((?:<!\[CDATA\[[\s\S]*?\]\]>|[^<])+?)\s*<\/loc>/i;
    if (blocks.some((block) => !locPattern.test(block[1]!))) {
      throw new Error(`Sitemap contains an entry without a valid <loc>: ${sitemap}`);
    }
    const locations = blocks.map((block) => block[1]!.match(locPattern)![1]!.replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/, '$1').trim().replaceAll('&amp;', '&'));
    if (isIndex) {
      pending.push(...locations.filter((url) => {
        try { return new URL(url).origin === new URL(origin).origin; } catch { return false; }
      }));
      continue;
    }
    const candidates = parseUrlList(locations.join('\n'), origin, Number.MAX_SAFE_INTEGER);
    const matching = new Set(applyUrlFilters(candidates.map((item) => item.url), includes, excludes));
    for (const item of candidates) {
      if (!matching.has(item.url)) continue;
      const existing = urls.get(item.url);
      if (existing) existing.sources = [...new Set([...existing.sources, 'sitemap'])];
      else if (urls.size < maxPages) urls.set(item.url, { ...item, sources: ['sitemap'] });
    }
  }
  return [...urls.values()];
}
