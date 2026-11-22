# SEO Workflow Orchestrator

Local-first CLI for repeatable SEO discovery and audits. The current release implements site configuration, URL discovery, and SiteOne technical audits. Performance and Search Console adapters remain planned in the roadmap.

## Requirements

- Node.js 24 or newer
- pnpm 11

## Quick start

```sh
pnpm install
pnpm seo init
pnpm seo config validate sites/sizetune.yaml
pnpm seo sites list
pnpm seo sites show sizetune
pnpm seo tools list
pnpm seo tools check
pnpm seo discover sites/sizetune.yaml --url-list urls.txt
pnpm seo audit sizetune --type technical --url-list urls.txt
pnpm seo findings sizetune
pnpm seo report sizetune --format markdown
```

`seo init` writes a staging-site starter configuration. Review `sites/sizetune.yaml` before running discovery. Discovery is HTTPS-only, stays on the configured origin, does not follow redirects, and defaults to a 50 URL limit. It writes a run manifest and inventory under `.seo-data/<site-id>/runs/`.

URL list files contain one absolute HTTPS URL per line. Blank lines and lines beginning with `#` are ignored. URLs from other origins are skipped.

Technical audits require the separately installed SiteOne Crawler binary. Put `siteone-crawler` on `PATH` or set `SITEONE_CRAWLER_BIN` to its executable path; both `seo audit` and `seo tools check` honor this setting. `seo audit <site-id> --type technical` uses the configured sitemap unless `--url-list` is supplied. The audit runs SiteOne in single-page mode with a resource cap derived from the configured page limit, uses a ten-second per-request timeout and a separate 120-second process watchdog, and stores the manifest, normalized findings, raw JSON, stdout/stderr, and JSON/Markdown/CSV reports under `.seo-data/<site-id>/runs/<run-id>/`. The site-level finding index is `.seo-data/<site-id>/findings.json`.

Performance audits use the pinned Unlighthouse 0.20 runner: `seo audit <site-id> --type performance --strategy mobile|desktop --url-list urls.txt`. Unlighthouse requires its browser/runtime cache; the adapter uses a private `.cache/unlighthouse` directory and preserves raw reports per run. Each metric record is labeled `dataKind: "lab"`. Compare the two latest runs with `seo compare <site-id>`; only complete runs with matching strategy and config fingerprints are comparable.

An audit is `partial` when SiteOne omits one or more requested seed pages; it exits nonzero and does not resolve findings missing from that run. Tool errors and malformed output are recorded as `failed`, distinct from a complete audit with zero findings. Normalization only maps supported SiteOne fields and finding codes; unsupported categories are omitted rather than inferred.

## Development

```sh
pnpm test
pnpm build
```

See [the PRD](PRD.md) and [the phased roadmap](docs/superpowers/plans/2026-11-21-seo-workflow-orchestrator-roadmap.md) for intended scope and sequencing.
