# SiteOne technical audit POC

Date: 2026-11-22 (Asia/Kolkata)

## Evaluation setup

- Target: SizeTune staging homepage, `https://sizetune-staging.subhamojha9.workers.dev/`.
- Scope: one explicitly seeded staging page; `--single-page`; the initial direct POC capped visits at five resources with a ten-second request timeout. The orchestrator CLI run used the configured five-page route budget and its bounded 100-resource cap. Production was not crawled.
- Tool: SiteOne Crawler v2.5.1, binary version `2.5.1.20260627` from the official v2.5.1 macOS arm64 release.
- Release archive SHA-256: `6b893a15ce695a002bbe6c3d2467954fee64059216d471fae55c781936d96e2f`.
- Result: process exit 0, five visited resources, valid JSON with `crawler`, `results`, `summary.items`, and `tables`.

## Observations and mapping boundary

The observed report supports per-URL HTTP statuses (`results` and `tables.404`), individual redirect records (`tables.redirects`), per-page title/description/H1/indexing/robots fields (`tables.seo`), heading structure evidence (`tables.seo-headings`), duplicate title/description aggregates, and source-coded summary findings such as `seo-canonical-mismatch` and `ssl-protocol-unsafe`.

The orchestrator maps only these explicit source fields and known SiteOne codes. It does not infer redirect chains or loops from isolated redirect records, nor convert unknown summary codes into findings. Duplicate metadata is site-wide because SiteOne's duplicate tables identify duplicated values and counts without listing affected URLs. Aggregate summary findings remain site-wide when the source does not identify a page.

The staging sitemap index points to `https://sizetune.com/sitemap-0.xml`. To keep this evaluation within the authorized staging scope, the POC seeded the staging homepage directly and did not fetch the sitemap target.

The real CLI run visited 17 resources, returned the requested page, and wrote a complete manifest plus reviewable Markdown report. SiteOne reported a site-wide canonical mismatch and unsafe TLS protocols 1.0 and 1.1. These are observations from the staging deployment; the canonical may intentionally point to production, and the TLS findings apply to the staging endpoint. The sanitized report-shape fixture is committed at `tests/fixtures/siteone-v2.5.1.json`.

## Adapter compatibility note

The binary prints its version but exits with status 2 for `--version`. The adapter accepts a nonzero status only when an explicit `Version: ...` value is present in the output. The actual crawl returned status 0. The regression test covers the version-check behavior. The CLI sets the visited-resource cap to twenty times the configured page budget, bounded at 1,000; a run that omits any seeded page is marked partial and cannot resolve findings.

## Source references

- SiteOne v2.5.1 release: https://github.com/janreges/siteone-crawler/releases/tag/v2.5.1
- SiteOne JSON output schema documentation: https://github.com/janreges/siteone-crawler/blob/main/docs/JSON-OUTPUT.md
