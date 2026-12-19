# Google Search Console (GSC) Integration Guide

This guide walks you through setting up Google Search Console authentication for the SEO Workflow Orchestrator, clarifying what is a one-time global setup versus what is repeated when adding a new website.

---

## 0. Recommended: Service Account (no consent screen, no expiry)

OAuth refresh tokens issued by an app in **Testing** mode expire after 7 days, and moving the app to Production can pull you towards Google's verification process. A service account avoids all of that and is the right choice for CI.

1. In your Google Cloud project, enable the **Search Console API**.
2. IAM & Admin > Service Accounts > create one, then Keys > Add key > JSON. Download the file.
3. In Search Console, open the property > Settings > Users and permissions > Add user. Paste the service account's `client_email` and give it **Restricted** (read-only) access. A domain property (`sc-domain:...`) works too.
4. Provide the key, in this order of precedence:
   - `GSC_SERVICE_ACCOUNT_JSON`: the full JSON as an environment variable (GitHub: repository secret of the same name),
   - `GOOGLE_APPLICATION_CREDENTIALS`: path to the JSON file,
   - `.seo-data/<site>/credentials/gsc-service-account.json` (keep it `chmod 600`; `.seo-data` is git-ignored).
5. Run `pnpm seo audit <site> --type search`. The progress output prints `Search Console auth: service-account`.

If a service-account key is found it is used and the OAuth files and `GOOGLE_CLIENT_*` variables are ignored. `seo auth gsc` remains available as the OAuth fallback.

Note: organization policies (`iam.disableServiceAccountKeyCreation`) can block key creation in Google Workspace projects.

## 1. Architecture & Security Overview

* **Read-Only Scope:** Uses `https://www.googleapis.com/auth/webmasters.readonly`. The CLI can never modify site settings, submit sitemaps, or mutate Search Console data.
* **Local-First Storage:** OAuth tokens are stored locally on your machine at:
  ```text
  .seo-data/<site-id>/credentials/gsc-oauth.json
  ```
  Files are written with strict file permissions (`0o600` / read-write owner only) and all tokens are automatically redacted from CLI outputs and audit logs.
* **Callback Server:** The CLI launches a transient local HTTP listener on `http://127.0.0.1:8989/oauth/callback` to capture the OAuth authorization code.

---

## 2. One-Time Setup (Global - Do Once)

You only need to complete this section **once**. You will reuse the same Google Cloud Project, Client ID, and Client Secret across all present and future websites.

### Step 1: Create a Google Cloud Project
1. Open the [Google Cloud Console](https://console.cloud.google.com/).
2. Click the project dropdown in the top bar and select **New Project**.
3. Name it (e.g., `SEO Workflow Orchestrator`) and click **Create**.

### Step 2: Enable the Search Console API
1. In the top search bar, search for **Google Search Console API**.
2. Select it and click **Enable**.

### Step 3: Configure OAuth Consent Screen
1. Navigate to **APIs & Services** > **OAuth consent screen**.
2. Select **External** (standard for personal Google accounts) and click **Create**.
3. Fill in the required application fields:
   * **App name:** `SEO Workflow Orchestrator`
   * **User support email:** Your email address
   * **Developer contact information:** Your email address
4. Click **Save and Continue**.
5. On the **Scopes** tab:
   * Click **Add or Remove Scopes**.
   * Add: `https://www.googleapis.com/auth/webmasters.readonly`.
   * Click **Update**, then **Save and Continue**.
6. On the **Test users** tab:
   * Click **+ Add Users**.
   * Add the Google email account(s) that own or manage your websites in Google Search Console.
   * Click **Save and Continue**.

### Step 4: Create OAuth 2.0 Web Client Credentials
1. Navigate to **APIs & Services** > **Credentials**.
2. Click **+ Create Credentials** > **OAuth client ID**.
3. Select **Application type:** `Web application`.
4. Name: `SEO CLI Client`.
5. Under **Authorized redirect URIs**, click **+ Add URI** and enter:
   ```text
   http://127.0.0.1:8989/oauth/callback
   ```
6. Click **Create**.
7. Securely save the **Client ID** and **Client Secret**.

### Step 5: (Recommended) Store Credentials in Environment
To avoid typing `--client-id` and `--client-secret` every time, export them in your shell configuration (`~/.zshrc` or `~/.bashrc`), or create a `.env` file:
```sh
export GOOGLE_CLIENT_ID="your-client-id.apps.googleusercontent.com"
export GOOGLE_CLIENT_SECRET="your-client-secret"
```

---

## 3. Workflow for Adding a New Site

Whenever you onboard a new website to the orchestrator, follow these steps:

### Step 1: Confirm GSC Ownership
Ensure your Google account (the one added as a Test User in Step 3 of Part 2) has verified access to the site in [Google Search Console](https://search.google.com/search-console).
* Note whether the property is a **Domain Property** (e.g. `sc-domain:example.com`) or a **URL-Prefix Property** (e.g. `https://example.com/`).

> [!NOTE]
> If the new site is managed under a *different* Google account than your primary one, simply go to Google Cloud Console > **OAuth consent screen** > **Test users**, and add that secondary email address.

### Step 2: Create Site Configuration YAML
Create a configuration file in `sites/<site-id>.yaml` (e.g. `sites/mysite.yaml`):

```yaml
version: 1

site:
  id: mysite
  name: My New Site
  domain: https://example.com

# Optional: define searchConsole property if it differs from default sc-domain:<hostname>
integrations:
  searchConsole:
    enabled: true
    property: sc-domain:example.com # or https://example.com/

discovery:
  sitemap:
    enabled: true
    urls:
      - https://example.com/sitemap.xml
  exclude:
    - https://example.com/admin/**
  maxPages: 50

storage:
  type: local
  path: .seo-data
```

Validate the config:
```sh
pnpm seo config validate sites/mysite.yaml
```

### Step 3: Authenticate the New Site
Run the OAuth command for the site:
```sh
# If environment variables are set:
pnpm seo auth gsc mysite

# Or pass credentials directly:
pnpm seo auth gsc mysite --client-id "<CLIENT_ID>" --client-secret "<CLIENT_SECRET>"
```

1. Click the URL printed in the terminal.
2. Sign in with the Google account that has access to the site.
3. If prompted with *"Google hasn't verified this app"*, click **Advanced** > **Go to SEO Workflow Orchestrator (unsafe)**.
4. Approve read-only access.
5. The browser will redirect to `127.0.0.1:8989/oauth/callback` and display **Authentication successful!**.

### Step 4: Verify Connection
Check credential status and property validation:
```sh
pnpm seo auth gsc mysite --status
```
Expected output:
```text
Credentials present for 'mysite'. Status: active.
Scope: https://www.googleapis.com/auth/webmasters.readonly
```

### Step 5: Run Audits & Discover Opportunities
```sh
# Run full audit (discovery -> technical -> performance -> search -> opportunities -> report)
pnpm seo audit mysite

# View detected opportunities
pnpm seo opportunities mysite
```

---

## 4. Routine & Maintenance Tasks (What to Repeat)

| Action | When to Run | Command |
|---|---|---|
| **Full Site Audit** | Weekly, monthly, or after deployments | `pnpm seo audit <site-id>` |
| **Search Only Audit** | Quick refresh of keyword opportunities | `pnpm seo audit <site-id> --type search` |
| **View Opportunities** | Analysis & content optimization | `pnpm seo opportunities <site-id>` |
| **Compare Historical Runs** | To measure impact of SEO fixes | `pnpm seo compare <site-id>` |
| **Check Token Health** | If audit fails with auth error | `pnpm seo auth gsc <site-id> --status` |
| **Re-authenticate** | Only if token revoked or refresh token expired | `pnpm seo auth gsc <site-id>` |
| **Revoke Access** | When offboarding a site | `pnpm seo auth gsc <site-id> --revoke` |

---

## 5. Troubleshooting & FAQ

### "No Google Search Console credentials found"
Run `pnpm seo auth gsc <site-id>` to authenticate before running `seo audit` or `seo opportunities`.

### "Property could not be verified automatically"
Check that the property name in `sites/<site-id>.yaml` matches your Search Console property format:
* For domain properties: `sc-domain:example.com`
* For URL-prefix properties: `https://example.com/` (must include trailing slash if registered that way)

### "OAuth callback server timed out"
The local server waits 120 seconds for the browser callback. If your browser did not redirect within 2 minutes, re-run `pnpm seo auth gsc <site-id>` and complete the prompt promptly.

### How to completely revoke credentials
1. Delete local token:
   ```sh
   pnpm seo auth gsc <site-id> --revoke
   ```
2. Remove app access from your Google Account at [myaccount.google.com/permissions](https://myaccount.google.com/permissions).
