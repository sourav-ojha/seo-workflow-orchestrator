# Phase 3 execution slices

Stack these changes in order, with each branch based on the preceding slice:

1. Unlighthouse evaluation and adapter: pin the runner contract; validate runtime/cache prerequisites; cap routes and concurrency; preserve raw output.
2. Lab normalization: emit versioned per-URL and aggregate records labeled `dataKind: "lab"`, including strategy, sample selection, versions, and environment.
3. Comparison: compare completed runs only when strategy, configuration fingerprint, and metric schema are compatible; report incomparable runs explicitly.
4. Reports and CLI: expose mobile/desktop lab sections, variance caveats, `seo audit --type performance`, and `seo compare`.
5. Verify the required fixtures and failure paths, then open the stacked PRs in dependency order.
