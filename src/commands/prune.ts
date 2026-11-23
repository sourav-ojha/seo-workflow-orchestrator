import { loadSiteConfig } from '../config/sites.js';
import { LocalRunStore } from '../storage/local-run-store.js';

export interface CliPruneOptions {
  olderThan?: string;
  keep?: string;
  preview?: boolean;
  dryRun?: boolean;
}

export async function handlePruneCommand(siteId: string, options: CliPruneOptions): Promise<void> {
  // Validate --older-than
  let olderThanDays = 90;
  if (options.olderThan !== undefined) {
    if (!/^\d+$/.test(options.olderThan)) {
      console.error('Validation error: --older-than must be a non-negative integer.');
      process.exitCode = 2;
      return;
    }
    olderThanDays = Number.parseInt(options.olderThan, 10);
  }

  // Validate --keep
  let keepCount = 5;
  if (options.keep !== undefined) {
    if (!/^\d+$/.test(options.keep)) {
      console.error('Validation error: --keep must be a non-negative integer.');
      process.exitCode = 2;
      return;
    }
    keepCount = Number.parseInt(options.keep, 10);
  }

  const isPreview = Boolean(options.preview || options.dryRun);

  // Load site configuration
  let site;
  try {
    site = await loadSiteConfig(siteId);
  } catch (error) {
    console.error(`Unknown site: ${siteId}`);
    process.exitCode = 2;
    return;
  }

  const store = new LocalRunStore(site.storage.path);
  const result = await store.pruneRuns(site.site.id, {
    olderThanDays,
    keepCount,
    preview: isPreview,
  });

  if (result.totalRuns === 0) {
    console.log(`No runs found for site '${site.site.id}'.`);
    return;
  }

  for (const item of result.preserved) {
    console.info(`Preserving run '${item.runId}' (${item.reason}).`);
  }

  if (isPreview) {
    if (result.candidates.length === 0) {
      console.log(`No runs eligible for pruning for site '${site.site.id}' (0 runs deleted).`);
      return;
    }

    console.log(`Prune preview for site '${site.site.id}' (retention: older than ${olderThanDays} days, keep minimum ${keepCount} runs):`);
    console.log(`Eligible runs to delete (${result.candidates.length}):`);
    for (const c of result.candidates) {
      console.log(`  - ${c.runId} (started: ${c.startedAt}, size: ${c.bytes} bytes)`);
    }
    console.log(`Total reclaimable space: ${result.reclaimedBytes} bytes (${result.candidates.length} candidate runs eligible for deletion, 0 files modified or deleted).`);
    return;
  }

  if (result.pruned.length > 0) {
    console.log(`Pruned ${result.pruned.length} run(s) for site '${site.site.id}', reclaiming ${result.reclaimedBytes} bytes.`);
    for (const p of result.pruned) {
      console.log(`  - ${p.runId}`);
    }
  } else {
    console.log(`No runs eligible for pruning for site '${site.site.id}' (0 runs deleted).`);
  }

  if (result.failed.length > 0) {
    for (const f of result.failed) {
      console.warn(`Warning: Failed to delete '${f.path}': ${f.error}`);
    }
  }
}
