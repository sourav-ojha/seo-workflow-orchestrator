import type { SearchMetricsSnapshot } from './normalizer/types.js';
import { strikingGain } from './opportunities/scoring.js';

export interface ClusterQuery { query: string; impressions: number; clicks: number; position: number; alignment?: QueryAlignment }
export interface PageCluster {
  page: string;
  /** Title and H1 as served in the static HTML, when the page could be fetched. */
  pageText?: PageTextFacts;
  impressions: number;
  clicks: number;
  bestPosition: number;
  /** Sum of per-query striking gains (generic CTR curve). An estimate for ranking, not a forecast. */
  estimatedClickGain: number;
  queries: ClusterQuery[];
}
export interface QueryAlignment {
  inTitle: boolean;
  inH1: boolean | null;
  inDescription: boolean;
  /** Query terms missing from the title. */
  missingInTitle: string[];
}
export interface PageTextFacts { title: string | null; h1: string | null; description: string | null }

const MAX_GAIN_POSITION = 20;
const MIN_GAIN_IMPRESSIONS = 3;
/** Queries below this volume are listed but not title-checked: too little signal to rewrite a title for. */
const MIN_ALIGNMENT_IMPRESSIONS = 5;

function isBrand(query: string, brandTerms: string[]): boolean {
  const q = query.toLowerCase();
  return brandTerms.some((t) => t && q.includes(t.toLowerCase()));
}

/**
 * Groups non-brand queries under the single page that gets most of their impressions, so work
 * is planned per page ("this page: 7 queries, 71 impressions") instead of per keyword.
 */
export function buildClusters(snapshot: SearchMetricsSnapshot, options: { brandTerms?: string[]; ctrCurve?: number[]; maxClusters?: number; maxQueries?: number } = {}): PageCluster[] {
  const brandTerms = options.brandTerms ?? [];
  const byQuery = new Map<string, { page: string; impressions: number; clicks: number; position: number }[]>();
  for (const row of snapshot.byQueryAndPage) {
    if (!row.measured || !row.query || !row.page || row.impressions === null || row.clicks === null || row.position === null || row.position <= 0) continue;
    if (isBrand(row.query, brandTerms)) continue;
    const list = byQuery.get(row.query) ?? [];
    list.push({ page: row.page, impressions: row.impressions, clicks: row.clicks, position: row.position });
    byQuery.set(row.query, list);
  }
  const clusters = new Map<string, PageCluster>();
  for (const [query, rows] of byQuery) {
    const totalImpressions = rows.reduce((s, r) => s + r.impressions, 0);
    const totalClicks = rows.reduce((s, r) => s + r.clicks, 0);
    // Primary page = most impressions, then best position, then name (deterministic).
    const primary = [...rows].sort((a, b) => b.impressions - a.impressions || a.position - b.position || a.page.localeCompare(b.page))[0]!;
    const weightedPosition = rows.reduce((s, r) => s + r.position * r.impressions, 0) / Math.max(1, totalImpressions);
    const cluster = clusters.get(primary.page) ?? { page: primary.page, impressions: 0, clicks: 0, bestPosition: Infinity, estimatedClickGain: 0, queries: [] };
    cluster.impressions += totalImpressions;
    cluster.clicks += totalClicks;
    cluster.bestPosition = Math.min(cluster.bestPosition, primary.position);
    // Only page-1/2 queries with a few impressions add estimated gain; deeper or rarer ones are noise.
    if (weightedPosition <= MAX_GAIN_POSITION && totalImpressions >= MIN_GAIN_IMPRESSIONS) cluster.estimatedClickGain += strikingGain(totalImpressions, totalClicks / Math.max(1, totalImpressions), weightedPosition, options.ctrCurve);
    cluster.queries.push({ query, impressions: totalImpressions, clicks: totalClicks, position: Number(weightedPosition.toFixed(1)) });
    clusters.set(primary.page, cluster);
  }
  const maxQueries = options.maxQueries ?? 8;
  return [...clusters.values()]
    .map((c) => ({
      ...c,
      bestPosition: Number(c.bestPosition.toFixed(1)),
      estimatedClickGain: Number(c.estimatedClickGain.toFixed(1)),
      queries: c.queries.sort((a, b) => b.impressions - a.impressions || a.query.localeCompare(b.query)).slice(0, maxQueries),
    }))
    .sort((a, b) => b.estimatedClickGain - a.estimatedClickGain || b.impressions - a.impressions || a.page.localeCompare(b.page))
    .slice(0, options.maxClusters ?? 15);
}

const STOP = new Set(['a', 'an', 'the', 'for', 'to', 'of', 'in', 'on', 'and', 'or', 'with', 'free', 'online', 'how', 'my', 'your', 'best']);

function normalizeText(text: string): string {
  return text
    .normalize('NFKD').replace(/\p{M}+/gu, '') // café -> cafe
    .toLowerCase()
    .replace(/(\d)\s+(kb|mb|px)\b/g, '$1$2')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}
/** Light suffix stripper so resize/resizer, image/images, size/sizes and gallery/galleries compare equal. */
function stem(word: string): string {
  let w = word;
  if (w.length > 4 && w.endsWith('ies')) w = `${w.slice(0, -3)}y`;
  else {
    for (const suffix of ['ers', 'er', 'ing', 'ed', 'es', 's']) {
      if (suffix === 'ed' && w.length - 2 < 4) continue; // keep speed, need, feed
      if (w.endsWith(suffix) && w.length - suffix.length >= 3 && !(suffix === 's' && w.endsWith('ss'))) { w = w.slice(0, -suffix.length); break; }
    }
  }
  // Drop a final "e" on both singular and plural forms: size/sizes, file/files, resize/resizer.
  w = w.length > 3 && w.endsWith('e') ? w.slice(0, -1) : w;
  return SYNONYMS.get(w) ?? w;
}

/** Words Google treats as interchangeable for these tools. */
const SYNONYMS = new Map([['photo', 'image'], ['picture', 'image'], ['pic', 'image'], ['photograph', 'image'], ['img', 'image']]);

function termPairs(query: string): { stem: string; word: string }[] {
  const seen = new Map<string, string>();
  for (const word of normalizeText(query).split(' ')) {
    if (word && !STOP.has(word) && !seen.has(stem(word))) seen.set(stem(word), word);
  }
  return [...seen].map(([s, word]) => ({ stem: s, word }));
}
export function queryTerms(query: string): string[] {
  return termPairs(query).map((t) => t.stem);
}
function containsAll(text: string | null, terms: string[]): boolean {
  if (!text || !terms.length) return false;
  const words = new Set(normalizeText(text).split(' ').map(stem));
  return terms.every((t) => words.has(t));
}

/** Does the page's own text use the words people searched for? */
export function alignQuery(query: string, facts: PageTextFacts): QueryAlignment | undefined {
  const pairs = termPairs(query);
  if (!pairs.length) return undefined; // only filler words: nothing meaningful to check
  const terms = pairs.map((t) => t.stem);
  const titleWords = new Set(normalizeText(facts.title ?? '').split(' ').map(stem));
  return {
    inTitle: containsAll(facts.title, terms),
    inH1: facts.h1 === null ? null : containsAll(facts.h1, terms),
    inDescription: containsAll(facts.description, terms),
    missingInTitle: pairs.filter((t) => !titleWords.has(t.stem)).map((t) => t.word),
  };
}

export function extractH1(html: string): string | null {
  const m = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
  if (!m) return null;
  return m[1]!.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim() || null;
}

/** Attaches alignment to the leading queries of each cluster using fetched page text. */
export function attachAlignment(clusters: PageCluster[], factsByPage: Map<string, PageTextFacts>, perCluster = 4): void {
  for (const cluster of clusters) {
    const facts = factsByPage.get(cluster.page);
    if (!facts) continue;
    cluster.pageText = facts;
    for (const q of cluster.queries.slice(0, perCluster)) {
      if (q.impressions < MIN_ALIGNMENT_IMPRESSIONS) continue;
      const a = alignQuery(q.query, facts);
      if (a) q.alignment = a;
    }
  }
}
