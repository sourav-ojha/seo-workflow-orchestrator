# SizeTune SEO & Technical Improvements Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `subagent-driven-development` (recommended) or `executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remediate critical TLS security vulnerabilities, resolve branded search query cannibalization and low CTR, optimize striking-distance queries, and eliminate minor layout shifts across SizeTune.

**Architecture:** Improvements span three operational layers: Edge/CDN configuration (TLS hardening), on-page meta and canonical architecture (SERP snippet and cannibalization resolution), and UI stability (CLS prevention on high-shift routes).

**Tech Stack:** Cloudflare/Edge reverse proxy, HTML/Web Components/Static site generator (SizeTune frontend), Google Search Console, SEO Workflow Orchestrator (`pnpm seo`).

**Audit Reference:** [Run 2026-11-28T07-53-15-391Z-7002e67d Report](file:///Users/sourav/workspace/personal/automated-niche-website-discovery/seo-workflow-orchestrator/.seo-data/sizetune/runs/2026-11-28T07-53-15-391Z-7002e67d/report.md)

---

## Global Constraints

- Never drop Lighthouse mobile performance below 95/100 (baseline is 98.9).
- Maintain all existing URLs and routing; do not introduce breaking redirect chains.
- Every modified route must retain valid, self-referencing `<link rel="canonical">` tags.
- Verify each fix with `pnpm seo audit sizetune` before marking tasks complete.

---

## Review Focus (Edge Cases & Failure Modes)

1. **Edge/CDN TLS Regression:** Ensuring older TLS 1.0/1.1 clients receive standard connection termination without impacting modern browser HTTP/2 or HTTP/3 handshakes.
2. **Title & Snippet Truncation:** Google truncates desktop titles over ~60 characters (or ~580px) and mobile titles over ~680px. Titles must remain within 50–60 characters.
3. **Internal Linking Dilution:** Modifying `/about/` and `/tools/` must not strip secondary navigational anchors, only clarify primary brand hierarchy.
4. **Layout Shift Jitter:** Layout shift on `/date-calculators/` and `/privacy/` must be fixed using CSS `aspect-ratio` or reserved bounding boxes, without delaying LCP.

---

## Task List

### Task 1: Security & Edge TLS Protocol Hardening

**Problem:** SiteOne Crawler flagged 2 critical security issues: TLSv1.0 and TLSv1.1 protocols are currently active on `https://sizetune.com`.

**Files / Targets:**
- Cloudflare Dashboard or Server SSL Configuration (`nginx.conf` / CloudFront / Caddyfile)
- SizeTune edge headers / SSL profile

**Steps:**
- [ ] 1. Identify the hosting edge provider for `sizetune.com` (Cloudflare / reverse proxy).
- [ ] 2. Update the minimum TLS version setting to **TLS 1.2** (or TLS 1.3).
  - *Cloudflare:* SSL/TLS > Edge Certificates > **Minimum TLS Version: TLS 1.2**.
  - *Nginx (if direct):* `ssl_protocols TLSv1.2 TLSv1.3;`.
- [ ] 3. Verify TLS configuration using curl / openssl:
  ```sh
  openssl s_client -connect sizetune.com:443 -tls1
  # Expected: handshake failure / protocol disabled
  openssl s_client -connect sizetune.com:443 -tls1_2
  # Expected: handshake succeeds
  ```
- [ ] 4. Re-run technical crawl to verify both critical findings close:
  ```sh
  pnpm seo audit sizetune --type technical
  ```
- [ ] 5. Confirm 0 technical issues remain in the generated report.

---

### Task 2: Resolve Branded Search Cannibalization & Boost CTR for `sizetune`

**Problem:** 
- GSC reports 275 impressions for brand query `sizetune` at position **1.18**, but only 5 clicks (**1.82% CTR**).
- Three separate pages (`/`, `/about/`, `/tools/`) split impressions for `sizetune` (cannibalization candidate with 848 aggregate query impressions).

**Files / Targets:**
- Homepage: `index.html` (or `src/pages/index.astro` / `pages/index.tsx`)
- About page: `/about/`
- Tools directory: `/tools/`

**Steps:**
- [ ] 1. **Revamp Homepage Metadata:**
  - Update homepage `<title>` to lead with the brand name followed by high-converting value proposition:
    ```html
    <title>SizeTune — Free Online Image & Photo Resizer (No Upload Limits)</title>
    ```
  - Update homepage `<meta name="description">` to explicitly address privacy, speed, and core features:
    ```html
    <meta name="description" content="Resize, crop, and compress images directly in your browser with SizeTune. Fast, secure, and client-side processing for passports, online forms, and social media.">
    ```
- [ ] 2. **Differentiate `/about/` Metadata & Intent:**
  - Change title to:
    ```html
    <title>About SizeTune — Free Client-Side Image Processing Tools</title>
    ```
  - Add breadcrumbs or hero link pointing back to the root:
    ```html
    <a href="https://sizetune.com/" rel="home">← Back to SizeTune Tools</a>
    ```
- [ ] 3. **Differentiate `/tools/` Metadata & Intent:**
  - Change title to:
    ```html
    <title>All Image & Photo Tools Directory | SizeTune</title>
    ```
  - Add explicit canonical self-reference `<link rel="canonical" href="https://sizetune.com/tools/">`.
- [ ] 4. **Add Structured Data (JSON-LD) to Homepage:**
  - Add `WebApplication` and `Organization` schema to establish `https://sizetune.com/` as the canonical entity:
    ```html
    <script type="application/ld+json">
    {
      "@context": "https://schema.org",
      "@type": "WebApplication",
      "name": "SizeTune",
      "url": "https://sizetune.com/",
      "applicationCategory": "MultimediaApplication",
      "operatingSystem": "All",
      "offers": {
        "@type": "Offer",
        "price": "0"
      }
    }
    </script>
    ```
- [ ] 5. Re-run audit to ensure valid tags:
  ```sh
  pnpm seo audit sizetune --type technical
  ```

---

### Task 3: Optimize Striking-Distance & Long-Tail Query Pages

**Problem:** GSC detected early impressions for high-intent long-tail queries that are hovering close to page 1:
- `640x480 image size in kb` (Position 7.0)
- `check photo resolution` (Position 14.0)
- `10 kb signature size` (Position 21.0)

**Files / Targets:**
- `https://sizetune.com/check-image-size/`
- `https://sizetune.com/resize-signature-to-10kb/`
- `https://sizetune.com/kb-mb-size-converter/`

**Steps:**
- [ ] 1. **Optimize `/check-image-size/`:**
  - Enhance `<h1>` and subheadings to include "Check Photo Resolution & Dimensions in KB/MB".
  - Add a quick FAQ or quick-reference table for standard dimensions (e.g., *What is 640x480 in KB?* Explain that 640x480 resolution typically ranges between 30 KB to 150 KB depending on compression and format).
- [ ] 2. **Optimize `/resize-signature-to-10kb/`:**
  - Add explicit tips on signature dimensions (e.g. 140x60 or 300x100 px), format recommendations (JPG vs PNG), and common government/exam form requirements.
- [ ] 3. **Internal Cross-Linking:**
  - Ensure the `/check-image-size/` tool directly links to `/resize-image-to-20kb/` and `/resize-signature-to-10kb/`.
- [ ] 4. Re-run discover step to ensure sitemaps and links remain coherent:
  ```sh
  pnpm seo discover sites/sizetune.yaml
  ```

---

### Task 4: Fix Cumulative Layout Shift (CLS) on High-Shift Routes

**Problem:** While site aggregate CLS is excellent (**0.006**), a few specific pages exhibited layout shift during lab simulations:
- `/date-calculators/` (CLS: **0.087** — close to the 0.10 warning threshold)
- `/privacy/` (CLS: **0.073**)
- `/terms/` (CLS: **0.033**)

**Files / Targets:**
- `/date-calculators/` source component / stylesheet
- `/privacy/` & `/terms/` layout wrappers

**Steps:**
- [ ] 1. Inspect `/date-calculators/` for dynamic DOM insertions (e.g., date pickers, ad slots, or font flashes):
  - Reserve height for input containers and calculation result boxes (`min-height: ...`).
  - Ensure custom fonts use `font-display: swap` or fallback size adjustments (`size-adjust`).
- [ ] 2. Inspect `/privacy/` and `/terms/` typography & containers:
  - Check for lazy-loaded headers, banners, or unconstrained table elements.
  - Set explicit `min-height` or static dimensions on top navigation/header.
- [ ] 3. Run lab performance audit targeting mobile strategy:
  ```sh
  pnpm seo audit sizetune --type performance --strategy mobile
  ```
- [ ] 4. Confirm CLS across all pages drops below **0.01**.

---

### Task 5: End-to-End Regression Verification & Snapshot Comparison

**Problem:** Validate that all fixes are active, no regressions occurred, and the snapshot diff shows health improvement.

**Steps:**
- [ ] 1. Execute full workflow audit:
  ```sh
  pnpm seo audit sizetune
  ```
- [ ] 2. Verify audit findings:
  ```sh
  pnpm seo findings sizetune
  # Expected: 0 critical technical issues
  pnpm seo opportunities sizetune
  # Expected: Track updated opportunities
  ```
- [ ] 3. Run historical snapshot comparison:
  ```sh
  pnpm seo compare sizetune
  ```
- [ ] 4. Check the latest consolidated report at `.seo-data/sizetune/runs/latest/report.md` for complete PASS status across all categories.
