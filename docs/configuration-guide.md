# Site Configuration Guide

Site configurations define how the SEO Workflow Orchestrator interacts with a target website, including page discovery, tool execution limits, storage locations, and API integrations. Configurations are written in YAML and stored in the `sites/` directory.

## Schema Overview

A complete site configuration contains five primary sections:

```yaml
version: 1

site:
  id: sizetune
  name: SizeTune Staging
  domain: https://sizetune-staging.subhamojha9.workers.dev/

discovery:
  sitemap:
    enabled: true
    urls:
      - https://sizetune-staging.subhamojha9.workers.dev/sitemap-index.xml
  maxPages: 50
  include: []
  exclude: []

storage:
  type: local
  path: .seo-data

audits:
  technical: true
  performance: true
  searchPerformance: true

integrations:
  searchConsole:
    property: sc-domain:sizetune.com
```

---

## Section Details

### 1. `site`

Defines website identity and canonical origin.

- `id` (required, string): Unique site identifier matching `^[a-z0-9-]+$`. Used for directories and CLI targeting.
- `name` (required, string): Human-readable name used in generated reports.
- `domain` (required, string): Valid absolute URL representing the root origin. Trailing slash is recommended.

### 2. `discovery`

Controls how audit URLs are populated.

- `sitemap.enabled` (boolean): Whether to fetch and parse sitemaps during discovery.
- `sitemap.urls` (array of strings): Absolute URLs to sitemap XML or sitemap index files.
- `maxPages` (integer, default: 50): Upper bound on the number of pages audited in a single run.
- `include` (array of strings / regex patterns): Optional inclusion patterns for URLs.
- `exclude` (array of strings / regex patterns): Optional exclusion patterns (e.g., admin, checkout).

### 3. `storage`

Configures local filesystem storage for audit runs and findings.

- `type` (string): Must be `local` for filesystem-backed storage.
- `path` (string): Relative or absolute path to storage root (default: `.seo-data`).

Runs will be stored under `<path>/<site.id>/runs/<runId>/`.

### 4. `audits`

Enables or disables individual audit domains during full workflow execution:

- `technical` (boolean, default: true): SiteOne technical crawl.
- `performance` (boolean, default: true): Unlighthouse lab performance audit.
- `searchPerformance` (boolean, default: true): Google Search Console intelligence.

### 5. `integrations`

Defines third-party tool configurations:

- `searchConsole.enabled` (boolean, default: false): Enables Google Search Console evaluation during workflow runs.
- `searchConsole.property` (string): Google Search Console property URI (e.g. `sc-domain:example.com` or `https://example.com/`).
- `searchConsole.inspection.enabled` (boolean, default: true): Check per-URL indexing status with the URL Inspection API (needs only the `webmasters.readonly` scope).
- `searchConsole.inspection.maxUrls` (number, default: 200): URLs inspected per run, in alphabetical order. Google allows 2,000 per day per property; a sustained 429 stops the run and is reported as quota exceeded.
- `search.ctrCurve` (10 numbers between 0 and 1, optional): Expected click-through rate for organic positions 1–10, replacing the built-in curve used for estimated click gain.

---

## Validation

Verify configuration syntax and schema compliance with:

```bash
pnpm start config validate sites/sizetune.yaml
```
