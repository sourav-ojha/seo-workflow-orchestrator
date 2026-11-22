# Google Search Console API evaluation for Phase 4

## Decision

Integrate the official Google Search Console API (Webmasters v3 REST API) directly using Node.js native `fetch` and loopback OAuth 2.0 without introducing the heavy, multi-megabyte `googleapis` SDK. Use strictly the read-only scope `https://www.googleapis.com/auth/webmasters.readonly`.

## Capabilities

- Official Search Analytics query endpoint (`/sites/{siteUrl}/searchAnalytics/query`) provides aggregate clicks, impressions, CTR, and average position.
- Supports dimension slicing: `query`, `page`, `date`, `device`, `country`, and multi-dimension pairs (`['query', 'page']`).
- Supports pagination up to 25,000 rows per request.
- Exposes `dataState`: `final` (canonical, deduplicated, 2-3 day latency) and `all` (includes fresh, unfinalized data).
- Sites listing endpoint (`/sites`) enables property validation and verification of user permissions (`siteOwner`, `siteFullUser`, `siteRestrictedUser`).

## Limitations and Nuances

1. **Top-row Aggregation & Anonymization:** Search Analytics data is not a complete database of every search query. Google aggregates and samples results; queries and pages below privacy thresholds or with single-digit impressions are omitted from query-level breakdowns.
2. **Measured Zero vs. Unobserved:** When an audited page or query is not returned in top rows, it indicates unobserved activity below Google's privacy/reporting threshold, rather than definitively zero impressions. Normalization explicitly distinguishes measured zeros (`measured: true`, `clicks: 0`) from unobserved data (`measured: false`, `clicks: null`).
3. **Timezone:** All Search Console data is aggregated by Pacific Time (`America/Los_Angeles`). Date-range queries must strictly conform to `YYYY-MM-DD` Pacific Time boundaries.
4. **Latency:** Finalized Search Console data has a 48–72 hour reporting latency. Audits default to the most recent finalized window.
5. **Rate Limits:** Google imposes per-user and per-property quotas (e.g., 1,200 QPM). The adapter implements bounded concurrency (max 2 concurrent requests) and exponential backoff retry on HTTP 429 and `rateLimitExceeded` errors.

## Authentication & Security

- **Scope:** Restricted solely to `https://www.googleapis.com/auth/webmasters.readonly`. No write, inspection, or administrative scopes are requested.
- **CSRF State Validation:** The local OAuth loopback server generates a cryptographically secure 24-byte hex state token and rejects mismatched callbacks with HTTP 400.
- **Secure Storage:** Tokens are stored in `.seo-data/<siteId>/credentials/gsc-oauth.json` with restricted file permissions (`0o600`).
- **Redaction:** Access tokens, refresh tokens, and client secrets are stripped/redacted from all error messages, console logs, and run artifacts.
- **Revocation:** Users can revoke access at any time via [Google Account Permissions](https://myaccount.google.com/permissions) or locally via `seo auth gsc <siteId> --revoke`.
