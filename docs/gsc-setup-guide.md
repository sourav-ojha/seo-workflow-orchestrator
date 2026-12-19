# Google Search Console (GSC) Integration Guide

This guide walks you through setting up Google Search Console authentication for the SEO Workflow Orchestrator, clarifying what is a one-time global setup versus what is repeated when adding a new website.

---

## 0. Recommended: Service Account (no consent screen, no expiry)

OAuth refresh tokens from an app in **Testing** mode expire after 7 days, and publishing the app invites Google's verification process. A service account has neither problem and suits CI. The steps below are the sequence that worked for `sizetune.com` (a Domain property, `sc-domain:sizetune.com`).

### 0.1 Create the key
1. In your Google Cloud project, enable the **Search Console API** (APIs & Services > Library).
2. IAM & Admin > Service Accounts > create one, then Keys > Add key > JSON. Keep the file out of the repo.
3. Provide the key, in this order of precedence:
   - `GSC_SERVICE_ACCOUNT_JSON`: the full JSON as an environment variable (GitHub: repository secret of the same name),
   - `GOOGLE_APPLICATION_CREDENTIALS`: path to the JSON file,
   - `.seo-data/<site>/credentials/gsc-service-account.json` (`chmod 600`; `.seo-data/` is git-ignored).

If a key is found it is used and the OAuth files and `GOOGLE_CLIENT_*` variables are ignored.

### 0.2 Grant the account access to the property
The normal route is Search Console > Settings > Users and permissions > Add user, pasting the service account's `client_email`. **For a brand-new service account this form can fail with "email not found" / `UpdateUserPermissionError`** even though the account exists. (Check existence with `curl https://www.googleapis.com/robot/v1/metadata/x509/<client_email>`: 200 means it exists.)

What worked for `sizetune.com`, in order:
1. The Add user form failed repeatedly ("email not found").
2. The key was used once (the audit got a 403), and the account was made an owner via the Site Verification API (below). Search Console's Ownership history then showed "Ownership was delegated".
3. **After that, the Add user form accepted the same email.** It is not known whether the delegation or simply elapsed time made the difference; the sequence is recorded as it happened.

Note that the delegated ownership alone did **not** make `sites.list` return the property: `seo auth check` kept reporting `[access]` with no visible properties. Adding the account in the Users list is what the API honours. So: do the Site Verification step to make Search Console recognise the account, then add it through the Users form.

Site Verification step:

1. Enable the **Site Verification API** in the Cloud project.
2. Get a user access token (as the verified owner) with scope `https://www.googleapis.com/auth/siteverification`. Easiest: [OAuth Playground](https://developers.google.com/oauthplayground), enter the scope, authorize, exchange the code, copy the access token. (`gcloud auth application-default login --client-id-file=...` also works, but only with a **Desktop app** OAuth client; a Web client is rejected.)
3. List your resources and note the `id` and current `owners`:
   ```bash
   TOKEN='<access token>'
   curl -s -H "Authorization: Bearer $TOKEN" https://www.googleapis.com/siteVerification/v1/webResource
   ```
4. Update the resource with **all existing owners plus the service account**. The list is replaced, not appended. Use the `id` exactly as returned (already URL-encoded):
   ```bash
   curl -s -X PUT -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
     "https://www.googleapis.com/siteVerification/v1/webResource/dns%3A%2F%2Fexample.com" \
     -d '{"site":{"type":"INET_DOMAIN","identifier":"example.com"},"owners":["you@gmail.com","sa-name@project.iam.gserviceaccount.com"]}'
   ```
   The response should list both owners. Never paste placeholders literally (`<ID>`, `<YOUR_EMAIL>`): that returns an HTML 400 page.
5. Delegated owner is broader than the audit needs. After adding the account through the Users form (see above), you may remove the delegation or keep it; Restricted via the Users form is sufficient for the audit.

### 0.3 Verify
```bash
seo auth check sizetune
```
This uses one `sites.list` call and reports which stage fails:
- `[auth]`: no key found, or Google rejected it (bad or revoked key).
- `[list]`: the API call failed, for example the Search Console API is not enabled in the key's project.
- `[access]`: the key works but the property is not visible yet. It prints the properties the account *can* see. Right after step 0.2 this can persist for a while (Search Console picks up Site Verification changes with a delay); re-run later.

Then run the audit: `pnpm seo audit sizetune --type search` prints `Search Console auth: service-account`. CI runs `seo auth check` before the audit, so a bad credential fails in seconds.

### Troubleshooting
| Symptom | Meaning |
| --- | --- |
| "email not found" in the Add user form | Search Console UI cannot resolve the service account; use 0.2 |
| API `403 User does not have sufficient permission for site` | Key is valid, account not on the property. A Site Verification delegation alone was not enough; add it in Users and permissions too |
| `credentials ... revoked or expired` | You are on the OAuth path (no service-account key found) |
| gcloud: `Only client IDs of type 'installed' are allowed` | Use a Desktop app OAuth client, or the OAuth Playground |

Security: never paste browser cURL commands or key files into chats or tickets (they contain live session cookies / private keys). Rotate the key if it was exposed. Organization policies (`iam.disableServiceAccountKeyCreation`) can block key creation in Workspace projects.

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
