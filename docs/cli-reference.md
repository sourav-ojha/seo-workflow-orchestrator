# SEO Workflow Orchestrator CLI Reference

The `seo` CLI provides commands for site configuration, automated technical and performance audits, Search Console integration, opportunity extraction, reporting, and storage retention pruning.

## Global Options

- `-V, --version`: Output version number
- `-h, --help`: Display help for command
- `--sites-dir <path>`: Directory with site YAML files (env `SEO_SITES_DIR`, default `./sites`)
- `--data-dir <path>`: Directory for run output, overrides `storage.path` (env `SEO_DATA_DIR`). Search Console credentials are read from the same directory.

## Exit Codes

- `0`: Success (all requested tasks completed without fatal errors)
- `1`: Operational error (audit partially incomplete, tool execution failure, missing credentials)
- `2`: Usage or validation error (invalid CLI arguments, unknown site ID, malformed configuration)

---

## Commands

### `seo init`

Creates a starter site configuration file at `sites/sizetune.yaml` if not already present.

```bash
seo init
```

### `seo config validate <file>`

Validates a site configuration YAML file against the required schema.

```bash
seo config validate sites/sizetune.yaml
```

- **Arguments**:
  - `<file>`: Path to YAML configuration file
- **Exit Code**: `0` if valid, `2` if validation fails.

### `seo sites list`

Lists all configured sites found in the `sites/` directory.

```bash
seo sites list
```

### `seo sites show <id>`

Outputs the full JSON representation of a configured site.

```bash
seo sites show sizetune
```

- **Arguments**:
  - `<id>`: Site identifier matching `site.id` in `sites/*.yaml`

### `seo tools list`

Lists all supported external audit tools and integrations.

```bash
seo tools list
```

### `seo tools check`

Preflights local tool binary availability and reports versions.

```bash
seo tools check
```

- Checks `siteone-crawler` (via PATH or `SITEONE_CRAWLER_BIN`)
- Checks `unlighthouse` (via PATH or `UNLIGHTHOUSE_CI_BIN`)
- Checks Google Search Console API connectivity
- **Exit Code**: `0` if all available, `1` if any required tool is missing.

### `seo auth check <siteId>`

Verifies Search Console access without running an audit, using a service account if configured (otherwise stored OAuth). Prints the auth method and whether the configured property is accessible; on failure prints the failing stage (`auth`, `list` or `access`) and the properties the credentials can see. Exits 1 on failure.

```bash
GSC_SERVICE_ACCOUNT_JSON="$(cat key.json)" seo auth check sizetune
```

### `seo auth gsc <siteId>`

Manages Google Search Console OAuth credentials for a site.

```bash
# Start OAuth authorization flow
seo auth gsc sizetune --client-id <ID> --client-secret <SECRET>

# Check credential status
seo auth gsc sizetune --status

# Revoke and delete credentials
seo auth gsc sizetune --revoke
```

- **Options**:
  - `--client-id <id>`: Google OAuth Client ID (or `GOOGLE_CLIENT_ID` env)
  - `--client-secret <secret>`: Google OAuth Client Secret (or `GOOGLE_CLIENT_SECRET` env)
  - `--port <port>`: Local callback port (default: `8989`)
  - `--status`: Check stored credential status
  - `--revoke`: Revoke and remove local credentials

### `seo discover <file>`

Discovers pages from configured sitemaps and an optional explicit URL list.

```bash
seo discover sites/sizetune.yaml --url-list urls.txt
```

- **Options**:
  - `--url-list <path>`: Optional newline-delimited list of URLs to discover

### `seo audit <siteId>`

Runs an SEO audit workflow. If `--type` is omitted, executes the full orchestrated multi-domain workflow. `--type technical` runs the same pipeline without lab performance and Search Console (SiteOne crawl, on-page rules, redirects, link graph, schemas). `--type search` runs Search Console opportunities, per-URL indexing status (URL Inspection API), page query clusters and the title/H1 check.

```bash
# Full orchestrated audit
seo audit sizetune

# Domain-specific audits
seo audit sizetune --type technical --url-list urls.txt
seo audit sizetune --type performance --strategy mobile
seo audit sizetune --type search
```

- **Options**:
  - `--type <type>`: Audit domain (`technical`, `performance`, or `search`)
  - `--url-list <path>`: Optional newline-delimited, same-origin URL list
  - `--strategy <strategy>`: Lab performance strategy (`mobile` or `desktop`, default: `mobile`)

### `seo opportunities <siteId>`

Displays detected search opportunities from the latest completed audit run.

```bash
# Formatted table/text output
seo opportunities sizetune

# JSON output
seo opportunities sizetune --format json

# CSV output
seo opportunities sizetune --format csv
```

- **Options**:
  - `--format <format>`: Output format (`text`, `json`, or `csv`, default: `text`)

### `seo compare <siteId>`

Compares the two latest complete lab performance audit runs and outputs differences.

```bash
seo compare sizetune
```

### `seo findings <siteId>`

Outputs the latest reconciled technical findings in JSON format.

```bash
seo findings sizetune
```

### `seo report <siteId>`

Renders a human-readable or structured technical findings report.

```bash
seo report sizetune --format markdown
seo report sizetune --format json
seo report sizetune --format csv
```

- **Options**:
  - `--format <format>`: Report format (`markdown`, `json`, or `csv`, default: `markdown`)

### `seo handoff <siteId>`

Writes a developer-facing markdown work list from the newest artifacts of each kind (search, indexing, clusters, findings), in priority order: unindexed pages, technical findings, then pages whose title/H1 lack words they already rank for.

```bash
seo handoff sizetune --out handoff.md
```

### `seo prune <site>`

Prunes completed audit runs older than a retention threshold while retaining recent runs and baseline references.

```bash
# Preview runs eligible for deletion without modifying files
seo prune sizetune --preview

# Delete runs older than 30 days while keeping at least 3 recent runs
seo prune sizetune --older-than 30 --keep 3

# Prune with defaults (90 days, keep 5 runs)
seo prune sizetune
```

- **Arguments**:
  - `<site>`: Site identifier matching configured site
- **Options**:
  - `--older-than <days>`: Retention threshold in days (default: `90`). Non-negative integer.
  - `--keep <count>`: Minimum number of recent runs to keep (default: `5`). Non-negative integer.
  - `--preview` / `--dry-run`: Preview candidate run IDs and reclaimable bytes without deleting.
- **Safety guarantees**:
  - Preserves runs referenced in `<root>/<siteId>/findings.json`.
  - Atomically removes run directories within safe boundaries.
  - Reports permission errors without halting overall cleanup.
