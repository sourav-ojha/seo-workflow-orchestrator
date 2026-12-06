export type OpportunityConfidence = 'high' | 'medium' | 'low';

export interface OpportunityTarget {
  query?: string;
  page?: string;
  pages?: string[];
}

export interface OpportunityComparisonPeriod {
  current: { startDate: string; endDate: string };
  prior: { startDate: string; endDate: string };
}

export interface Opportunity {
  id: string;
  ruleId: string;
  category: 'search';
  title: string;
  target: OpportunityTarget;
  inputs: Record<string, number | string>;
  thresholds: Record<string, number | string>;
  comparisonPeriod?: OpportunityComparisonPeriod;
  confidence: OpportunityConfidence;
  isCandidate: boolean;
  /** True when the query contains a configured brand term. */
  isBrand?: boolean;
  explanation: string;
  suggestedAction: string;
}
