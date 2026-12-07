/**
 * Expected click-through rate by organic position. Generic industry-style curve; positions 1-10 can be
 * overridden per site (`search.ctrCurve`). Beyond 10 the values are deliberately small and fixed.
 */
export const DEFAULT_CTR_CURVE: readonly number[] = [0.28, 0.15, 0.11, 0.08, 0.06, 0.05, 0.04, 0.03, 0.025, 0.02];

export function expectedCtr(position: number, curve: readonly number[] = DEFAULT_CTR_CURVE): number {
  if (!Number.isFinite(position) || position < 1) return curve[0] ?? 0;
  const p = Math.round(position);
  if (p <= curve.length) return curve[p - 1] ?? 0;
  if (p <= 20) return 0.01;
  if (p <= 40) return 0.004;
  return 0.001;
}

/** Deep queries are credited with reaching the bottom of page one, not the top 5. */
export const STRIKING_TARGET_POSITION = 10;

/** Clicks per window that closing the gap between the observed and the expected CTR would add. */
export function estimateClickGain(impressions: number, currentCtr: number, targetCtr: number): number {
  return Math.max(0, Math.round(impressions * (targetCtr - currentCtr) * 10) / 10);
}

/** Gain from reaching page one (position 10) from deeper, or moving up one rank from within page one. */
export function strikingGain(impressions: number, ctr: number, position: number, curve?: readonly number[]): number {
  const target = position > STRIKING_TARGET_POSITION ? STRIKING_TARGET_POSITION : Math.max(1, Math.floor(position) - 1);
  return estimateClickGain(impressions, ctr, expectedCtr(target, curve));
}
