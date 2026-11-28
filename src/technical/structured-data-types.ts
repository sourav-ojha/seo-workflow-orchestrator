import type { TechnicalFinding } from './siteone-normalizer.js';

export interface ParsedSchemaItem {
  type: string;
  raw: Record<string, unknown>;
  valid: boolean;
  errors?: string[];
}

export interface ParsedOpenGraph {
  title?: string;
  description?: string;
  image?: string;
  type?: string;
  url?: string;
  missingFields: string[];
}

export interface StructuredDataValidationResult {
  url: string;
  schemas: ParsedSchemaItem[];
  openGraph: ParsedOpenGraph;
  findings: TechnicalFinding[];
}
