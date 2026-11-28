import { createHash } from 'node:crypto';
import type { TechnicalFinding } from './siteone-normalizer.js';
import type {
  ParsedSchemaItem,
  ParsedOpenGraph,
  StructuredDataValidationResult,
} from './structured-data-types.js';

export * from './structured-data-types.js';

function generateFindingId(siteId: string, ruleId: string, target: string, variant?: string): string {
  const payload = [siteId, ruleId, target, variant ?? ''].join('::');
  return createHash('sha256').update(payload).digest('hex').slice(0, 24);
}

/**
 * Validates Schema.org JSON-LD scripts and OpenGraph tags in page HTML.
 */
export function validateStructuredDataAndSocial(
  html: string,
  url: string,
  siteId = 'unknown'
): StructuredDataValidationResult {
  const schemas: ParsedSchemaItem[] = [];
  const findings: TechnicalFinding[] = [];

  // 1. Extract and validate all <script type="application/ld+json">
  const ldJsonRegex = /<script\s+[^>]*?type\s*=\s*(["'])application\/ld\+json\1[^>]*?>([\s\S]*?)<\/script>/gis;
  let scriptMatch: RegExpExecArray | null;

  while ((scriptMatch = ldJsonRegex.exec(html)) !== null) {
    const rawContent = scriptMatch[2]?.trim();
    if (!rawContent) continue;

    try {
      const parsed = JSON.parse(rawContent) as Record<string, unknown>;

      // Check if it's a @graph array or single object
      const items: Array<Record<string, unknown>> = Array.isArray(parsed['@graph'])
        ? (parsed['@graph'] as Array<Record<string, unknown>>)
        : Array.isArray(parsed)
        ? (parsed as Array<Record<string, unknown>>)
        : [parsed];

      for (const item of items) {
        if (!item || typeof item !== 'object') continue;
        const schemaType = String(item['@type'] ?? 'Unknown');
        const validation = validateSchemaItem(schemaType, item);

        schemas.push({
          type: schemaType,
          raw: item,
          valid: validation.valid,
          errors: validation.errors.length > 0 ? validation.errors : undefined,
        });

        if (!validation.valid) {
          const fid = generateFindingId(siteId, 'seo.schema_missing_required', url, schemaType);
          findings.push({
            schemaVersion: 1,
            id: fid,
            identity: { siteId, ruleId: 'seo.schema_missing_required', target: url, variant: schemaType },
            siteId,
            ruleId: 'seo.schema_missing_required',
            title: `Structured data for ${schemaType} is missing required fields`,
            severity: 'warning',
            status: 'new',
            source: { tool: 'siteone-crawler', findingId: 'schema-missing-required' },
            url,
            evidence: { schemaType, errors: validation.errors },
            rawEvidenceRef: 'html:ld+json',
          });
        }
      }
    } catch (jsonErr) {
      const fid = generateFindingId(siteId, 'seo.schema_malformed', url);
      findings.push({
        schemaVersion: 1,
        id: fid,
        identity: { siteId, ruleId: 'seo.schema_malformed', target: url },
        siteId,
        ruleId: 'seo.schema_malformed',
        title: 'Malformed JSON inside application/ld+json script',
        severity: 'critical',
        status: 'new',
        source: { tool: 'siteone-crawler', findingId: 'schema-malformed-json' },
        url,
        evidence: { error: jsonErr instanceof Error ? jsonErr.message : String(jsonErr) },
        rawEvidenceRef: 'html:ld+json',
      });
    }
  }

  // 2. Extract OpenGraph tags
  const openGraph = extractOpenGraph(html);

  // If page is an HTML page and lacks og:image
  if (!openGraph.image) {
    const fid = generateFindingId(siteId, 'seo.og_image_missing', url);
    findings.push({
      schemaVersion: 1,
      id: fid,
      identity: { siteId, ruleId: 'seo.og_image_missing', target: url },
      siteId,
      ruleId: 'seo.og_image_missing',
      title: 'Missing OpenGraph image (og:image)',
      severity: 'warning',
      status: 'new',
      source: { tool: 'siteone-crawler', findingId: 'og-image-missing' },
      url,
      evidence: { missing: ['og:image'] },
      rawEvidenceRef: 'html:meta',
    });
  }

  return {
    url,
    schemas,
    openGraph,
    findings,
  };
}

function validateSchemaItem(
  type: string,
  item: Record<string, unknown>
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];

  switch (type.toLowerCase()) {
    case 'event':
      if (!item.name) errors.push("Event requires 'name'");
      if (!item.startDate) errors.push("Event requires 'startDate'");
      break;
    case 'organization':
      if (!item.name) errors.push("Organization requires 'name'");
      break;
    case 'webapplication':
      if (!item.name) errors.push("WebApplication requires 'name'");
      break;
    case 'article':
    case 'blogposting':
      if (!item.headline) errors.push("Article requires 'headline'");
      break;
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

function extractOpenGraph(html: string): ParsedOpenGraph {
  const og: Record<string, string> = {};
  const metaRegex = /<meta\s+[^>]*?(?:property|name)\s*=\s*(["'])(og:[a-zA-Z0-9_:]+)\1[^>]*?content\s*=\s*(["'])(.*?)\3/gis;
  let match: RegExpExecArray | null;

  while ((match = metaRegex.exec(html)) !== null) {
    const prop = match[2]?.toLowerCase();
    const content = match[4]?.trim();
    if (prop && content) {
      og[prop] = content;
    }
  }

  // Also catch reverse attribute order: content="..." property="og:..."
  const reverseMetaRegex = /<meta\s+[^>]*?content\s*=\s*(["'])(.*?)\1[^>]*?(?:property|name)\s*=\s*(["'])(og:[a-zA-Z0-9_:]+)\3/gis;
  while ((match = reverseMetaRegex.exec(html)) !== null) {
    const content = match[2]?.trim();
    const prop = match[4]?.toLowerCase();
    if (prop && content && !og[prop]) {
      og[prop] = content;
    }
  }

  const missingFields: string[] = [];
  if (!og['og:title']) missingFields.push('og:title');
  if (!og['og:description']) missingFields.push('og:description');
  if (!og['og:image']) missingFields.push('og:image');

  return {
    title: og['og:title'],
    description: og['og:description'],
    image: og['og:image'],
    type: og['og:type'],
    url: og['og:url'],
    missingFields,
  };
}
