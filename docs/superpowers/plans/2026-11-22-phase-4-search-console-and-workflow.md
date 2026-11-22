# Phase 4 Implementation Plan: Google Search Console, Deterministic Opportunities, and MVP Workflow Orchestration

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development (recommended) or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement Google Search Console integration with local OAuth, versioned search normalization, deterministic SEO opportunity rules, sequential workflow orchestration (`seo audit <site>`), and consolidated executive/action-plan reporting.

**Architecture:** A modular, layered TypeScript architecture using native Node.js APIs (`node:http`, `node:crypto`, `fetch`). OAuth uses a loopback callback server with cryptographically secure CSRF state validation and file permissions `0o600`. The GSC adapter performs bounded request planning, pagination, retry/backoff, and preserves immutable raw JSON responses. Normalized search metrics distinguish measured zeros from absent data. Five deterministic opportunity rules evaluate thresholds against search metrics. The workflow runner sequentially chains URL discovery, technical audit (SiteOne), performance audit (Unlighthouse), and search audit (GSC), generating consolidated executive reports while preserving completed results and marking partial runs on integration failures.

**Tech Stack:** TypeScript, Node.js (>=24/26 built-ins: `node:http`, `node:crypto`, `node:fs/promises`, `fetch`), Zod, Commander, Vitest.

**Spec:** `PRD.md` (FR-05, FR-07, FR-08, FR-09, FR-10, FR-11, FR-12) and `docs/superpowers/plans/2026-11-21-seo-workflow-orchestrator-roadmap.md` (Phase 4).

## Global Constraints

- Conventional commit format; commit messages must NOT start with a capital letter and must NOT end with a period `.`
- Commit message length must be under 95 characters.
- Commit message must only summarize the staged changes.
- Read-only OAuth scope only: `https://www.googleapis.com/auth/webmasters.readonly`.
- Never commit secrets; redact tokens and client secrets in all logs, manifests, and error strings.
- Distinguish measured zero (`clicks: 0`, `measured: true`) from absent/omitted data.
- Cannibalization signals must be labeled as `candidate` and require SERP verification.
- Sequential workflow execution: discover → technical → performance → search → normalize → snapshot → report.
- Failed or unconfigured integrations must preserve completed results, mark manifest `partial`, and exit nonzero.

## Review Focus

1. CSRF attack on OAuth callback: mismatched state parameter must immediately reject the request with 400 and clear error.
2. Token exposure in logs or manifests: all tokens and secrets must pass through redaction before emission.
3. Pagination overflow and rate limits: API returning >25,000 rows must page correctly, and 429/503 responses must back off exponentially.
4. False zero conflation: distinguish queries/pages with zero clicks from queries that were omitted from Search Console top rows.
5. Incomplete domain reporting: if an audit step fails, the report and manifest must clearly identify the incomplete domain while retaining all earlier successful audit outputs.

---

### Task 1: Local OAuth Credential Flow (Slice 1)

**Files:**
- Create: `src/search/credentials/types.ts`
- Create: `src/search/credentials/redact.ts`
- Create: `src/search/credentials/file-store.ts`
- Create: `src/search/credentials/oauth-flow.ts`
- Create: `src/search/credentials/property-validator.ts`
- Create: `src/search/credentials/token-manager.ts`
- Modify: `src/config/schema.ts`
- Modify: `src/cli.ts`
- Test: `tests/search-oauth.test.ts`

- [ ] Write failing tests in `tests/search-oauth.test.ts` testing state validation, token redaction, file permissions, property format validation, and token refresh.
- [ ] Implement `src/search/credentials/redact.ts` with `redactTokens`.
- [ ] Implement `src/search/credentials/file-store.ts` saving to `.seo-data/<siteId>/credentials/gsc-oauth.json` with mode `0o600`.
- [ ] Implement `src/search/credentials/oauth-flow.ts` with loopback server, state check, and revocation URL (`https://myaccount.google.com/permissions`).
- [ ] Implement `src/search/credentials/property-validator.ts` and `token-manager.ts`.
- [ ] Add `seo auth gsc` CLI command.
- [ ] Run tests and verify all pass.
- [ ] Commit with message: `feat: add Search Console OAuth credential flow and local store`
- [ ] Push to branch `feat/phase4-slice1-oauth-credentials` and open PR to `main`.

---

### Task 2: Search Console Adapter (Slice 2)

**Files:**
- Create: `src/search/adapter/types.ts`
- Create: `src/search/adapter/gsc-adapter.ts`
- Test: `tests/search-adapter.test.ts`

- [ ] Write failing tests in `tests/search-adapter.test.ts` for pagination, backoff on 429/503, empty responses, top-row limits, timezone boundaries, and raw preservation.
- [ ] Implement `SearchConsoleAdapter` with bounded request planning, concurrency limit, retry/backoff, pagination, and raw response writing.
- [ ] Run tests and verify all pass.
- [ ] Commit with message: `feat: add Search Console API adapter with pagination and backoff`
- [ ] Push to branch `feat/phase4-slice2-gsc-adapter` and open PR to `feat/phase4-slice1-oauth-credentials`.

---

### Task 3: Versioned Search Metric Records (Slice 3)

**Files:**
- Create: `src/search/normalizer/types.ts`
- Create: `src/search/normalizer/normalizer.ts`
- Test: `tests/search-normalizer.test.ts`

- [ ] Write failing tests in `tests/search-normalizer.test.ts` verifying `SearchMetricRecord`, distinction between measured zero and absent data, and schema version 1.
- [ ] Implement `normalizeSearchData` in `src/search/normalizer/normalizer.ts`.
- [ ] Run tests and verify all pass.
- [ ] Commit with message: `feat: add versioned Search Console metric record normalizer`
- [ ] Push to branch `feat/phase4-slice3-search-normalizer` and open PR to `feat/phase4-slice2-gsc-adapter`.

---

### Task 4: Deterministic Opportunity Rules (Slice 4)

**Files:**
- Create: `src/search/opportunities/types.ts`
- Create: `src/search/opportunities/rules.ts`
- Test: `tests/opportunities.test.ts`

- [ ] Write failing tests in `tests/opportunities.test.ts` covering exact threshold boundaries for all 5 rules, prior-period comparison, overlap-only cannibalization candidate labeling, and explanation stability.
- [ ] Implement the 5 deterministic rules in `src/search/opportunities/rules.ts`.
- [ ] Run tests and verify all pass.
- [ ] Commit with message: `feat: implement deterministic SEO opportunity detection rules`
- [ ] Push to branch `feat/phase4-slice4-opportunity-rules` and open PR to `feat/phase4-slice3-search-normalizer`.

---

### Task 5: Sequential `seo audit <site>` Orchestration (Slice 5)

**Files:**
- Create: `src/workflow/runner.ts`
- Modify: `src/cli.ts`
- Test: `tests/audit-workflow.test.ts`

- [ ] Write failing tests in `tests/audit-workflow.test.ts` covering discover → technical → performance → search → normalize → snapshot → report, step dependency tracking, partial failure persistence, and nonzero exit codes.
- [ ] Implement `WorkflowRunner` in `src/workflow/runner.ts` coordinating discovery, SiteOne, Unlighthouse, and Search Console.
- [ ] Wire `seo audit <site>` in `src/cli.ts`.
- [ ] Run tests and verify all pass.
- [ ] Commit with message: `feat: orchestrate sequential end-to-end SEO audit workflow`
- [ ] Push to branch `feat/phase4-slice5-audit-orchestration` and open PR to `feat/phase4-slice4-opportunity-rules`.

---

### Task 6: Consolidated Reports and `seo opportunities <site>` (Slice 6)

**Files:**
- Create: `src/reporting/consolidated-reports.ts`
- Create: `docs/tool-evaluation/search-console.md`
- Modify: `src/cli.ts`
- Modify: `README.md`
- Test: `tests/reports.test.ts`
- Test: `tests/opportunities-cli.test.ts`

- [ ] Write failing tests for consolidated reports (Markdown, JSON, CSV) and `seo opportunities` CLI command.
- [ ] Implement consolidated report generator in `src/reporting/consolidated-reports.ts`.
- [ ] Wire `seo opportunities <site>` in `src/cli.ts`.
- [ ] Create `docs/tool-evaluation/search-console.md` and update `README.md`.
- [ ] Run full test suite and build.
- [ ] Commit with message: `feat: add consolidated action-plan reports and opportunities CLI`
- [ ] Push to branch `feat/phase4-slice6-opportunities-and-reports` and open PR to `feat/phase4-slice5-audit-orchestration`.
- [ ] Verify PR links, head/base branches, and test coverage mapping for Phase 4 exit criteria.
