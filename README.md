# SEO Workflow Orchestrator

Local-first CLI for repeatable SEO discovery and audits. The current release implements site configuration and URL discovery; technical, performance, and Search Console adapters are planned in the roadmap.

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
```

`seo init` writes a staging-site starter configuration. Review `sites/sizetune.yaml` before running discovery. Discovery is HTTPS-only, stays on the configured origin, does not follow redirects, and defaults to a 50 URL limit. It writes a run manifest and inventory under `.seo-data/<site-id>/runs/`.

URL list files contain one absolute HTTPS URL per line. Blank lines and lines beginning with `#` are ignored. URLs from other origins are skipped.

## Development

```sh
pnpm test
pnpm build
```

See [the PRD](PRD.md) and [the phased roadmap](docs/superpowers/plans/2026-11-21-seo-workflow-orchestrator-roadmap.md) for intended scope and sequencing.
