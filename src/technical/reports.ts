import type { TechnicalFinding } from './siteone-normalizer.js';

function csv(value: unknown): string {
  const text = typeof value === 'string' ? value : JSON.stringify(value ?? '');
  return `"${text.replaceAll('"', '""')}"`;
}

export function renderCsvReport(findings: TechnicalFinding[]): string {
  const columns = ['id', 'ruleId', 'title', 'severity', 'status', 'url', 'sourceFindingId', 'firstSeenAt', 'lastSeenAt', 'rawEvidenceRef', 'evidence'];
  const rows = findings.map((item) => [item.id, item.ruleId, item.title, item.severity, item.status, item.url ?? '', item.source.findingId, item.firstSeenAt ?? '', item.lastSeenAt ?? '', item.rawEvidenceRef, item.evidence].map(csv).join(','));
  return `${columns.join(',')}\n${rows.join('\n')}${rows.length ? '\n' : ''}`;
}

export function renderMarkdownReport(findings: TechnicalFinding[]): string {
  const lines = ['# Technical SEO findings', '', `Findings: ${findings.length}`, '', '| Severity | Status | Rule | URL | Evidence |', '|---|---|---|---|---|'];
  for (const item of findings) {
    const evidence = JSON.stringify(item.evidence).replaceAll('|', '\\|');
    lines.push(`| ${item.severity} | ${item.status} | ${item.title} (${item.ruleId}) | ${item.url ?? 'Site-wide'} | ${evidence} [${item.rawEvidenceRef}] |`);
  }
  return `${lines.join('\n')}\n`;
}

export function renderJsonReport(findings: TechnicalFinding[]): string {
  return `${JSON.stringify({ schemaVersion: 1, findings }, null, 2)}\n`;
}
