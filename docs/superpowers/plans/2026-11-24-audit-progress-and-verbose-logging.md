# Audit Progress and Verbose Logging Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development (recommended) or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add real-time milestone progress indications and an optional verbose streaming log mode to `seo audit <siteId>`.

**Architecture:** Introduce an optional `WorkflowReporter` interface with `onProgress` and `onLog` callbacks into `runAuditWorkflow` and tool adapters. The CLI command connects CLI output handlers based on `-v, --verbose` to provide stage milestones and real-time live log streaming while redacting secrets.

**Tech Stack:** TypeScript, Node.js 22+, Commander.js, Vitest.

**Spec:** [docs/superpowers/specs/2026-11-24-audit-progress-and-verbose-logging-design.md](file:///Users/sourav/workspace/personal/automated-niche-website-discovery/seo-workflow-orchestrator/docs/superpowers/specs/2026-11-24-audit-progress-and-verbose-logging-design.md)

## Global Constraints
- Commit messages must follow conventional commits, must not start with a capital letter or end with a period ".", length < 95 characters.
- All live streaming output from adapters must be passed through `redactToolOutput` to prevent token/secret leaks.
- Default behavior without reporter must remain backward compatible with existing programmatic callers and unit tests.

## Review Focus
1. Child process stream chunking: partial lines and ansi escape sequences handled without breaking output formatting.
2. Sensitive data redaction: verify credentials and tokens in stderr/stdout are redacted before reaching `onLog`.
3. Skipped or disabled domains: workflow logs clean skipped indicator (e.g. if Search Console is not configured).
4. Partial or failed domains: failure progress messages display distinct failure indicator with error detail before continuing.
5. Exit codes: ensure exit code behavior in CLI remains unchanged (0 on complete, 1 on incomplete/error).

---

### Task 1: Reporter Interface & Workflow Runner Milestones

**Files:**
- Modify: `src/workflow/runner.ts`
- Test: `tests/audit-workflow.test.ts`

**Interfaces:**
- Produces:
  ```typescript
  export interface WorkflowReporter {
    onProgress?: (step: 'discover' | 'technical' | 'performance' | 'search', message: string) => void;
    onLog?: (source: 'siteone' | 'unlighthouse' | 'search' | 'discovery', chunk: string) => void;
  }
  ```
  `runAuditWorkflow(site: SiteConfig, customRunners?: CustomAuditRunners, urlListPath?: string, reporter?: WorkflowReporter): Promise<AuditWorkflowResult>`

- [ ] **Step 1: Write the failing test for workflow progress events**

In `tests/audit-workflow.test.ts`, add test verifying `runAuditWorkflow` calls `reporter.onProgress` for each phase (`discover`, `technical`, `performance`, `search`):

```typescript
it('emits stage progress events through the reporter', async () => {
  const events: string[] = [];
  const reporter: WorkflowReporter = {
    onProgress: (step, msg) => events.push(`${step}:${msg}`),
  };
  const result = await runAuditWorkflow(site, mockRunners, undefined, reporter);
  expect(events.some((e) => e.startsWith('discover:'))).toBe(true);
  expect(events.some((e) => e.startsWith('technical:'))).toBe(true);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm exec vitest run tests/audit-workflow.test.ts`
Expected: FAIL (reporter argument not handled or events not emitted).

- [ ] **Step 3: Implement `WorkflowReporter` and progress emissions in `src/workflow/runner.ts`**

Export `WorkflowReporter` and emit progress milestones at:
- Start of discovery and upon URL discovery completion.
- Start and completion of SiteOne technical crawl.
- Start and completion of Unlighthouse performance audit.
- Start and completion of Google Search Console opportunity evaluation.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm exec vitest run tests/audit-workflow.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/workflow/runner.ts tests/audit-workflow.test.ts
git commit -m "feat: add workflow reporter and stage progress milestones"
```

---

### Task 2: Subprocess Live Logging in Tool Adapters

**Files:**
- Modify: `src/technical/siteone-adapter.ts`
- Modify: `src/technical/performance-adapter.ts`
- Test: `tests/siteone-adapter.test.ts`
- Test: `tests/performance-adapter.test.ts`

**Interfaces:**
- Consumes: `redactToolOutput` from `src/technical/redaction.js`
- Produces:
  `SiteOneRunOptions.onLog?: (chunk: string) => void`
  `PerformanceRunOptions.onLog?: (chunk: string) => void`

- [ ] **Step 1: Write failing tests for adapter log streaming**

In `tests/siteone-adapter.test.ts` and `tests/performance-adapter.test.ts`, add tests verifying `options.onLog` receives output chunks during execution.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm exec vitest run tests/siteone-adapter.test.ts tests/performance-adapter.test.ts`
Expected: FAIL (`onLog` not called).

- [ ] **Step 3: Implement streaming `onLog` in adapters**

In `SiteOneAdapter` and `runPerformanceAudit`:
- Accept optional `onLog?: (chunk: string) => void`.
- In `child.stdout.on('data')` and `child.stderr.on('data')`, pass redacted chunks to `onLog?.(redacted)`.
- Pass adapter `onLog` through `runAuditWorkflow` if `reporter.onLog` is provided.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm exec vitest run tests/siteone-adapter.test.ts tests/performance-adapter.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/technical/siteone-adapter.ts src/technical/performance-adapter.ts tests/siteone-adapter.test.ts tests/performance-adapter.test.ts
git commit -m "feat: support live streaming logs with redaction in tool adapters"
```

---

### Task 3: CLI `-v, --verbose` Flag and Console Formatting

**Files:**
- Modify: `src/cli.ts`
- Test: `tests/cli.test.ts`

**Interfaces:**
- Consumes: `WorkflowReporter` from `src/workflow/runner.js`
- Produces: CLI option `-v, --verbose` on `seo audit <siteId>`

- [ ] **Step 1: Write failing test in `tests/cli.test.ts` for verbose and progress output**

Add test verifying `seo audit <siteId>` prints progress steps by default and streams tool logs when `--verbose` is provided.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm exec vitest run tests/cli.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement CLI reporter in `src/cli.ts`**

- Add `.option('-v, --verbose', 'enable verbose real-time streaming logs from tools')` to `cli.command('audit <siteId>')`.
- In default mode: print `onProgress` step milestones to `console.log`.
- In verbose mode: also print `onLog` chunks prefixed with `[source]` in real time to `process.stdout`.

- [ ] **Step 4: Run full test suite & TypeScript compilation**

Run: `pnpm exec tsc -p tsconfig.json && pnpm exec vitest run tests`
Expected: All test files pass with 0 errors.

- [ ] **Step 5: Commit**

```bash
git add src/cli.ts tests/cli.test.ts
git commit -m "feat: add verbose flag and live console progress to audit cli"
```
