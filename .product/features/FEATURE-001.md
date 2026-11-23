---
type: feature-spec
id: FEATURE-001
title: Phase 5 MVP Hardening, Retention Pruning, and CI Automation
status: ready
origin: intake
risk: elevated
depends_on:
delivery: complete
source_sha: none
---

# Phase 5 MVP Hardening, Retention Pruning, and CI Automation

## 1. Context and problem statement

The SEO Workflow Orchestrator has delivered vertical slices for technical crawling (SiteOne), bulk lab performance (Unlighthouse), Google Search Console intelligence, opportunity detection, and multi-domain sequential audit workflows. However, every audit run creates an immutable directory under `.seo-data/<site>/runs/`, accumulating raw artifacts indefinitely without automated cleanup. Furthermore, external automation via GitHub Actions lacks a reference workflow with safe secret injection and private artifact retention; Lighthouse CI lacks a smoke regression configuration; and developers lack consolidated CLI reference guides and automated release qualification checks required to exit the MVP gate.

## 2. Objective and expected behavior

Provide a local data retention and pruning command (`seo prune <site> [--older-than <days>] [--keep <count>] [--preview]`) that safely reclaims storage while preserving comparison baselines and latest findings; establish a secure GitHub Actions reference workflow with private artifact preservation and failure manifest publishing; provide a warning-only Lighthouse CI smoke-budget check for fixed URLs; publish end-to-end operational documentation; and deliver an automated release qualification test suite verifying MVP readiness across platforms.

## 3. Existing implementation analysis

- `src/storage/local-run-store.ts`: Implements atomic run creation and artifact persistence under `<root>/<siteId>/runs/<runId>/`. Currently lacks run listing, age calculation, dependency checking, and deletion methods.
- `src/cli.ts`: Entry point using Commander. Registers `init`, `config`, `sites`, `tools`, `auth`, `audit`, `findings`, `compare`, `report`, and `opportunities`. Needs registration of `prune`.
- `src/workflow/runner.ts`: Orchestrates discover, technical, performance, search, and reporting steps. Writes `manifest.json` and consolidated reports.
- `src/technical/findings.ts`: Manages finding status reconciliation (`new`, `open`, `resolved`, `reopened`) using historical findings stored in `<root>/<siteId>/findings.json`.
- `sites/sizetune.yaml`: Reference configuration defining discovery, tools, and local storage path.
- `package.json`: Defines build, test, and CLI entry scripts targeting Node.js 24 LTS.

## 4. Scope and non-goals

In scope:
- `LocalRunStore.prune()` API and `seo prune <site>` CLI command supporting `--older-than <days>`, `--keep <count>`, and `--preview` / `--dry-run` options.
- Protection mechanism ensuring historical runs referenced by `findings.json` or active comparisons are not pruned.
- Reference GitHub Actions workflow (`.github/workflows/seo-audit.yml`) with tool caching, secret masking, private artifact uploads, and failure manifest publication.
- Lighthouse CI configuration (`lighthouserc.json`) with smoke URL budgets set to warning-only assertions.
- Operational documentation in `docs/` (`cli-reference.md`, `configuration-guide.md`, `troubleshooting.md`, `retention.md`).
- Release qualification test suite verifying the PRD MVP acceptance criteria, error recovery, and secret redaction.

Non-goals:
- Background pruning daemon, cron service, or automatic deletion without user/CI invocation.
- Remote object store pruning (S3, GCS, Cloudflare R2).
- Hard-blocking CI performance thresholds that fail builds on network variance.
- Web dashboard or graphical interface for run management.

## 5. Functional and technical requirements

| ID | Requirement |
|----|-------------|
| FR-1 | The CLI provides a `seo prune <site>` command that removes completed run directories older than a specified number of days while retaining a minimum number of recent runs. |
| FR-2 | The `seo prune <site>` command supports a `--preview` flag that prints candidated run IDs, creation dates, and reclaimed disk bytes without deleting any files. |
| FR-3 | Pruning automatically detects and protects runs referenced by active comparison baselines or latest finding records, preventing broken audit references. |
| FR-4 | The project includes a reference GitHub Actions workflow that executes bounded audits, injects credentials safely via repository secrets, and uploads run artifacts privately. |
| FR-5 | The project provides a Lighthouse CI smoke-budget configuration that evaluates fixed critical URLs with warning-only assertions. |
| TR-1 | Deletion operations execute atomically per run directory and handle permission errors gracefully without aborting overall cleanup. |
| TR-2 | Release qualification verification runs in a clean environment, verifying all CLI commands, exit codes, and absence of leaked credentials in logs and outputs. |

## 6. Acceptance criteria

| ID | Requirement | Criterion |
|----|-------------|-----------|
| AC-1 | FR-1 | **Given** a site with 10 completed runs spanning 60 days **When** `seo prune sizetune --older-than 30 --keep 3` is executed **Then** all runs older than 30 days except the 3 most recent runs are deleted from disk |
| AC-2 | FR-2 | **Given** a site with completed historical runs **When** `seo prune sizetune --preview` is executed **Then** candidate run IDs, timestamps, and total reclaimable bytes are displayed with 0 files modified or deleted |
| AC-3 | FR-3 | **Given** a historical run older than the retention threshold that is referenced in `findings.json` **When** `seo prune sizetune` executes **Then** the referenced run directory is preserved with an informational log message |
| AC-4 | FR-4 | **Given** the GitHub Actions sample workflow `.github/workflows/seo-audit.yml` **When** triggered on push or workflow_dispatch **Then** it completes on Node.js 24, uploads `.seo-data` as an artifact, and publishes `manifest.json` on audit failure |
| AC-5 | FR-5 | **Given** the `lighthouserc.json` configuration file **When** executed against configured smoke URLs **Then** performance assertion failures emit warnings and exit with code 0 |
| AC-6 | TR-1 | **Given** a locked or unreadable run directory among multiple candidate runs **When** pruning executes **Then** an error is logged for the locked run while all other eligible runs are pruned successfully |
| AC-7 | TR-2 | **Given** the release qualification test suite **When** executed with `pnpm test tests/release-qualification.test.ts` **Then** all checks pass and no raw secrets or tokens appear in any captured test log or report |

## 7. Edge cases

- EC-1: site storage directory has no runs -> prune exits with message indicating no runs found and exit code 0
- EC-2: all runs are newer than --older-than threshold -> prune reports 0 runs deleted and preserves all runs
- EC-3: total runs count is less than or equal to --keep parameter -> prune skips all runs and deletes nothing
- EC-4: corrupted run directory missing manifest.json -> prune deletes the orphan directory if its timestamp is older than threshold

## 8. Error and failure scenarios

- ER-1: invalid or unconfigured site ID provided -> CLI prints unknown site error and exits with code 2
- ER-2: negative or non-integer value passed to --older-than or --keep -> CLI prints validation error and exits with code 2
- ER-3: filesystem permissions prevent directory deletion -> CLI logs warning naming the failed path and continues processing remaining candidates

## 9. Technical considerations

- Extends `LocalRunStore` in `src/storage/local-run-store.ts` with `listRuns(siteId)`, `inspectRun(siteId, runId)`, and `pruneRuns(siteId, options)`.
- Calculates run age based on directory timestamp prefix or `manifest.json` `startedAt` ISO string.
- Preserves referenced runs by scanning `<storage>/<siteId>/findings.json` for referenced run IDs.
- GitHub Actions workflow utilizes `@actions/upload-artifact@v4` with `if: always()` condition to ensure debug manifests are preserved on audit failure.

## 10. Security and performance

- File deletion validates directory targets strictly to ensure paths stay within the configured `<root>/<siteId>/runs/` boundary and cannot escape via symlinks or path traversal.
- Pruning runs concurrently or sequentially with minimal memory footprint, streaming directory entries rather than loading large artifact contents into memory.
- GitHub Actions workflow runs without live third-party network egress outside configured audit targets and official APIs, masking all credential secrets.

## 11. Testing and verification

- Run `pnpm test tests/run-store.test.ts` (AC-1, AC-2, AC-3, AC-6)
- Run `pnpm test tests/cli.test.ts` (AC-1, AC-2)
- Run `pnpm test tests/release-qualification.test.ts` (AC-4, AC-5, AC-7)

## 12. Assumptions and unresolved decisions

- Assumed: Default retention period is 90 days with a minimum keep count of 5 runs based on the roadmap operational recommendation.
- Assumed: Pruning is executed explicitly by user or CI command rather than running automatically on every audit.
- Assumed: Lighthouse CI smoke assertions use warning-only level (`warn`) during MVP to prevent brittle false alarms from network latency.
- Assumed: GitHub Actions workflow is provided as a copyable template under `.github/workflows/seo-audit.yml`.

## 13. Approval history

| Date | Action | By | Note | Content hash |
|------|--------|----|------|--------------|
| 2026-11-23 | approve | sourav-ojha | I approve FEATURE-001 | sha256:2bb134905c0d49788de4a927080c509e464734577d53e576a1389895d6d87258 |

## 14. Delivery log

| Date | Commit | Delivered criteria | Verification | Note |
|------|--------|-------------------|--------------|------|
| 2026-11-23 | 3343359adfa42e382c3cb8378e70ac96e5c52019 | AC-1, AC-2, AC-3, AC-4, AC-5, AC-6, AC-7 | pnpm test, pnpm run build | All acceptance criteria verified |
