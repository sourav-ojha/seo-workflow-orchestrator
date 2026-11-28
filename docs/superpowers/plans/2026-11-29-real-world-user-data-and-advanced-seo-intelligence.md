# Real-World User Data & Advanced SEO Intelligence Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `subagent-driven-development` (recommended) or `executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Expand the SEO Workflow Orchestrator with real-world user field data (Google CrUX API), internal link graph and orphan page analysis, structured data (JSON-LD) validation, and multi-period content decay detection, verified using rich real-world datasets from `vulncon` and `sizetune`.

**Architecture:** Extend the existing modular adapter pattern:
1. `CrUxAdapter`: Queries Google's Chrome UX Report API for 28-day p75 real-user Core Web Vitals (LCP, INP, CLS, FCP, TTFB) with URL-level and Origin-level fallback.
2. `LinkGraphAnalyzer`: Extracts edge links from crawler outputs, calculates inlink counts and click depth, and surfaces orphan pages.
3. `StructuredDataValidator`: Inspects crawled HTML for JSON-LD schemas (`Event`, `Organization`, `WebApplication`, `FAQPage`, `BreadcrumbList`) and OpenGraph tags, reporting findings into the unified findings pipeline.
4. `ContentDecayDetector`: Evaluates multi-period Search Console snapshots to identify decaying pages and queries before traffic drops entirely.
5. All outputs integrate seamlessly into normalized `snapshot.json`, `report.md`, and CSV artifacts.

**Tech Stack:** TypeScript (strict mode), Node.js 24, native `fetch`, Vitest, Google CrUX API, SiteOne raw crawl JSON, Google Search Console API.

**Reference Datasets:**
- Vulncon Audit: [`.seo-data/vulncon/runs/2026-11-28T19-23-58-872Z-77be62e7/report.md`](file:///Users/sourav/workspace/personal/automated-niche-website-discovery/seo-workflow-orchestrator/.seo-data/vulncon/runs/2026-11-28T19-23-58-872Z-77be62e7/report.md) (6,240 impressions, 225 clicks, 7 opportunities, 26 pages, conference event data)
- SizeTune Audit: [`.seo-data/sizetune/runs/2026-11-28T18-06-49-663Z-87ceb2cb/report.md`](file:///Users/sourav/workspace/personal/automated-niche-website-discovery/seo-workflow-orchestrator/.seo-data/sizetune/runs/2026-11-28T18-06-49-663Z-87ceb2cb/report.md) (38 pages, single-page tools)

---

## Global Constraints

- **Non-Breaking:** All existing CLI commands (`seo audit <site>`, `seo compare <site>`, `seo opportunities <site>`) must remain backward compatible.
- **Strict Distinction:** Every report must explicitly distinguish **Lab Data** (synthetic simulations from Unlighthouse) from **Field Data** (real-user 28-day metrics from CrUX).
- **Graceful CrUX Fallback:** If CrUX returns 404 (insufficient traffic for a specific URL), the adapter must fall back to origin-level field data (`origin: https://...`) or clearly label the URL as having insufficient real-user sample density without failing the audit.
- **Zero Hallucination:** Structured data validator must parse actual JSON-LD scripts and strictly check standard Schema.org structures without external paid tools.
- **All tests passing:** Maintain 100% test coverage with `pnpm test`.

---

## Review Focus (Failure Modes & Edge Cases)

1. **CrUX Traffic Thresholds:** Low-traffic pages (e.g. `/terms` or obscure conference talks) return 404 in CrUX API. Must not mark the step as `failed`; mark as `insufficient_data` or provide origin aggregate.
2. **Relative vs Absolute Internal Links:** Inlink graph calculation must resolve relative paths (`/about`, `../register`, `#anchor`, `?query`) to normalized absolute canonical URLs before computing inlink counts.
3. **Multi-type JSON-LD:** Pages often have `@graph` arrays or multiple separate `<script type="application/ld+json">` tags. The validator must parse all blocks.
4. **Rate Limiting & Quotas:** CrUX API has a default rate limit of 150 queries/minute. Implement batched processing or delay when auditing sites with >50 pages.

---

## Task List

### Task 1: Google CrUX API Adapter (Real-World Field Data)

**Goal:** Create a standalone `CruxAdapter` to fetch 28-day real-user Core Web Vitals (LCP, INP, CLS, FCP, TTFB) from Google Chrome UX Report API.

**Files:**
- Create: `src/performance/crux-adapter.ts`
- Create: `src/performance/crux-types.ts`
- Test: `tests/crux-adapter.test.ts`

**Steps:**
- [x] 1. Write tests in `tests/crux-adapter.test.ts` covering:
  - Successful URL-level query returning p75 LCP, INP, CLS.
  - 404 URL fallback to Origin-level CrUX metrics.
  - Both URL and Origin missing (insufficient data handling).
  - API key authentication via `GOOGLE_CRUX_API_KEY` and fallback to `accessToken`.
- [x] 2. Implement `src/performance/crux-types.ts` with typed metric records (`good`, `needs_improvement`, `poor` distributions and 75th percentile values).
- [x] 3. Implement `src/performance/crux-adapter.ts`:
  - POST to `https://chromeuxreport.googleapis.com/v1/records:queryRecord?key=${apiKey}`.
  - Query form factor: `PHONE` and `ALL_FORM_FACTORS`.
  - Extract `largest_contentful_paint`, `interaction_to_next_paint`, `cumulative_layout_shift`, `first_contentful_paint`.
- [x] 4. Run tests: `pnpm test tests/crux-adapter.test.ts`.

---

### Task 2: Internal Link Graph & Orphan Page Detection

**Goal:** Extract internal link relationships from crawl data, count inlinks per page, calculate click depth, and surface orphan pages.

**Files:**
- Create: `src/architecture/link-graph.ts`
- Create: `src/architecture/types.ts`
- Test: `tests/link-graph.test.ts`

**Steps:**
- [x] 1. Write tests in `tests/link-graph.test.ts` using fixture data from `vulncon` and `sizetune`:
  - Normalized inlink counter per URL.
  - Detection of orphan pages (pages in sitemap with 0 incoming internal links).
  - Click depth calculation starting from homepage (`depth: 0`).
  - Handling of mailto, tel, anchors, and out-of-domain external links.
- [x] 2. Implement `src/architecture/link-graph.ts`:
  - Parse SiteOne raw crawler output `siteone.json` (`links`, `pages`, or HTML anchor extracts).
  - Build directed graph `Map<string, Set<string>>` of internal links.
  - Compute inlink count, outlink count, and BFS shortest-path click depth from origin `/`.
  - Identify sitemap URLs missing from the graph or having inlink count == 0.
- [x] 3. Run tests: `pnpm test tests/link-graph.test.ts`.

---

### Task 3: Structured Data (JSON-LD) & OpenGraph Validator

**Goal:** Parse HTML content from crawled URLs to detect, validate, and report Schema.org JSON-LD scripts and essential OpenGraph tags.

**Files:**
- Create: `src/technical/structured-data-validator.ts`
- Create: `src/technical/structured-data-types.ts`
- Test: `tests/structured-data-validator.test.ts`

**Steps:**
- [x] 1. Write tests in `tests/structured-data-validator.test.ts`:
  - Valid Schema.org detection (`Event` for Vulncon conference, `WebApplication` for SizeTune).
  - Malformed JSON inside `<script type="application/ld+json">`.
  - Missing OpenGraph metadata (`og:title`, `og:image`, `og:description`).
  - Transformation of errors into standard `NormalizedFinding` with severity `warning` or `info`.
- [x] 2. Implement `src/technical/structured-data-validator.ts`:
  - Native regex / lightweight DOM parser to extract all `ld+json` script contents and `<meta property="og:...">` tags.
  - Validate JSON parsing and extract `@type`.
  - Validate essential properties for target types (e.g. `Event` requires `name`, `startDate`, `location`).
- [x] 3. Run tests: `pnpm test tests/structured-data-validator.test.ts`.

---

### Task 4: Content Decay & Multi-Period Trend Rules

**Goal:** Extend Search Console deterministic opportunities engine with rolling trend comparisons to detect decaying content and high-growth queries.

**Files:**
- Modify: `src/search/opportunities/rules.ts`
- Modify: `src/search/opportunities/types.ts`
- Test: `tests/opportunities-rules.test.ts`

**Steps:**
- [x] 1. Write tests in `tests/opportunities-rules.test.ts` covering:
  - `content-decay` rule: Flags pages with >= 20% drop in impressions and >= 15 lost clicks compared to prior 28-day baseline.
  - `emerging-striking-distance` rule: Flags queries moving up from positions 20-50 into 4-20 with surging impressions.
- [x] 2. Implement rules in `src/search/opportunities/rules.ts`:
  - Add `content-decay` evaluator comparing current vs prior search snapshots.
  - Enhance `striking-distance` rule to calculate opportunity score based on position proximity to top 3.
- [x] 3. Run tests: `pnpm test tests/opportunities-rules.test.ts`.

---

### Task 5: Workflow Integration, Consolidated Reporting & Verification

**Goal:** Wire CrUX, link graph, and structured data validation into `runAuditWorkflow` and update Markdown, JSON, and CSV reports.

**Files:**
- Modify: `src/workflow/runner.ts`
- Modify: `src/reporting/consolidated-reports.ts`
- Modify: `src/config/schema.ts`
- Test: `tests/audit-workflow.test.ts`

**Steps:**
- [x] 1. Update `src/config/schema.ts` to allow optional configuration:
  ```yaml
  integrations:
    crux:
      enabled: boolean
      apiKey?: string
    linkGraph:
      enabled: boolean
    structuredData:
      enabled: boolean
  ```
- [x] 2. Update `src/workflow/runner.ts` to execute CrUX, Link Graph, and Structured Data passes.
- [x] 3. Update `src/reporting/consolidated-reports.ts`:
  - Add **Field Performance (CrUX 28-Day Real User Data)** section.
  - Add **Site Architecture & Orphan Pages** section.
  - Add **Structured Data & Rich Snippet Eligibility** section.
- [x] 4. Run real verification using Vulncon and SizeTune data:
  ```sh
  pnpm test
  pnpm seo audit vulncon
  pnpm seo audit sizetune
  ```
- [x] 5. Confirm that all reports render cleanly and no regressions occur.
