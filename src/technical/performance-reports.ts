import type { PerformanceSnapshot } from './performance-comparison.js';

export function renderPerformanceMarkdown(snapshot: PerformanceSnapshot): string {
  const lines = [`# ${snapshot.strategy} lab performance`, '', `Run: ${snapshot.runId}`, `Status: ${snapshot.status}`, 'Data kind: lab', '', 'Scores and timings are Lighthouse lab observations; repeated runs can vary with network, browser, and host conditions.', '', '| URL | Performance | FCP ms | LCP ms | INP ms | CLS | TBT ms | Speed Index ms |', '|---|---:|---:|---:|---:|---:|---:|---:|'];
  for (const row of snapshot.metrics) lines.push(`| ${row.url} | ${row.scores.performance ?? 'n/a'} | ${row.metrics.fcpMs ?? 'n/a'} | ${row.metrics.lcpMs ?? 'n/a'} | ${row.metrics.inpMs ?? 'n/a'} | ${row.metrics.cls ?? 'n/a'} | ${row.metrics.tbtMs ?? 'n/a'} | ${row.metrics.speedIndexMs ?? 'n/a'} |`);
  return `${lines.join('\n')}\n`;
}
