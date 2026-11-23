# Troubleshooting Guide

This guide covers common errors, preflight checks, environment configurations, and resolution procedures for the SEO Workflow Orchestrator.

## 1. Tool Availability and Preflight Checks

Run the tool check command to diagnose local environment prerequisites:

```bash
pnpm start tools check
```

### SiteOne Crawler Issues

- **Error: `siteone-crawler not found in PATH`**
  - **Resolution**: Download the official SiteOne binary for your platform from GitHub releases. Place it in `/usr/local/bin` or set `SITEONE_CRAWLER_BIN=/path/to/siteone-crawler`.
- **Warning: `SiteOne version exited with code 2`**
  - **Resolution**: Some versions of SiteOne emit version strings to standard output while exiting with code 2. The orchestrator accepts this output when a valid version string is parsed.

### Unlighthouse / Puppeteer Issues

- **Error: `Failed to launch Chrome` or `Missing Chromium dependencies`**
  - **Resolution**: In Linux or CI environments, ensure Chrome dependencies are installed:
    ```bash
    sudo apt-get install -y libnss3 libnspr4 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 libxkbcommon0 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libgbm1 libasound2
    ```
  - Ensure `CHROME_PATH` is set if using an external Chromium binary.

---

## 2. Google Search Console Authentication

### Missing Credentials Error
- **Error: `Missing Google OAuth client credentials`**
  - **Resolution**: Pass `--client-id` and `--client-secret` to `seo auth gsc <siteId>` or define `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in your environment.

### Token Expiration or Refresh Failure
- **Error: `Token expired or refresh failed`**
  - **Resolution**: Check token status via:
    ```bash
    pnpm start auth gsc sizetune --status
    ```
    If expired or revoked, re-authenticate using `pnpm start auth gsc sizetune`.

### Property Access Verification Warning
- **Warning: `Property 'sc-domain:example.com' could not be verified automatically`**
  - **Resolution**: Verify that the Google account authorized via OAuth has Owner or Full user permissions for the domain property in Google Search Console.

---

## 3. Storage Retention and Pruning Failures

### Permission Denied on Pruning
- **Error: `Warning: failed to delete '/path/.seo-data/site/runs/run-xyz': EACCES`**
  - **Resolution**: Run directories may be owned by another user or locked by a background process. Check directory permissions:
    ```bash
    chmod -R u+w .seo-data/
    ```
  - The orchestrator will log a warning for un-deletable directories and continue pruning all remaining eligible candidate runs.

### Preserved Runs Not Deleting
- **Message: `Preserving run 'run-xyz' (referenced in findings.json).`**
  - **Explanation**: The orchestrator deliberately prevents deleting runs that contain raw evidence for active or resolved findings. If you wish to purge these runs, clear historical findings first.

---

## 4. CI Workflow Failures

- **Audit Step Fails on Network Timeout**:
  - The CI workflow uploads `.seo-data/` artifacts on `always()`, allowing inspection of partial runs and manifests even if tools time out.
  - Check the failure summary generated in GitHub Actions step summary.
