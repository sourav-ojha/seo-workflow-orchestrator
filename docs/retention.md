# Storage Retention and Pruning Guide

The SEO Workflow Orchestrator persists audit history locally on disk to provide fast diffing, trend analysis, and offline evidence inspection. Over time, recurring audits accumulate data. The retention engine balances historical baseline integrity against disk consumption.

## Directory Structure

Data is stored within the configured root directory (default `.seo-data/`):

```
.seo-data/
└── <siteId>/
    ├── findings.json                    # Cumulative reconciled findings index
    ├── credentials.json                 # Encrypted/masked OAuth credentials
    └── runs/
        ├── 2026-01-01T10-00-00-000Z-a1/ # Run directory
        │   ├── manifest.json            # Step execution and status metadata
        │   ├── inventory.json           # Discovered URLs and response codes
        │   ├── technical-findings.json  # Raw technical crawl observations
        │   ├── performance.json         # Lab performance metrics
        │   ├── opportunities.json       # Extracted search opportunities
        │   └── reports/                 # Markdown and CSV exports
        └── 2026-02-01T10-00-00-000Z-b2/
```

---

## Retention Policy

By default:
- **Maximum Age (`olderThanDays`)**: 90 days. Runs newer than 90 days are preserved.
- **Minimum Keep Count (`keepCount`)**: 5 runs. Even if all runs are older than 90 days, the 5 most recent runs are never pruned.
- **Finding Protection**: Runs referenced in `findings.json` (via `rawEvidenceRef` or run ID) are protected from pruning, ensuring that evidence links for open or resolved findings remain valid.

---

## The `seo prune` Command

### Syntax

```bash
seo prune <site> [--older-than <days>] [--keep <count>] [--preview]
```

### Preview Mode (`--preview` / `--dry-run`)

Preview candidate runs, timestamps, and total reclaimable bytes without touching any files:

```bash
seo prune sizetune --older-than 30 --keep 3 --preview
```

Example Output:
```
Prune preview for site 'sizetune' (retention: older than 30 days, keep minimum 3 runs):
Eligible runs to delete (4):
  - run-day-35 (started: 2026-01-15T00:00:00.000Z, size: 2048 bytes)
  - run-day-42 (started: 2026-01-08T00:00:00.000Z, size: 2048 bytes)
Total reclaimable space: 4096 bytes (2 candidate runs eligible for deletion, 0 files modified or deleted).
```

### Execution Mode

Deletes eligible runs and reports reclaimed storage:

```bash
seo prune sizetune --older-than 30 --keep 3
```

Example Output:
```
Pruned 2 run(s) for site 'sizetune', reclaiming 4096 bytes.
Deleted runs:
  - run-day-35
  - run-day-42
```

---

## Safety Guarantees

1. **Path Boundary Validation**: Deletion operations strictly verify that target paths resolve within `<root>/<siteId>/runs/` and never escape via symlinks or path traversal.
2. **Atomic Run Cleanup**: Directory removal operates per run. If an individual directory has restrictive permissions, a warning is emitted and processing continues for remaining candidates.
3. **Corrupted Run Recovery**: Run directories missing `manifest.json` are evaluated by their directory timestamp prefix or filesystem modification time and safely pruned.
