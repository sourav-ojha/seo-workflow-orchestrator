# SEO Workflow Orchestrator

Local-first CLI for repeatable SEO discovery and audits. Implements site configuration, URL discovery, SiteOne technical crawling, Unlighthouse lab performance audits, Google Search Console integration, deterministic opportunity detection, sequential workflow orchestration, and consolidated executive action-plan reporting.

## Requirements

- Node.js 24 or newer
- pnpm 11

## Quick start

```sh
pnpm install
pnpm setup:tools # Downloads and sets up the SiteOne Crawler binary for your OS
pnpm seo init
pnpm seo config validate sites/sizetune.yaml
pnpm seo sites list
pnpm seo sites show sizetune
pnpm seo tools list
pnpm seo tools check

# URL discovery
pnpm seo discover sites/sizetune.yaml --url-list urls.txt

# Google Search Console authentication (read-only scope)
pnpm seo auth gsc sizetune --client-id <id> --client-secret <secret>
pnpm seo auth gsc sizetune --status

# Full sequential audit workflow (discover -> technical -> performance -> search -> normalize -> snapshot -> report)
pnpm seo audit sizetune

# Individual domain audits
pnpm seo audit sizetune --type technical
pnpm seo audit sizetune --type performance --strategy mobile
pnpm seo audit sizetune --type search

# Opportunities, findings, and comparisons
pnpm seo opportunities sizetune
pnpm seo opportunities sizetune --format json
pnpm seo findings sizetune
pnpm seo compare sizetune
pnpm seo report sizetune --format markdown
```

## Features and Commands

### Full Audit Orchestration (`seo audit <site>`)

Running `seo audit <site>` executes a sequential end-to-end workflow:
1. **`discover`**: Collects candidate URLs from configured sitemaps and/or `--url-list`, applies include/exclude filters, caps by `maxPages`, and writes `inventory.json`.
2. **`technical`**: Executes SiteOne Crawler to inspect HTTP status codes, missing tags, canonicals, redirects, and robots directives, writing `technical-findings.json`.
3. **`performance`**: Executes Unlighthouse headless audits (mobile by default; run `--type performance --strategy desktop` for desktop), writing lab metric records to `performance.json`.
4. **`search`**: Queries Google Search Console for search metrics across queries and pages, evaluates 5 deterministic opportunity rules, and writes `search.json` and `opportunities.json`.
5. **`normalize` & `snapshot`**: Combines data into a unified schema and stores historical snapshot metadata in `snapshot.json`.
6. **`report`**: Generates consolidated `report.md`, `report.json`, `report.csv`, and `opportunities.csv`.

If an optional integration fails or is unconfigured, completed results persist, the run manifest is marked `partial`, the report explicitly notes the incomplete domain, and the process exits with a nonzero code.

### On-page rule pack (runs inside `seo audit <site>`)

The architecture step fetches each page once and evaluates deterministic rules (all `info`/`warning`, tracked through the normal finding lifecycle):

| Rule | Fires when |
|---|---|
| `seo.title_length` | title < 20 or > 60 chars (missing titles are reported by SiteOne) |
| `seo.description_length` | description < 70 or > 160 chars |
| `seo.canonical_not_self` | canonical differs from the served URL |
| `http.temporary_redirect` | a 302/303/307 is used; also probes the slashless variant of each trailing-slash URL |
| `http.redirect_chain` | more than one redirect hop |
| `sitemap.missing_lastmod` | sitemap entries have no `<lastmod>` |
| `security.headers_missing` | homepage lacks HSTS, `X-Content-Type-Options` or `Referrer-Policy` |
| `content.thin` | fewer than 300 words of body text (privacy/terms pages exempt) |

### Search Console & Deterministic Opportunities (`seo opportunities <site>`)

For a comprehensive walkthrough of Google Cloud setup, one-time vs per-site workflows, and troubleshooting, see the [GSC Integration Guide](docs/gsc-setup-guide.md).

Authenticates locally using the read-only scope `https://www.googleapis.com/auth/webmasters.readonly`. Credentials are stored locally with mode `0o600` at `.seo-data/<site>/credentials/gsc-oauth.json`. All tokens are redacted in logs and outputs. Access can be revoked anytime via `seo auth gsc <site> --revoke` or at [Google Account Permissions](https://myaccount.google.com/permissions).

Evaluates 5 deterministic rules:
1. **High impressions, low CTR** (`high-impressions-low-ctr`): Queries/pages with impressions >= 100 and CTR < 2.0% within positions 1–20.
2. **Striking distance keywords** (`striking-distance`): Queries ranking in average positions 4.0–20.0 with >= 50 impressions.
3. **Declining performance** (`declining-performance`): Compares current vs. prior 28-day periods to catch pages with >= 20% click drop (and >= 10 clicks lost).
4. **High impressions, low clicks pages** (`high-impressions-low-clicks`): Pages generating >= 500 impressions but <= 5 clicks.
5. **Query cannibalization candidates** (`cannibalization-candidate`): Queries where multiple URLs receive significant impression share (>= 15%), labeled strictly as candidate signals requiring SERP verification.

## Search tuning (`search:` in the site YAML)

```yaml
search:
  brandTerms: [sizetune]      # excluded from cannibalization; tagged isBrand elsewhere
  windowDays: 90              # GSC window (7-180, default 28); the prior window is the same length
  opportunities:              # per-site overrides of the default opportunity thresholds
    strikingDistance: { minImpressions: 10 }
```

Matches below the built-in defaults are reported with `confidence: low`. CrUX needs `GOOGLE_CRUX_API_KEY`; without it the step is `skipped`, and `insufficient_data` is a normal result for low-traffic origins.

## Development

```sh
pnpm test
pnpm build
```

See [the PRD](PRD.md) and [the phased roadmap](docs/superpowers/plans/2026-11-21-seo-workflow-orchestrator-roadmap.md) for intended scope and sequencing.
