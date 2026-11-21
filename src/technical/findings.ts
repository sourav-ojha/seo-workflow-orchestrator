import type { TechnicalFinding } from './siteone-normalizer.js';

export function reconcileFindings(previous: TechnicalFinding[], current: TechnicalFinding[], completed: boolean, now = new Date().toISOString()): TechnicalFinding[] {
  const prior = new Map(previous.map((finding) => [finding.id, finding]));
  const seen = new Set<string>();
  const merged: TechnicalFinding[] = current.map((finding) => {
    seen.add(finding.id);
    const old = prior.get(finding.id);
    return {
      ...finding,
      status: old ? (old.status === 'resolved' ? 'reopened' : 'open') : 'new',
      firstSeenAt: old?.firstSeenAt ?? now,
      lastSeenAt: now,
    } satisfies TechnicalFinding;
  });
  for (const old of previous) {
    if (seen.has(old.id)) continue;
    merged.push(completed ? { ...old, status: 'resolved' } : old);
  }
  return merged.sort((a, b) => a.id.localeCompare(b.id));
}
