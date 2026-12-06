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
  /** Estimated extra clicks per reporting window if the issue is fixed (generic CTR curve; an estimate, not a forecast). */
  estimatedClickGain?: number;
  explanation: string;
  suggestedAction: string;
}
