import { createHash } from 'node:crypto';
import type { SearchMetricsSnapshot } from '../normalizer/types.js';
import type { Opportunity } from './types.js';
import { estimateClickGain, expectedCtr, STRIKING_TARGET_POSITION } from './scoring.js';

export interface OpportunityRuleConfig {
  highImpressionsLowCtr: {
    minImpressions: number;
    maxCtr: number;
    maxPosition: number;
  };
  strikingDistance: {
    minPosition: number;
    maxPosition: number;
    minImpressions: number;
  };
  decliningPerformance: {
    minPriorClicks: number;
    maxClickChangePct: number;
    minAbsoluteClickDrop: number;
  };
  queryDecay: {
    minPriorImpressions: number;
    maxImpressionChangePct: number;
    minAbsoluteImpressionDrop: number;
  };
  highImpressionsLowClicks: {
    minImpressions: number;
    maxClicks: number;
  };
  cannibalizationCandidate: {
    minQueryImpressions: number;
    minPages: number;
    minSharePct: number;
  };
}

export const DEFAULT_OPPORTUNITY_CONFIG: OpportunityRuleConfig = {
  highImpressionsLowCtr: {
    minImpressions: 100,
    maxCtr: 0.02,
    maxPosition: 20.0,
  },
  strikingDistance: {
    minPosition: 4.0,
    maxPosition: 20.0,
    minImpressions: 50,
  },
  decliningPerformance: {
    minPriorClicks: 10,
    maxClickChangePct: -0.2,
    minAbsoluteClickDrop: 10,
  },
  queryDecay: {
    minPriorImpressions: 50,
    maxImpressionChangePct: -0.3,
    minAbsoluteImpressionDrop: 20,
  },
  highImpressionsLowClicks: {
    minImpressions: 500,
    maxClicks: 5,
  },
  cannibalizationCandidate: {
    minQueryImpressions: 100,
    minPages: 2,
    minSharePct: 0.15,
  },
};

export type OpportunityConfigOverrides = { [K in keyof OpportunityRuleConfig]?: Partial<OpportunityRuleConfig[K]> };

export interface OpportunityOptions {
  /** Queries containing any of these terms are branded: excluded from cannibalization, tagged elsewhere. */
  brandTerms?: string[];
  /** Expected CTR for positions 1-10, replacing the built-in curve. */
  ctrCurve?: number[];
}

function normalizeQuery(q: string): string {
  return q.toLowerCase().replace(/\s+/g, ' ').trim();
}

function generateId(ruleId: string, key: string): string {
  const hash = createHash('sha256').update(`${ruleId}:${key}`).digest('hex').slice(0, 10);
  return `opp_${ruleId}_${hash}`;
}

export function detectOpportunities(
  current: SearchMetricsSnapshot,
  prior?: SearchMetricsSnapshot,
  configOverrides?: OpportunityConfigOverrides,
  options: OpportunityOptions = {}
): Opportunity[] {
  const brandTerms = (options.brandTerms ?? []).map(normalizeQuery).filter(Boolean);
  const isBrandQuery = (q: string | null | undefined): boolean => {
    if (!q) return false;
    const n = normalizeQuery(q);
    return brandTerms.some((t) => n.includes(t));
  };
  const curve = options.ctrCurve && options.ctrCurve.length ? options.ctrCurve : undefined;
  const D = DEFAULT_OPPORTUNITY_CONFIG;
  const config: OpportunityRuleConfig = {
    highImpressionsLowCtr: { ...DEFAULT_OPPORTUNITY_CONFIG.highImpressionsLowCtr, ...configOverrides?.highImpressionsLowCtr },
    strikingDistance: { ...DEFAULT_OPPORTUNITY_CONFIG.strikingDistance, ...configOverrides?.strikingDistance },
    decliningPerformance: { ...DEFAULT_OPPORTUNITY_CONFIG.decliningPerformance, ...configOverrides?.decliningPerformance },
    queryDecay: { ...DEFAULT_OPPORTUNITY_CONFIG.queryDecay, ...configOverrides?.queryDecay },
    highImpressionsLowClicks: { ...DEFAULT_OPPORTUNITY_CONFIG.highImpressionsLowClicks, ...configOverrides?.highImpressionsLowClicks },
    cannibalizationCandidate: { ...DEFAULT_OPPORTUNITY_CONFIG.cannibalizationCandidate, ...configOverrides?.cannibalizationCandidate },
  };

  const opportunities: Opportunity[] = [];

  // Rule 1: High impressions, low CTR
  for (const item of current.byQuery) {
    if (!item.measured || item.impressions === null || item.clicks === null || item.ctr === null || item.position === null) continue;
    const { minImpressions, maxCtr, maxPosition } = config.highImpressionsLowCtr;
    if (item.impressions >= minImpressions && item.ctr < maxCtr && item.position <= maxPosition) {
      const meetsDefault =
        item.impressions >= D.highImpressionsLowCtr.minImpressions &&
        item.ctr < D.highImpressionsLowCtr.maxCtr &&
        item.position <= D.highImpressionsLowCtr.maxPosition;
      const confidence = !meetsDefault ? 'low' : item.impressions >= minImpressions * 5 ? 'high' : 'medium';
      opportunities.push({
        id: generateId('high-impressions-low-ctr', item.query ?? ''),
        ruleId: 'high-impressions-low-ctr',
        category: 'search',
        title: `Low CTR on high-impression query: '${item.query}'`,
        target: { query: item.query },
        inputs: {
          impressions: item.impressions,
          clicks: item.clicks,
          ctr: Number(item.ctr.toFixed(4)),
          position: Number(item.position.toFixed(2)),
        },
        thresholds: { minImpressions, maxCtr, maxPosition },
        confidence,
        isCandidate: false,
        estimatedClickGain: estimateClickGain(item.impressions, item.ctr, expectedCtr(item.position, curve)),
        ...(isBrandQuery(item.query) ? { isBrand: true } : {}),
        explanation: `Query '${item.query}' generated ${item.impressions} impressions with ${(item.ctr * 100).toFixed(2)}% CTR (below ${(maxCtr * 100).toFixed(1)}% threshold) at average position ${item.position.toFixed(1)}. Improving title tags and meta descriptions could yield additional clicks.`,
        suggestedAction: 'Review and optimize title and meta description to improve organic click-through rate.',
      });
    }
  }

  // Rule 2: Striking distance keywords
  for (const item of current.byQuery) {
    if (!item.measured || item.impressions === null || item.clicks === null || item.position === null) continue;
    const { minPosition, maxPosition, minImpressions } = config.strikingDistance;
    if (item.position >= minPosition && item.position <= maxPosition && item.impressions >= minImpressions) {
      const meetsDefault =
        item.position >= D.strikingDistance.minPosition &&
        item.position <= D.strikingDistance.maxPosition &&
        item.impressions >= D.strikingDistance.minImpressions;
      const confidence = !meetsDefault ? 'low' : item.position <= 10.0 && item.impressions >= minImpressions * 2 ? 'high' : 'medium';
      opportunities.push({
        id: generateId('striking-distance', item.query ?? ''),
        ruleId: 'striking-distance',
        category: 'search',
        title: `Striking distance query: '${item.query}'`,
        target: { query: item.query },
        inputs: {
          position: Number(item.position.toFixed(2)),
          impressions: item.impressions,
          clicks: item.clicks,
          ctr: Number((item.ctr ?? 0).toFixed(4)),
        },
        thresholds: { minPosition, maxPosition, minImpressions },
        confidence,
        isCandidate: false,
        estimatedClickGain: estimateClickGain(item.impressions, item.ctr ?? 0, expectedCtr(Math.max(1, Math.min(STRIKING_TARGET_POSITION, Math.floor(item.position) - 1)), curve)),
        ...(isBrandQuery(item.query) ? { isBrand: true } : {}),
        explanation: `Query '${item.query}' ranks at average position ${item.position.toFixed(1)} with ${item.impressions} impressions. Targeted on-page optimization, content depth, and internal linking could elevate it into top organic positions.`,
        suggestedAction: 'Enhance target page content depth, ensure primary keyword alignment in headings, and add relevant internal links.',
      });
    }
  }

  // Rule 3: Declining performance
  if (prior) {
    const priorPageMap = new Map(prior.byPage.filter((p) => p.measured && p.page).map((p) => [p.page!, p]));
    const comparisonPeriod = { current: current.dateRange, prior: prior.dateRange };
    const { minPriorClicks, maxClickChangePct, minAbsoluteClickDrop } = config.decliningPerformance;

    for (const pageItem of current.byPage) {
      if (!pageItem.measured || !pageItem.page || pageItem.clicks === null || pageItem.impressions === null) continue;
      const priorItem = priorPageMap.get(pageItem.page);
      if (!priorItem || priorItem.clicks === null || priorItem.impressions === null) continue;

      if (priorItem.clicks >= minPriorClicks) {
        const clickDrop = priorItem.clicks - pageItem.clicks;
        const clickChangePct = priorItem.clicks > 0 ? (pageItem.clicks - priorItem.clicks) / priorItem.clicks : 0;

        if (clickChangePct <= maxClickChangePct && clickDrop >= minAbsoluteClickDrop) {
          const confidence = clickDrop >= minAbsoluteClickDrop * 3 ? 'high' : 'medium';
          opportunities.push({
            id: generateId('declining-performance', pageItem.page),
            ruleId: 'declining-performance',
            category: 'search',
            title: `Declining search performance: ${pageItem.page}`,
            target: { page: pageItem.page },
            inputs: {
              currentClicks: pageItem.clicks,
              priorClicks: priorItem.clicks,
              clickDrop,
              clickChangePct: Number(clickChangePct.toFixed(4)),
              currentImpressions: pageItem.impressions,
              priorImpressions: priorItem.impressions,
            },
            thresholds: { minPriorClicks, maxClickChangePct, minAbsoluteClickDrop },
            comparisonPeriod,
            confidence,
            isCandidate: false,
            explanation: `Clicks for '${pageItem.page}' dropped by ${Math.abs(clickChangePct * 100).toFixed(1)}% (-${clickDrop} clicks, from ${priorItem.clicks} to ${pageItem.clicks}) compared to the prior period (${prior.dateRange.startDate}..${prior.dateRange.endDate} vs ${current.dateRange.startDate}..${current.dateRange.endDate}).`,
            suggestedAction: 'Inspect recent content changes, check Search Console indexing status for the URL, and analyze SERP competitors for ranking shifts.',
          });
        }
      }
    }

    // Rule 3b: Query decay (prior-period query comparison)
    const priorQueryMap = new Map(prior.byQuery.filter((q) => q.measured && q.query).map((q) => [q.query!, q]));
    const { minPriorImpressions, maxImpressionChangePct, minAbsoluteImpressionDrop } = config.queryDecay;

    for (const queryItem of current.byQuery) {
      if (!queryItem.measured || !queryItem.query || queryItem.impressions === null) continue;
      const priorItem = priorQueryMap.get(queryItem.query);
      if (!priorItem || priorItem.impressions === null) continue;

      if (priorItem.impressions >= minPriorImpressions) {
        const impressionDrop = priorItem.impressions - queryItem.impressions;
        const impressionChangePct = priorItem.impressions > 0 ? (queryItem.impressions - priorItem.impressions) / priorItem.impressions : 0;

        if (impressionChangePct <= maxImpressionChangePct && impressionDrop >= minAbsoluteImpressionDrop) {
          const confidence = impressionDrop >= minAbsoluteImpressionDrop * 3 ? 'high' : 'medium';
          opportunities.push({
            id: generateId('query-decay', queryItem.query),
            ruleId: 'query-decay',
            category: 'search',
            title: `Decaying search query: '${queryItem.query}'`,
            target: { query: queryItem.query },
            inputs: {
              currentImpressions: queryItem.impressions,
              priorImpressions: priorItem.impressions,
              impressionDrop,
              impressionChangePct: Number(impressionChangePct.toFixed(4)),
              currentClicks: queryItem.clicks ?? 0,
              priorClicks: priorItem.clicks ?? 0,
            },
            thresholds: { minPriorImpressions, maxImpressionChangePct, minAbsoluteImpressionDrop },
            comparisonPeriod,
            confidence,
            isCandidate: false,
            explanation: `Search impressions for query '${queryItem.query}' dropped by ${Math.abs(impressionChangePct * 100).toFixed(1)}% (-${impressionDrop} impressions, from ${priorItem.impressions} to ${queryItem.impressions}).`,
            suggestedAction: 'Update target content for this keyword, refresh dates, and evaluate if competing SERP results have shifted intent.',
          });
        }
      }
    }
  }

  // Rule 4: High impressions, low clicks pages.
  // Brand queries put sitelinks (/about/, /tools/...) in front of users without any intent to click them,
  // so brand traffic is subtracted from each page before thresholds are applied.
  const brandByPage = new Map<string, { impressions: number; clicks: number }>();
  if (brandTerms.length) {
    for (const row of current.byQueryAndPage) {
      if (!row.measured || !row.page || row.impressions === null || row.clicks === null || !isBrandQuery(row.query)) continue;
      const acc = brandByPage.get(row.page) ?? { impressions: 0, clicks: 0 };
      acc.impressions += row.impressions;
      acc.clicks += row.clicks;
      brandByPage.set(row.page, acc);
    }
  }
  for (const item of current.byPage) {
    if (!item.measured || !item.page || item.impressions === null || item.clicks === null) continue;
    const brand = brandByPage.get(item.page) ?? { impressions: 0, clicks: 0 };
    const impressions = Math.max(0, item.impressions - brand.impressions);
    const clicks = Math.max(0, item.clicks - brand.clicks);
    const ctr = impressions > 0 ? clicks / impressions : 0;
    const { minImpressions, maxClicks } = config.highImpressionsLowClicks;
    if (impressions >= minImpressions && clicks <= maxClicks) {
      const confidence = impressions >= minImpressions * 2 ? 'high' : 'medium';
      const brandNote = brand.impressions > 0 ? ` (non-brand; ${brand.impressions} brand impressions excluded)` : '';
      opportunities.push({
        id: generateId('high-impressions-low-clicks', item.page),
        ruleId: 'high-impressions-low-clicks',
        category: 'search',
        title: `High impression, low click page: ${item.page}`,
        target: { page: item.page },
        inputs: {
          impressions,
          clicks,
          ctr: Number(ctr.toFixed(4)),
          ...(brand.impressions > 0 ? { brandImpressionsExcluded: brand.impressions } : {}),
        },
        thresholds: { minImpressions, maxClicks },
        confidence,
        isCandidate: false,
        explanation: `Page '${item.page}' generated ${impressions} impressions${brandNote} but only ${clicks} clicks (CTR ${(ctr * 100).toFixed(2)}%). High visibility with low traffic indicates poor snippet appeal or search intent mismatch.`,
        suggestedAction: 'Audit page title, meta description, and primary search intent to make search snippets more compelling.',
      });
    }
  }

  // Rule 5: Query cannibalization candidate (overlap-only)
  const queryGroupMap = new Map<string, Map<string, { impressions: number; clicks: number }>>();
  for (const item of current.byQueryAndPage) {
    if (!item.measured || !item.query || !item.page || item.impressions === null || item.clicks === null) continue;
    let pageMap = queryGroupMap.get(item.query);
    if (!pageMap) {
      pageMap = new Map();
      queryGroupMap.set(item.query, pageMap);
    }
    const existing = pageMap.get(item.page);
    if (existing) {
      existing.impressions += item.impressions;
      existing.clicks += item.clicks;
    } else {
      pageMap.set(item.page, { impressions: item.impressions, clicks: item.clicks });
    }
  }

  for (const [query, pageMap] of queryGroupMap.entries()) {
    if (isBrandQuery(query)) continue; // brand queries legitimately return home + sitelinks
    if (pageMap.size < config.cannibalizationCandidate.minPages) continue;
    const pageEntries = [...pageMap.entries()].map(([page, stats]) => ({ page, ...stats }));
    const totalQueryImpressions = pageEntries.reduce((sum, p) => sum + p.impressions, 0);
    if (totalQueryImpressions < config.cannibalizationCandidate.minQueryImpressions) continue;

    // Filter pages that receive meaningful share
    const qualifyingPages = pageEntries.filter(
      (p) => p.impressions / totalQueryImpressions >= config.cannibalizationCandidate.minSharePct
    );

    if (qualifyingPages.length >= config.cannibalizationCandidate.minPages) {
      const sortedPages = [...qualifyingPages].sort((a, b) => b.impressions - a.impressions);
      opportunities.push({
        id: generateId('cannibalization-candidate', query),
        ruleId: 'cannibalization-candidate',
        category: 'search',
        title: `Query cannibalization candidate: '${query}'`,
        target: { query, pages: sortedPages.map((p) => p.page) },
        inputs: {
          query,
          totalQueryImpressions,
          qualifyingPagesCount: qualifyingPages.length,
          topPageImpressions: sortedPages[0]?.impressions ?? 0,
          secondPageImpressions: sortedPages[1]?.impressions ?? 0,
        },
        thresholds: {
          minQueryImpressions: config.cannibalizationCandidate.minQueryImpressions,
          minPages: config.cannibalizationCandidate.minPages,
          minSharePct: config.cannibalizationCandidate.minSharePct,
        },
        confidence: 'medium', // Candidate only
        isCandidate: true,
        explanation: `Multiple pages (${sortedPages.map((p) => `'${p.page}'`).join(', ')}) receive impressions for the same query '${query}' with shared visibility. This is a candidate signal and requires manual SERP inspection to determine whether pages target distinct intents or compete.`,
        suggestedAction: 'Inspect SERP ranking URLs to confirm whether Google alternates between pages; if competing, consider consolidating content or clarifying canonical signals.',
      });
    }
  }

  return opportunities.sort((a, b) => a.id.localeCompare(b.id));
}
