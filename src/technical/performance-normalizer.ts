export interface LabMetricRecord {
  schemaVersion: 1;
  dataKind: 'lab';
  url: string;
  strategy: 'mobile' | 'desktop';
  sampleCount: number;
  selectedSample: 'median' | 'single';
  scores: { performance: number | null; accessibility: number | null; bestPractices: number | null; seo: number | null };
  metrics: { fcpMs: number | null; lcpMs: number | null; inpMs: number | null; cls: number | null; tbtMs: number | null; speedIndexMs: number | null };
  versions: { browser: string | null; lighthouse: string | null; unlighthouse: string | null };
  environment: { userAgent: string | null; formFactor: string };
}

function num(value: unknown): number | null { return typeof value === 'number' && Number.isFinite(value) ? value : null; }
function score(value: unknown): number | null { const n = num(value); return n === null ? null : Math.round(n * 100); }
function pick(obj: Record<string, unknown>, ...keys: string[]): unknown { for (const key of keys) if (obj[key] !== undefined) return obj[key]; return undefined; }

export function normalizeLabReport(input: unknown, strategy: 'mobile' | 'desktop', versions: Partial<LabMetricRecord['versions']> = {}, sampleCount = 1, selectedSample: 'median' | 'single' = 'single'): LabMetricRecord[] {
  const rows = Array.isArray(input) ? input : input && typeof input === 'object' && Array.isArray((input as Record<string, unknown>).routes) ? (input as { routes: unknown[] }).routes
    : input && typeof input === 'object' && (typeof (input as Record<string, unknown>).requestedUrl === 'string' || typeof (input as Record<string, unknown>).finalDisplayedUrl === 'string') ? [input] : null;
  if (!rows) throw new Error('Unlighthouse JSON report has no route records');
  const normalized = rows.map((entry) => {
    if (!entry || typeof entry !== 'object') throw new Error('Unlighthouse route record is malformed');
    const row = entry as Record<string, unknown>;
    const audits = (row.audits && typeof row.audits === 'object' ? row.audits : row) as Record<string, unknown>;
    const categories = (row.categories && typeof row.categories === 'object' ? row.categories : {}) as Record<string, unknown>;
    const metric = (...keys: string[]) => {
      const value = pick(audits, ...keys);
      return num(value) ?? (value && typeof value === 'object' ? num((value as Record<string, unknown>).numericValue) : null);
    };
    const url = pick(row, 'url', 'requestedUrl', 'finalDisplayedUrl');
    if (typeof url !== 'string') throw new Error('Unlighthouse route record has no URL');
    return { schemaVersion: 1, dataKind: 'lab', url, strategy, sampleCount, selectedSample,
      scores: { performance: score((categories.performance as any)?.score ?? row.performance), accessibility: score((categories.accessibility as any)?.score), bestPractices: score((categories['best-practices'] as any)?.score), seo: score((categories.seo as any)?.score) },
      metrics: { fcpMs: metric('first-contentful-paint', 'fcpMs'), lcpMs: metric('largest-contentful-paint', 'lcpMs'), inpMs: metric('interaction-to-next-paint', 'inpMs'), cls: metric('cumulative-layout-shift', 'cls'), tbtMs: metric('total-blocking-time', 'tbtMs'), speedIndexMs: metric('speed-index', 'speedIndexMs') },
      versions: { browser: versions.browser ?? null, lighthouse: versions.lighthouse ?? null, unlighthouse: versions.unlighthouse ?? null },
      environment: { userAgent: typeof row.userAgent === 'string' ? row.userAgent : null, formFactor: strategy },
    } satisfies LabMetricRecord;
  });
  if (!normalized.length) return normalized;
  const average = (values: Array<number | null>) => {
    const present = values.filter((value): value is number => value !== null);
    return present.length ? present.reduce((sum, value) => sum + value, 0) / present.length : null;
  };
  const aggregate: LabMetricRecord = {
    ...normalized[0]!, url: '__aggregate__',
    scores: { performance: average(normalized.map((row) => row.scores.performance)), accessibility: average(normalized.map((row) => row.scores.accessibility)), bestPractices: average(normalized.map((row) => row.scores.bestPractices)), seo: average(normalized.map((row) => row.scores.seo)) },
    metrics: { fcpMs: average(normalized.map((row) => row.metrics.fcpMs)), lcpMs: average(normalized.map((row) => row.metrics.lcpMs)), inpMs: average(normalized.map((row) => row.metrics.inpMs)), cls: average(normalized.map((row) => row.metrics.cls)), tbtMs: average(normalized.map((row) => row.metrics.tbtMs)), speedIndexMs: average(normalized.map((row) => row.metrics.speedIndexMs)) },
  };
  return [...normalized, aggregate];
}
