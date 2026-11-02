/**
 * Give-back: a held position's best result so far (fees in), and whether it has given back too much
 * of it. Pure, so it can be tested; the app keeps the peaks per position and raises the alarm.
 */

export interface PeakState {
  /** When the run started (epoch ms): a new run starts a new peak. */
  since: number;
  /** Best result so far, % of the money in it (fees in). */
  peak: number;
  peakAt: number;
  /** Lowest result so far, % (fees in). */
  low?: number;
  /** When the give-back alarm went off for this peak. */
  alarmedAt?: number;
  /** Last refresh that saw the position (epoch ms). */
  seenAt?: number;
  /** The last reading, to confirm a jump on the next one. */
  last?: number;
}

export function updatePeak(prev: PeakState | undefined, since: number, pct: number, now: number): PeakState {
  if (!prev) return { since, peak: Math.max(0, pct), peakAt: now, low: Math.min(0, pct) };
  // A start that moved but is still before the peak is the same run, its start found later (HawkFi
  // runs are traced back after the first refresh); a start after it is a new run.
  if (prev.since !== since) {
    if (since > prev.peakAt) return { since, peak: Math.max(0, pct), peakAt: now, low: Math.min(0, pct) };
    prev = { ...prev, since };
  }
  // A reading more than 5 points from the last one counts only once the next reading confirms it
  // (a single odd read, e.g. mid-rebalance, is ignored). The confirmed level is the nearer of the two.
  const last = prev.last;
  const jump = last !== undefined && Math.abs(pct - last) > 5;
  const confirmed = jump ? undefined : last === undefined ? pct : Math.abs(pct) < Math.abs(last) || Math.sign(pct) !== Math.sign(last) ? pct : last;
  let next: PeakState = { ...prev, last: pct };
  if (confirmed !== undefined) {
    if (confirmed < (next.low ?? 0)) next = { ...next, low: confirmed };
    if (confirmed > next.peak) next = { ...next, peak: confirmed, peakAt: now, alarmedAt: next.alarmedAt && confirmed > next.peak * 1.2 ? undefined : next.alarmedAt };
  }
  return next;
}

/** It was up at least `minPct` and has given back at least `sharePct` of that peak (0 in either turns it off). */
export function gaveBack(s: PeakState, pct: number, minPct: number, sharePct: number): boolean {
  if (!(minPct > 0) || !(sharePct > 0)) return false;
  return s.peak >= minPct && pct <= s.peak * (1 - sharePct / 100);
}
