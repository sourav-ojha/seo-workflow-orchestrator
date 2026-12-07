# SizeTune: Full Audit and Way Forward

> Status (2026-12-06): Phases 0, 1 and 2 are implemented and pushed. Phase 3 (site-side changes) is open. See the Phase 2 section at the bottom for the latest design.

## Context
"SizeTune" is two things in this repo: the **live site** (sizetune.com, a 38-page client-side image/PDF/date tool site) and the **orchestrator** (`seo-workflow-orchestrator`, the TypeScript CLI that audits it). I audited both.

Evidence: live fetch of all 38 sitemap URLs today, `tsc --noEmit`, `vitest run` (128/128 pass), and a read of `src/workflow/runner.ts`, `src/architecture/*`, `src/technical/siteone-normalizer.ts`, `src/technical/findings.ts`, `src/search/opportunities/rules.ts`, the CI workflow, and the plans/specs.

**Not verifiable here:** `.seo-data/` is gitignored, so I could not read the real GSC numbers, CrUX data, or Lighthouse scores. The 275 impressions / 1.82% CTR / CLS 0.087 figures come from the earlier plan docs, and I did not re-measure them. `www.sizetune.com` was blocked by this sandbox's proxy, so the www to apex redirect is untested.

---

## Part 1: Live site audit (sizetune.com)

**Verdict: technical SEO is already clean. The ceiling is demand and authority, not hygiene.**

| Check | Result |
|---|---|
| Status codes | 38/38 sitemap URLs return 200. Real 404 page with correct 404 status. |
| Canonicals | All 38 self-referencing and absolute. |
| Titles | Unique, 25–59 chars. No duplicates. |
| Meta descriptions | Unique, 136–160 chars (my first read of 24-char outliers was a regex artifact on apostrophes; they're fine). |
| H1 | Exactly one per page. |
| Structured data | JSON-LD on every page (`WebApplication`, `Article`, `BreadcrumbList`, `WebSite`). OG and Twitter card present. No missing alt text. |
| TLS | TLS 1.1 handshake rejected ("no protocols available"). The earlier critical finding is closed. |
| robots / sitemap | Valid. `sitemap-index.xml` points to `sitemap-0.xml`. |
| Server speed | 65–220 ms HTML responses, Cloudflare HIT. |

**Real issues found (small):**
1. `/about` → **307** to `/about/`. Temporary redirect on a canonicalization hop. Should be 301/308.
2. **Sitemap has no `<lastmod>`.** You publish dated guides that cite sources ("date it was last read"), so there is real freshness signal being thrown away.
3. **Thin hub pages:** `/about/` (447 words) and `/guides/` (299 words). Hubs are the pages that should rank for "image size guides".
4. **Security headers are partial:** HSTS has no `includeSubDomains`/`preload`; CSP is only `frame-ancestors`. Not an SEO factor, so low priority.
5. **Homepage lacks `Organization` schema.** The earlier plan asked for it; only `WebApplication` + `WebSite` are present. Minor.
6. Previous plan deviation: homepage title is "Free Online Image Resizer" rather than "Image & Photo Resizer" as specified. Immaterial.

**What this means:** the earlier 5-task remediation plan was executed and is largely confirmed live. Further technical polishing on this site has near-zero expected return.

---

## Part 2: Orchestrator audit (the tool)

### P0: broken, fix first
1. **`pnpm build` fails (17 TS errors); CI is red by construction.** 3 are in `src/workflow/runner.ts`:
   - `runner.ts:23` imports `LinkGraphReport` from `page-inspector.js` (not exported there; it lives in `link-graph.js`/`types.ts`).
   - `runner.ts:184,187` pass `'architecture'` to `onProgress`, but `WorkflowReporter` only allows `'discover'|'technical'|'performance'|'search'`.
   - The other 14 are `noUncheckedIndexedAccess` errors in `tests/link-graph.test.ts` and `tests/structured-data-validator.test.ts`.
   Vitest doesn't typecheck, so 128 green tests hid this. `.github/workflows/seo-audit.yml` runs `pnpm run build` before the audit, so the workflow can't pass.
2. **CI could never succeed even with the build fixed.**
   - GSC auth reads a token file from `.seo-data/<site>/credentials/gsc-oauth.json` (`FileOAuthCredentialStore`), but CI only injects `GOOGLE_CLIENT_ID/SECRET`. The search step fails, so the run is `partial` and exits nonzero.
   - Nothing restores the previous run's `.seo-data`, so `reconcileFindings`, `compare`, and the decline/decay rules have no baseline in CI. Every finding is `new` every run.

### P1: correctness and trust
3. **The link-graph / structured-data pass (`src/architecture/page-inspector.ts`) is a second, independent crawl** with a 3 s timeout. On any error or non-200 it does `linkMap.set(url, [])` and moves on. A slow page then silently becomes "no outlinks", which can manufacture orphans and false depth. It is not recorded as a manifest step and never lands in `incompleteDomains`, so a failed pass looks like a clean one.
4. **Suspected finding-lifecycle bug (needs a failing test first):** inspection findings are appended *after* `reconcileFindings` (`runner.ts` ~lines 176–181). On the next run they're in `previous` but absent from SiteOne's `current`, so they get marked `resolved` and then re-added as new. This likely produces duplicate IDs in `findings.json`. I read the code but did not execute this.
5. **Desktop performance is never audited.** `perfStrategy` collapses `['mobile','desktop']` to `'mobile'`, while the README says both run.
6. **CrUX queries only the origin**, not per-URL, so "field data by page" doesn't exist. For a site this size CrUX will mostly return origin-level or insufficient data. Also, `crux` is not enabled in `sites/sizetune.yaml`, so there is currently no field data at all.
7. **Opportunity thresholds don't fit the site's volume.** `high-impressions-low-ctr` needs ≥100 impressions, `high-impressions-low-clicks` needs ≥500. With roughly 275 brand impressions a month, most long-tail queries never trigger. The 28-day windows are noisy at this scale.
8. **Brand-query cannibalization is a false-positive class.** Brand queries legitimately return the homepage plus sitelinks; there's no `brandTerms` config to exclude them.

### P2: coverage gaps (rules I found by hand in ~30 s that the tool cannot)
No deterministic rules for: title/description length bounds, redirect type (301 vs 307) and chains, sitemap `lastmod`, canonical-vs-sitemap consistency, security headers, www/http to https canonicalization, image alt coverage, thin-content word counts. SiteOne's built-in tables aren't a substitute.

### P3: housekeeping
- `lighthouserc.json` targets a `workers.dev` staging URL and `@lhci/cli` isn't a dependency. It's dead config.
- Progress labels say `[1/4]` but there are 6+ stages (architecture, CrUX are unnumbered).
- Crawler UA string embeds a personal GitHub profile URL.
- `FEATURE-006` (GitHub issue sync) and `FEATURE-007` (local dashboard) are still drafts.

**Opinion on 006/007:** don't build them yet. One person, one 38-page site. An issue-sync bot and a dashboard are tooling for a team problem you don't have. The orchestrator risks becoming the product while the site's traffic stays flat.

---

## Part 3: Way forward (ordered by return on effort)

### Phase 0: make the tool trustworthy (≈½ day, I can do this on approval)
1. Fix the 17 type errors (export/move `LinkGraphReport`; widen `WorkflowReporter` step union to include `architecture`; add non-null guards in the two test files). Gate: `pnpm build && pnpm test` both green.
2. Write a failing test for the suspected duplicate-finding bug (item 4), then fix by moving inspection findings into the reconcile input.
3. Make inspection failures visible: add `architecture` (and `crux`) as real manifest steps; on fetch error/timeout record the URL as unreachable and mark the domain `partial` instead of writing empty outlinks.
4. Run desktop **and** mobile when both configured.
5. CI: either drop GSC from CI (run it locally only) or add a `GSC_TOKEN_JSON` secret restored to the credentials path. Add `actions/cache` or artifact download for `.seo-data` baselines, and a weekly `schedule:` trigger.

### Phase 1: a deterministic on-page rule pack (≈1 day)
Add `seo.title_length`, `seo.description_length`, `http.temporary_redirect`, `sitemap.missing_lastmod`, `sitemap.canonical_mismatch`, `security.headers`, `content.thin`. Reuse the existing `TechnicalFinding` shape, `reconcileFindings`, and `siteone-normalizer.ts` `add()` helper. Fold the inspection pass into one fetch per page that also records status, redirect chain, headers, and word count, so it replaces the separate 3 s crawler rather than adding to it.

### Phase 2: search intelligence that fits a small site
- Add `brandTerms` to `siteConfigSchema` and exclude brand queries from cannibalization.
- Make thresholds config-overridable per site in `sizetune.yaml` (the `configOverrides` parameter already exists on `detectOpportunities`; it just isn't wired to YAML), and default to lower values plus a 90-day window for low-volume sites.
- Enable CrUX in `sizetune.yaml` with an API key from an env var, and treat `insufficient_data` as expected.

### Phase 3: site changes (this is where the traffic is)
These are on the site, not in this repo. I'd run these as a separate session in the site's codebase.
1. Fix the `/about` 307 → 301 (or serve the trailing-slash canonical directly) and emit `lastmod` from the content's real modified date.
2. Beef up `/guides/` and `/about/` hubs with real internal-link blocks, adding `ItemList` schema on `/tools/` and `/guides/`.
3. **Expand the intent-matched long-tail.** The site's best structure is the "resize to N KB" family (20/50/100 KB, signature 10 KB). Add the pages people actually search: exam- and form-specific size requirements (passport, signature, and thumbnail sizes per form), in the same template, each with a sourced requirement the way your guides cite sources. Cite only requirements you can verify from the issuing body.
4. **Distribution, not more audits.** A client-side, no-upload tool has a genuine privacy angle. Submit to tool directories, answer "how do I get my photo under N KB" threads with the relevant page, and get listed on exam-prep resource pages. At 275 brand impressions a month, backlinks matter more than any on-page change.

### Measure
- Weekly scheduled audit (Phase 0, item 5), comparing impressions and clicks on the long-tail set, not the brand query.
- Success target for the next 8 weeks: non-brand clicks (excluding "sizetune" queries) up, and new pages indexed. Choose the numeric target after reading the actual GSC export, which I could not see.

---

## Verification (for Phase 0–2 work once approved)
- `pnpm build` → 0 errors; `pnpm test` → all green, plus new tests for: duplicate-finding regression, inspection-failure becomes `partial`, desktop+mobile both run, each new rule.
- Dry-run `pnpm seo audit sizetune` locally (needs `setup:tools` and GSC token); confirm manifest lists `architecture`/`crux` steps and `findings.json` has unique IDs across two consecutive runs.
- Re-fetch the live site with the same 38-URL script used here to confirm no regressions after any site change.
- CI: trigger `workflow_dispatch` once and confirm green with and without GSC secret.

## Critical files
`src/workflow/runner.ts`, `src/architecture/page-inspector.ts`, `src/architecture/link-graph.ts`, `src/technical/findings.ts`, `src/technical/siteone-normalizer.ts`, `src/config/schema.ts`, `src/search/opportunities/rules.ts`, `sites/sizetune.yaml`, `.github/workflows/seo-audit.yml`, `tests/link-graph.test.ts`, `tests/structured-data-validator.test.ts`.

---

# Phase 2 implementation plan (search intelligence for a small site)

Read-only findings: `detectOpportunities(current, prior, configOverrides?)` is called once, in `src/workflow/runner.ts:403` with no overrides. GSC windows are hard-coded to 30 days (`runner.ts` ~340-345), and only the `page` dimension is fetched for the prior window. CrUX is wired (`runner.ts:296-316`, key from `apiKey` or `GOOGLE_CRUX_API_KEY`/`CRUX_API_KEY`) but not enabled in `sites/sizetune.yaml`.

## Changes
1. **Schema** (`src/config/schema.ts`): add
   - top-level `search: { brandTerms: string[] (default []), windowDays: int 7..180 (default 28), opportunities?: partial per-rule thresholds mirroring `OpportunityRuleConfig` }`.
   - Per-site thresholds are validated with zod and merged over `DEFAULT_OPPORTUNITY_CONFIG`.
2. **Brand exclusion** (`src/search/opportunities/rules.ts`): add optional 4th param `{ brandTerms }` (or a field on the config). Rule 5 (cannibalization) skips queries containing any brand term (case-insensitive, whitespace-normalised substring). Rule 1 (low CTR) keeps brand queries but tags them `isBrand: true` so they are reported separately rather than dropped, since a 1.8% CTR on a position-1.18 brand query is a real snippet problem.
3. **Wire config** (`runner.ts`): pass `site.search` overrides and brand terms into `detectOpportunities`; replace the hard-coded 30/31/59-day dates with `windowDays` (current = last N days ending 2 days ago, prior = the N days before it).
4. **Lower defaults for small sites**: keep the global defaults unchanged (no behaviour change for other sites) and put the small-site values in `sites/sizetune.yaml` (e.g. low-CTR minImpressions 30, striking-distance minImpressions 10, windowDays 90, brandTerms `[sizetune]`).
5. **Enable CrUX** in `sites/sizetune.yaml` (`crux.enabled: true`, no key in YAML; key via `GOOGLE_CRUX_API_KEY`). Make a missing key or `insufficient_data` a non-failing outcome: step `complete`, note printed, run not marked partial. README + CI workflow env get the key as an optional secret.
6. **Docs**: README section on `search.*` config.

## Tests (write failing first)
- Brand query excluded from cannibalization, non-brand still detected; matching is case-insensitive.
- Config overrides change which queries qualify (query below default threshold qualifies with the sizetune value).
- Schema rejects bad `windowDays` and unknown threshold keys; defaults unchanged when `search` is absent.
- Runner passes the configured window to the GSC adapter (assert on the dates) and `insufficient_data` CrUX keeps status `complete`.

## Verification
`pnpm build && pnpm test` green; `pnpm seo audit sizetune --type search` locally if a GSC token exists (not available in this container, so the runner path is covered by mocked tests only); confirm the `sizetune` cannibalization candidate disappears from `opportunities.json`.

## Risks / decisions
- A 90-day window smooths noise but delays seeing the effect of a change; keep `windowDays` per site and compare same-length windows only.
- Thresholds that low produce noisy opportunities; mark them `confidence: 'low'` below the default thresholds so reports can sort them.
- Cannot validate against real GSC data here (`.seo-data` is gitignored).

## Orchestrator improvements (2026-12-06)

- `--type technical` now runs the full inspection pipeline (was SiteOne only); workflow lifecycle no longer resolves site-wide findings on partial crawls.
- URL Inspection API indexing status (`index.*` findings, `indexing.json`), capped by `searchConsole.inspection.maxUrls` (default 200).
- Estimated click gain per opportunity and per page cluster (generic CTR curve, `search.ctrCurve` override). Treat as an ordering aid.
- Page query clusters with a title/H1 check against the static HTML (`clusters.json`).
- `seo handoff <site> [--out file]` generates the developer work list; `--sites-dir` / `--data-dir` relocate config and output.
- Known gaps: inbound internal-link counts per unindexed page, per-item effort estimates, canonical-URL normalisation inside clusters, SSRF guard on alignment fetches (local CLI), clusters with custom `searchFn` runners.
