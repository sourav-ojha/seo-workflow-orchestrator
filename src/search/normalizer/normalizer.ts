import type { GscRawRow } from '../adapter/types.js';
import type { SearchMetricRecord, SearchMetricsSnapshot, SearchTotals } from './types.js';

export interface NormalizeSearchDataOptions {
  siteId: string;
  property: string;
  dateRange: { startDate: string; endDate: string };
  dataState?: 'final' | 'all';
  rawByQuery?: GscRawRow[];
  rawByPage?: GscRawRow[];
  rawByQueryAndPage?: GscRawRow[];
  inventoryUrls?: string[];
  rawArtifacts?: string[];
}

const DEFAULT_COVERAGE_NOTICE =
  'Search Console data reflects top-row aggregated samples; queries and pages below privacy thresholds or long-tail impressions are omitted by Google. Non-appearance in top rows indicates unobserved or below-threshold activity, not measured zero.';

export function normalizeSearchData(options: NormalizeSearchDataOptions): SearchMetricsSnapshot {
  const dataState = options.dataState ?? 'final';
  const rawByQuery = options.rawByQuery ?? [];
  const rawByPage = options.rawByPage ?? [];
  const rawByQueryAndPage = options.rawByQueryAndPage ?? [];

  const byQuery: SearchMetricRecord[] = rawByQuery.map((row) => {
    const query = row.keys?.[0] ?? '';
    return {
      query,
      clicks: typeof row.clicks === 'number' ? row.clicks : 0,
      impressions: typeof row.impressions === 'number' ? row.impressions : 0,
      ctr: typeof row.ctr === 'number' ? row.ctr : 0,
      position: typeof row.position === 'number' ? row.position : 0,
      dataKind: 'search',
      dataState,
      measured: true,
    };
  });

  const observedPages = new Set<string>();
  const byPage: SearchMetricRecord[] = rawByPage.map((row) => {
    const page = row.keys?.[0] ?? '';
    observedPages.add(page);
    return {
      page,
      clicks: typeof row.clicks === 'number' ? row.clicks : 0,
      impressions: typeof row.impressions === 'number' ? row.impressions : 0,
      ctr: typeof row.ctr === 'number' ? row.ctr : 0,
      position: typeof row.position === 'number' ? row.position : 0,
      dataKind: 'search',
      dataState,
      measured: true,
    };
  });

  // If inventoryUrls were provided, include unobserved URLs with measured: false and null metrics
  if (options.inventoryUrls) {
    for (const url of options.inventoryUrls) {
      if (!observedPages.has(url)) {
        byPage.push({
          page: url,
          clicks: null,
          impressions: null,
          ctr: null,
          position: null,
          dataKind: 'search',
          dataState,
          measured: false,
        });
      }
    }
  }

  const byQueryAndPage: SearchMetricRecord[] = rawByQueryAndPage.map((row) => {
    const query = row.keys?.[0] ?? '';
    const page = row.keys?.[1] ?? '';
    return {
      query,
      page,
      clicks: typeof row.clicks === 'number' ? row.clicks : 0,
      impressions: typeof row.impressions === 'number' ? row.impressions : 0,
      ctr: typeof row.ctr === 'number' ? row.ctr : 0,
      position: typeof row.position === 'number' ? row.position : 0,
      dataKind: 'search',
      dataState,
      measured: true,
    };
  });

  // Calculate totals across measured page records (or measured query records, or query-and-page if pages/queries are empty)
  const measuredSource = byPage.filter((p) => p.measured && p.impressions !== null);
  const fallbackQuery = byQuery.filter((q) => q.measured && q.impressions !== null);
  const fallbackQueryAndPage = byQueryAndPage.filter((qp) => qp.measured && qp.impressions !== null);
  const fallbackSource = measuredSource.length
    ? measuredSource
    : fallbackQuery.length
      ? fallbackQuery
      : fallbackQueryAndPage;

  let totalClicks = 0;
  let totalImpressions = 0;
  let weightedPositionSum = 0;

  for (const item of fallbackSource) {
    const clicks = item.clicks ?? 0;
    const impressions = item.impressions ?? 0;
    const position = item.position ?? 0;
    totalClicks += clicks;
    totalImpressions += impressions;
    weightedPositionSum += position * impressions;
  }

  const totals: SearchTotals = {
    clicks: totalClicks,
    impressions: totalImpressions,
    ctr: totalImpressions > 0 ? totalClicks / totalImpressions : 0,
    averagePosition: totalImpressions > 0 ? weightedPositionSum / totalImpressions : 0,
  };

  return {
    schemaVersion: 1,
    siteId: options.siteId,
    property: options.property,
    collectedAt: new Date().toISOString(),
    dateRange: options.dateRange,
    dataState,
    coverageLimitation: DEFAULT_COVERAGE_NOTICE,
    isPartial: byPage.some((p) => !p.measured),
    totals,
    byQuery,
    byPage,
    byQueryAndPage,
  };
}
