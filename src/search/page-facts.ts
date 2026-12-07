import { extractPageFacts } from '../technical/onpage-rules.js';
import { extractH1, type PageTextFacts } from './clusters.js';

/** Fetches a handful of pages and returns the text signals used for query alignment. Best effort. */
export async function fetchPageTextFacts(urls: string[], fetchFn: typeof fetch = globalThis.fetch, timeoutMs = 10000): Promise<Map<string, PageTextFacts>> {
  const out = new Map<string, PageTextFacts>();
  await Promise.all(urls.map(async (url) => {
    try {
      const res = await fetchFn(url, { redirect: 'follow', signal: AbortSignal.timeout(timeoutMs), headers: { 'User-Agent': 'SEO-Workflow-Orchestrator/1.0' } });
      if (!res.ok || !(res.headers.get('content-type') ?? '').includes('html')) return;
      const html = await res.text();
      const f = extractPageFacts(html);
      out.set(url, { title: f.title, description: f.description, h1: extractH1(html) });
    } catch {
      // alignment is optional context; an unreachable page simply has none
    }
  }));
  return out;
}
