export interface DiscoveredUrl {
  url: string;
  sources: string[];
}

export function parseUrlList(content: string, origin: string, maxPages: number): DiscoveredUrl[] {
  if (maxPages <= 0) return [];
  const allowedOrigin = new URL(origin).origin;
  const unique = new Map<string, DiscoveredUrl>();
  for (const raw of content.split(/\r?\n/)) {
    const candidate = raw.trim();
    if (!candidate || candidate.startsWith('#')) continue;
    let url: URL;
    try { url = new URL(candidate); } catch { continue; }
    if (url.protocol !== 'https:' || url.origin !== allowedOrigin) continue;
    const normalized = url.toString();
    unique.set(normalized, { url: normalized, sources: ['url-list'] });
    if (unique.size >= maxPages) break;
  }
  return [...unique.values()];
}
