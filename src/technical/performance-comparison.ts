import type { LabMetricRecord } from './performance-normalizer.js';

export interface PerformanceSnapshot {
  schemaVersion: 1;
  runId: string;
  status: 'complete' | 'partial' | 'failed';
  strategy: 'mobile' | 'desktop';
  configFingerprint: string;
  metrics: LabMetricRecord[];
}
export interface PerformanceComparison { dataKind: 'lab'; comparable: boolean; reason?: string; strategy?: string; changes: Array<{ url: string; metric: string; before: number | null; after: number | null; delta: number | null }> }

export function comparePerformanceRuns(before: PerformanceSnapshot, after: PerformanceSnapshot): PerformanceComparison {
  const reject = (reason: string): PerformanceComparison => ({ dataKind: 'lab', comparable: false, reason, changes: [] });
  if (before.status !== 'complete' || after.status !== 'complete') return reject('Only complete performance runs can be compared.');
  if (before.strategy !== after.strategy) return reject('Performance strategies differ.');
  if (before.configFingerprint !== after.configFingerprint) return reject('Performance configuration fingerprints differ.');
  const prior = new Map(before.metrics.map((m) => [m.url, m]));
  const metrics = ['performance', 'fcpMs', 'lcpMs', 'inpMs', 'cls', 'tbtMs', 'speedIndexMs'] as const;
  const changes = after.metrics.flatMap((current) => {
    const old = prior.get(current.url);
    if (!old || old.schemaVersion !== current.schemaVersion || old.dataKind !== current.dataKind || old.strategy !== current.strategy) return [];
    return metrics.map((key) => {
      const field = key === 'performance' ? 'scores' : 'metrics';
      const a = key === 'performance' ? old.scores.performance : old.metrics[key];
      const b = key === 'performance' ? current.scores.performance : current.metrics[key];
      return { url: current.url, metric: key, before: a, after: b, delta: a === null || b === null ? null : b - a };
    });
  });
  if (!changes.length) return reject('The runs have no overlapping route records with compatible metric schemas.');
  return { dataKind: 'lab', comparable: true, strategy: before.strategy, changes };
}
