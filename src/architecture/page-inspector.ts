import { extractInternalLinks, buildLinkGraph, type LinkGraphReport } from './link-graph.js';
import {
  validateStructuredDataAndSocial,
  type ParsedSchemaItem,
} from '../technical/structured-data-validator.js';
import type { TechnicalFinding } from '../technical/siteone-normalizer.js';

export interface PageInspectionOptions {
  urls: string[];
  origin: string;
  siteId: string;
  fetchFn?: typeof fetch;
  concurrency?: number;
  timeoutMs?: number;
}

export interface UnreachablePage {
  url: string;
  reason: string;
}

export interface PageInspectionResult {
  linkGraph: LinkGraphReport;
  schemas: ParsedSchemaItem[];
  findings: TechnicalFinding[];
  /** Pages that could not be fetched as HTML; their links are unknown, not empty. */
  unreachable: UnreachablePage[];
}

export async function inspectPagesArchitectureAndSchemas(
  options: PageInspectionOptions
): Promise<PageInspectionResult> {
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const concurrency = Math.max(1, Math.min(options.concurrency ?? 5, 20));
  const timeoutMs = options.timeoutMs ?? 10000;

  const linkMap = new Map<string, string[]>();
  const allSchemas: ParsedSchemaItem[] = [];
  const allFindings: TechnicalFinding[] = [];
  const unreachable: UnreachablePage[] = [];

  // Work queue with concurrency
  const queue = [...options.urls];
  const workers = Array.from({ length: concurrency }, async () => {
    while (queue.length > 0) {
      const url = queue.shift();
      if (!url) break;

      const fetchOnce = async (): Promise<Response> => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
          return await fetchFn(url, {
            signal: controller.signal,
            headers: {
              'User-Agent': 'SEO-Workflow-Orchestrator/1.0',
              Accept: 'text/html,application/xhtml+xml',
            },
          });
        } finally {
          clearTimeout(timer);
        }
      };

      try {
        let response: Response;
        try {
          response = await fetchOnce();
        } catch {
          response = await fetchOnce(); // one retry for transient network errors/timeouts
        }

        if (!response.ok) {
          unreachable.push({ url, reason: `HTTP ${response.status}` });
          continue;
        }

        const contentType = response.headers.get('content-type') ?? '';
        if (!contentType.includes('html')) {
          linkMap.set(url, []); // reachable but not HTML: genuinely no links
          continue;
        }

        const html = await response.text();

        // 1. Link extraction
        const outlinks = extractInternalLinks(html, url, options.origin);
        linkMap.set(url, outlinks);

        // 2. Structured data and social tags validation
        const valResult = validateStructuredDataAndSocial(html, url, options.siteId);
        allSchemas.push(...valResult.schemas);
        allFindings.push(...valResult.findings);
      } catch (error) {
        unreachable.push({ url, reason: error instanceof Error ? error.message : String(error) });
      }
    }
  });

  await Promise.all(workers);

  const linkGraph = buildLinkGraph(linkMap, options.origin);

  return {
    linkGraph,
    schemas: allSchemas,
    findings: allFindings,
    unreachable,
  };
}
