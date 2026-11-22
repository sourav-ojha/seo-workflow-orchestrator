# Unlighthouse evaluation for Phase 3

## Decision

Pin `unlighthouse@0.20.0` for the MVP adapter. The package's v1 beta dist-tag currently resolves to `1.0.0-beta.1`, whose scan command starts a background scan and returns a scan ID; a follow-up CLI process reaped that scan as stale. That lifecycle does not fit this local one-shot adapter. The 0.20.0 CLI supports bounded explicit relative URL input, a route cap through the provided route list, mobile/desktop strategy flags, sample count, JSON reporting, output directory selection, and exits the scan after completion (its local report server remains alive, so the adapter terminates it after the pinned runner's scan-complete message).

## Evidence

- `npm view unlighthouse@0.20.0 engines --json`: Node `>=22.18.0`.
- `npm view unlighthouse dist-tags --json`: `latest` 0.20.0 and `beta` 1.0.0-beta.1.
- `unlighthouse@0.20.0` installs a separate `unlighthouse-ci` entry point. It accepts `--config-file`, `--urls`, `--samples`, `--output-path`, `--mobile`, `--desktop`, `--disable-sitemap`, and `--reporter json`, writes `ci-result.json`, and exits cleanly after the scan.
- A one-route anonymous SizeTune production run completed with mobile strategy, wrote `reports/lighthouse.json` and HTML/raw artifacts, and recorded Lighthouse 13.6.0 with a 0.99 performance score. The run used one sample to validate the output contract; production full-site sampling remains an operator action.
- The v1 beta `scan start` experiment returned a scan ID, but `scan status` in a new process reported a stale scan and no results.

## Limits

This adapter labels the median selected by Unlighthouse and records the configured sample count. Current v0.20 raw output exposes the selected Lighthouse report rather than every sample report. Run-to-run variation remains possible and is described in report output. `unlighthouse-ci` handles shutdown and artifact generation without stdout scraping or forced termination.
