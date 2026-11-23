# Audit Progress and Verbose Logging Design

## Intent and Why
When users run full SEO audits (`pnpm seo audit sizetune`), the audit can take minutes (crawling pages with SiteOne, running Unlighthouse audits, and evaluating Search Console data). Currently, the CLI remains completely silent with zero output until the entire audit finishes, leading users to believe the process is stuck or frozen.

This design introduces real-time milestone progress logging by default and a `--verbose` (`-v`) flag to stream detailed subprocess outputs live to the terminal.

## Goals
1. Provide immediate, visible progress indications during `seo audit <siteId>` execution.
2. Distinctly mark the start and completion of each audit phase (`[1/4] Discovering`, `[2/4] SiteOne`, `[3/4] Unlighthouse`, `[4/4] Search Console`).
3. Add a `-v, --verbose` flag to stream live child process stdout/stderr with source prefixes (`[siteone]`, `[unlighthouse]`).
4. Ensure all streaming logs maintain security redactions (tokens, secrets, credentials never leaked to console).
5. Preserve zero-noise defaults for automated/test environments when no reporter is attached.

## Non-Goals
- Changing artifact formats on disk.
- Adding complex TUI/interactive terminal redraw frameworks (e.g. ink or curses). Standard streaming `stdout` lines are preferred for portability in both interactive terminals and CI.

## Approaches Considered
1. **Decoupled Progress & Log Reporter (Chosen):** Pass a lightweight reporter interface (`onProgress`, `onLog`) through `runAuditWorkflow` down to adapters. CLI hooks into this to render milestones and verbose streams. Clean, easily tested, doesn't pollute existing unit tests.
2. **Direct `console.log` in runner/adapters:** Simple, but tightly couples domain logic to console output and causes unwanted log spam during test runs.

## Detailed Design

### Reporter Interface
```typescript
export interface WorkflowReporter {
  onProgress?: (step: 'discover' | 'technical' | 'performance' | 'search', message: string) => void;
  onLog?: (source: 'siteone' | 'unlighthouse' | 'search' | 'discovery', chunk: string) => void;
}
```

### Milestone Progress Format (Default Mode)
```text
[1/4] Discovering in-scope URLs for sizetune...
✔ Discovered 5 URLs (run: 2026-11-24T...)
[2/4] Running SiteOne technical crawl...
✔ SiteOne crawl completed (12 findings)
[3/4] Running Unlighthouse performance audit (mobile)...
✔ Unlighthouse audit completed (5 routes)
[4/4] Evaluating Search Console opportunities...
✔ Search opportunities evaluated (3 opportunities)
Audit complete. Run: 2026-11-24T... Path: ...
```

### Verbose Mode (`--verbose` / `-v`)
In addition to stage milestones, chunks emitted by `siteone-crawler` and `unlighthouse-ci` stdout/stderr are redacted and forwarded via `reporter.onLog` to stdout with source tags:
```text
[siteone] Visiting https://sizetune.com/ ...
[unlighthouse] Generating mobile Lighthouse report for / ...
```
