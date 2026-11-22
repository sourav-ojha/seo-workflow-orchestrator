export type GscDimension = 'query' | 'page' | 'date' | 'country' | 'device';

export interface GscRawRow {
  keys?: string[];
  clicks?: number;
  impressions?: number;
  ctr?: number;
  position?: number;
}

export interface GscQueryRequest {
  property: string;
  accessToken: string;
  startDate: string;
  endDate: string;
  dimensions: GscDimension[];
  dataState?: 'final' | 'all';
  outputDir: string;
}

export interface GscQueryMetadata {
  property: string;
  timezone: string;
  dataState: 'final' | 'all';
  freshness: string;
  coverageLimitation: string;
  totalRows: number;
}

export interface GscQueryResult {
  rows: GscRawRow[];
  metadata: GscQueryMetadata;
  rawArtifacts: string[];
}
