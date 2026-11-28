export type CwvRating = 'good' | 'needs_improvement' | 'poor';

export interface CruxMetricHistogramBin {
  start: number | string;
  end?: number | string;
  density: number;
}

export interface CruxMetricValue {
  histogram?: CruxMetricHistogramBin[];
  percentiles?: {
    p75?: number | string;
  };
}

export interface CruxRawResponse {
  record?: {
    key?: {
      url?: string;
      origin?: string;
      formFactor?: string;
    };
    metrics?: {
      largest_contentful_paint?: CruxMetricValue;
      interaction_to_next_paint?: CruxMetricValue;
      cumulative_layout_shift?: CruxMetricValue;
      first_contentful_paint?: CruxMetricValue;
      experimental_time_to_first_byte?: CruxMetricValue;
    };
    collectionPeriod?: {
      firstDate?: { year: number; month: number; day: number };
      lastDate?: { year: number; month: number; day: number };
    };
  };
  error?: {
    code: number;
    message: string;
    status?: string;
  };
}

export interface CruxNormalizedMetrics {
  lcpMs?: number;
  lcpRating?: CwvRating;
  inpMs?: number;
  inpRating?: CwvRating;
  cls?: number;
  clsRating?: CwvRating;
  fcpMs?: number;
  fcpRating?: CwvRating;
  ttfbMs?: number;
  ttfbRating?: CwvRating;
  collectionPeriod?: {
    startDate: string;
    endDate: string;
  };
}

export interface CruxQueryResult {
  target: string;
  status: 'complete' | 'insufficient_data';
  isOriginFallback: boolean;
  formFactor: string;
  metrics?: CruxNormalizedMetrics;
  raw?: CruxRawResponse;
}

export interface CruxQueryRequest {
  url?: string;
  origin?: string;
  apiKey?: string;
  accessToken?: string;
  formFactor?: 'PHONE' | 'DESKTOP' | 'ALL_FORM_FACTORS';
  fallbackToOrigin?: boolean;
  outputDir?: string;
}
