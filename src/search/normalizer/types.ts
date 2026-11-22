export interface SearchMetricRecord {
  query?: string;
  page?: string;
  device?: string;
  country?: string;
  date?: string;
  clicks: number | null;
  impressions: number | null;
  ctr: number | null;
  position: number | null;
  dataKind: 'search';
  dataState: 'final' | 'all';
  measured: boolean;
}

export interface SearchTotals {
  clicks: number;
  impressions: number;
  ctr: number;
  averagePosition: number;
}

export interface SearchMetricsSnapshot {
  schemaVersion: 1;
  siteId: string;
  property: string;
  collectedAt: string;
  dateRange: { startDate: string; endDate: string };
  dataState: 'final' | 'all';
  coverageLimitation: string;
  isPartial: boolean;
  totals: SearchTotals;
  byQuery: SearchMetricRecord[];
  byPage: SearchMetricRecord[];
  byQueryAndPage: SearchMetricRecord[];
}
