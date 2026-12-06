import { z } from 'zod';

const httpsUrl = z.string().url().refine((value) => new URL(value).protocol === 'https:', 'must use HTTPS');

const num = z.number().finite().nonnegative();
const opportunityThresholdsSchema = z.object({
  highImpressionsLowCtr: z.object({ minImpressions: num, maxCtr: num, maxPosition: num }).partial().strict(),
  strikingDistance: z.object({ minPosition: num, maxPosition: num, minImpressions: num }).partial().strict(),
  decliningPerformance: z.object({ minPriorClicks: num, maxClickChangePct: z.number().finite(), minAbsoluteClickDrop: num }).partial().strict(),
  queryDecay: z.object({ minPriorImpressions: num, maxImpressionChangePct: z.number().finite(), minAbsoluteImpressionDrop: num }).partial().strict(),
  highImpressionsLowClicks: z.object({ minImpressions: num, maxClicks: num }).partial().strict(),
  cannibalizationCandidate: z.object({ minQueryImpressions: num, minPages: num, minSharePct: num }).partial().strict(),
}).partial().strict();

export const siteConfigSchema = z.object({
  version: z.literal(1),
  site: z.object({ id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/), name: z.string().min(1), domain: httpsUrl }),
  discovery: z.object({
    sitemap: z.object({ enabled: z.boolean(), urls: z.array(httpsUrl).default([]) }).default({ enabled: true, urls: [] }),
    include: z.array(z.string()).default([]),
    exclude: z.array(z.string()).default([]),
    maxPages: z.number().int().min(1).max(1000).default(50),
  }).default(() => ({ sitemap: { enabled: true, urls: [] }, include: [], exclude: [], maxPages: 50 })),
  integrations: z.object({
    unlighthouse: z.object({
      enabled: z.boolean().default(true),
      strategy: z.array(z.enum(['mobile', 'desktop'])).default(['mobile', 'desktop']),
    }).optional(),
    siteone: z.object({
      enabled: z.boolean().default(true),
    }).optional(),
    searchConsole: z.object({
      enabled: z.boolean().default(false),
      property: z.string().min(1).optional(),
      dataState: z.enum(['final', 'all']).default('final'),
      /** URL Inspection API: per-URL indexing status. Quota is 2,000/day/property; maxUrls bounds one run. */
      inspection: z.object({ enabled: z.boolean().default(true), maxUrls: z.number().int().min(1).max(2000).default(200) }).optional(),
    }).optional(),
    crux: z.object({
      enabled: z.boolean().default(false),
      apiKey: z.string().optional(),
      formFactor: z.enum(['PHONE', 'DESKTOP', 'ALL_FORM_FACTORS']).default('ALL_FORM_FACTORS'),
    }).optional(),
    linkGraph: z.object({
      enabled: z.boolean().default(true),
    }).optional(),
    structuredData: z.object({
      enabled: z.boolean().default(true),
    }).optional(),
  }).default({}).optional(),
  audits: z.object({
    technical: z.boolean().default(true),
    performance: z.boolean().default(true),
    searchPerformance: z.boolean().default(true),
  }).default({ technical: true, performance: true, searchPerformance: true }).optional(),
  search: z.object({
    brandTerms: z.array(z.string().trim().min(1)).default([]),
    windowDays: z.number().int().min(7).max(180).default(28),
    opportunities: opportunityThresholdsSchema.optional(),
    /** Expected CTR for organic positions 1-10 (fractions), replacing the built-in curve. */
    ctrCurve: z.array(z.number().min(0).max(1)).length(10).optional(),
  }).optional(),
  storage: z.object({ type: z.literal('local'), path: z.string() }).default({ type: 'local', path: '.seo-data' }),
});

export type SiteConfig = z.infer<typeof siteConfigSchema>;
