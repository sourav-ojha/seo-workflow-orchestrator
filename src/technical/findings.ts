import type { TechnicalFinding } from './siteone-normalizer.js';

export interface FindingsAuditScope { auditedUrls: string[]; completeSite: boolean }

function normalizeUrl(value: string): string {
  try { const url = new URL(value); url.hash = ''; return url.toString(); }
  catch { return value; }
}

export function reconcileFindings(previous: TechnicalFinding[], current: TechnicalFinding[], scope: FindingsAuditScope, now = new Date().toISOString()): TechnicalFinding[] {
  const prior = new Map(previous.map((finding) => [finding.id, finding]));
  const seen = new Set<string>();
  const auditedUrls = new Set(scope.auditedUrls.map(normalizeUrl));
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
    const covered = old.url ? auditedUrls.has(normalizeUrl(old.url)) : scope.completeSite;
    merged.push(covered ? { ...old, status: 'resolved' } : old);
  }
  return merged.sort((a, b) => a.id.localeCompare(b.id));
}
