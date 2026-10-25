import { TpProjection, VolumePace } from './models';

/**
 * Projected take-profit for an open LP position. A heuristic, not a forecast:
 *
 * 1. Fee run-rate: current volume/min (from a fitted decay curve) × LP fee % × the position's
 *    share of pool TVL. Concentrated positions near the active bin can earn more than this share.
 * 2. Volume decay: log-linear fit of per-minute volume over the last hour gives a half-life.
 *    Flat or growing volume has no half-life; the projection then runs to the horizon.
 * 3. Projected fees = fees/min × the integral of the decay up to the horizon, as % of value.
 * 4. Price risk: 1m realised volatility scaled to the time most fees arrive in. A 0.5σ adverse
 *    move, of which the LP takes about half while in range, is the haircut.
 * 5. Realistic TP = projected fees − haircut, floored at 0. Optimistic TP = no haircut.
 */

const LN2 = Math.log(2);

export interface DecayFit {
  /** Fitted volume per minute at the newest candle, USD. */
  nowPerMin: number;
  /** Half-life in minutes; undefined when volume is flat or growing. */
  halfLifeMin?: number;
}

/**
 * Volume decay over the last `windowMin` minutes. The slope comes from a least-squares fit of
 * ln(volume) on 10 minute buckets (memecoin minutes are often empty, which would swamp a per-minute
 * log fit). The level is then set so the fitted curve's total matches the volume actually traded.
 */
export function fitDecay(candles: VolumePace['candles'], resolutionSec: number, windowMin = 60): DecayFit | undefined {
  if (!candles.length) return undefined;
  const end = candles[candles.length - 1].t + resolutionSec;
  const start = end - windowMin * 60;
  const bucketSec = Math.max(600, resolutionSec);
  const buckets = Math.floor((windowMin * 60) / bucketSec);
  const vol = new Array<number>(buckets).fill(0);
  for (const c of candles) {
    const i = Math.floor((c.t - start) / bucketSec);
    if (i >= 0 && i < buckets) vol[i] += c.volume;
  }
  const total = vol.reduce((a, b) => a + b, 0);
  if (buckets < 4 || total <= 0) return undefined;
  // x = bucket midpoint in minutes before the end (negative), y = ln(volume per minute).
  const pts = vol.map((v, i): [number, number] => [
    (start + (i + 0.5) * bucketSec - end) / 60,
    Math.log(Math.max(v / (bucketSec / 60), 1)),
  ]);
  const n = pts.length;
  const mx = pts.reduce((s, p) => s + p[0], 0) / n;
  const my = pts.reduce((s, p) => s + p[1], 0) / n;
  const sxx = pts.reduce((s, p) => s + (p[0] - mx) ** 2, 0);
  const slope = pts.reduce((s, p) => s + (p[0] - mx) * (p[1] - my), 0) / sxx;
  // Level: total = nowPerMin × ∫_{-W}^{0} e^{slope·x} dx.
  const integral = Math.abs(slope) < 1e-9 ? windowMin : (1 - Math.exp(-slope * windowMin)) / slope;
  const nowPerMin = total / integral;
  // Treat a decay slower than a day's half-life as flat.
  return { nowPerMin, halfLifeMin: slope < -LN2 / 1440 ? LN2 / -slope : undefined };
}

/** Standard deviation of per-minute log returns of the close price. */
export function volatilityPerMin(candles: VolumePace['candles'], resolutionSec: number): number | undefined {
  const closes = candles.map((c) => c.close).filter((c): c is number => !!c && c > 0);
  if (closes.length < 5) return undefined;
  const r = closes.slice(1).map((c, i) => Math.log(c / closes[i]));
  const mean = r.reduce((s, x) => s + x, 0) / r.length;
  const sd = Math.sqrt(r.reduce((s, x) => s + (x - mean) ** 2, 0) / Math.max(1, r.length - 1));
  return sd / Math.sqrt(resolutionSec / 60);
}

/**
 * Per-minute noise that respects gaps: sources skip intervals with no trades, so each move is
 * scaled by the real time it took (a 5-minute gap's move counts as 5 minutes of noise, not one).
 */
export function gapVolatilityPerMin(candles: VolumePace['candles'], resolutionSec: number): number | undefined {
  const cs = candles.filter((c) => !!c.close && c.close > 0);
  if (cs.length < 5) return undefined;
  const r: number[] = [];
  const g: number[] = [];
  for (let i = 1; i < cs.length; i++) {
    r.push(Math.log(cs[i].close! / cs[i - 1].close!));
    g.push(Math.max(1, (cs[i].t - cs[i - 1].t) / resolutionSec) * (resolutionSec / 60));
  }
  const mu = r.reduce((s, x) => s + x, 0) / g.reduce((s, x) => s + x, 0);
  const v = r.reduce((s, x, i) => s + (x - mu * g[i]) ** 2 / g[i], 0) / Math.max(1, r.length - 1);
  return Math.sqrt(v);
}

/**
 * Calmer price noise for the SL: the median of each hour's noise over the last `hours` hours (or
 * as many as the history has), so one spike hour doesn't set the stop on its own. Gaps between
 * candles are scaled by their real length (gapVolatilityPerMin).
 */
export function calmVolatilityPerMin(candles: VolumePace['candles'], resolutionSec: number, hours = 6): { sigma: number; hours: number } | undefined {
  if (!candles.length) return undefined;
  const end = candles[candles.length - 1].t + resolutionSec;
  const perHour: number[] = [];
  for (let h = 0; h < hours; h++) {
    const s = gapVolatilityPerMin(candles.filter((c) => c.t >= end - (h + 1) * 3600 && c.t < end - h * 3600), resolutionSec);
    if (s !== undefined) perHour.push(s);
  }
  if (!perHour.length) return undefined;
  perHour.sort((a, b) => a - b);
  const m = perHour.length >> 1;
  return { sigma: perHour.length % 2 ? perHour[m] : (perHour[m - 1] + perHour[m]) / 2, hours: perHour.length };
}

/** Fees earned from now to `t` minutes, as multiples of the current per-minute rate. */
function feeMinutes(t: number, halfLifeMin?: number): number {
  return halfLifeMin ? (halfLifeMin / LN2) * (1 - Math.exp((-LN2 * t) / halfLifeMin)) : t;
}

export interface TpInputs {
  positionUsd: number;
  /** All of the position's bins are out of range, so it earns nothing until price returns. */
  outOfRange?: boolean;
  poolTvlUsd: number;
  lpFeePct: number;
  pace: VolumePace;
  horizonMin: number;
}

export function projectTp({ positionUsd, outOfRange, poolTvlUsd, lpFeePct, pace, horizonMin }: TpInputs): TpProjection | undefined {
  if (positionUsd <= 0 || poolTvlUsd <= 0 || lpFeePct <= 0) return undefined;
  const fit = fitDecay(pace.candles, pace.resolutionSec, pace.windows?.decayMin ?? 60);
  if (!fit) return undefined;
  const share = Math.min(1, positionUsd / poolTvlUsd);
  const feesPerMinUsd = outOfRange ? 0 : fit.nowPerMin * (lpFeePct / 100) * share;
  const optimisticPct = ((feesPerMinUsd * feeMinutes(horizonMin, fit.halfLifeMin)) / positionUsd) * 100;

  // Most fees (87.5%) arrive within three half-lives; price risk is measured over that span.
  const riskMin = Math.min(horizonMin, fit.halfLifeMin ? 3 * fit.halfLifeMin : horizonMin);
  const lastHour = pace.candles.filter((c) => c.t > pace.candles[pace.candles.length - 1].t - 3600);
  const sigma = volatilityPerMin(lastHour, pace.resolutionSec) ?? 0;
  const moveSigma = (1 - Math.exp(-sigma * Math.sqrt(riskMin))) * 100;
  const haircutPct = 0.5 * moveSigma * 0.5;
  const realisticPct = Math.max(0, optimisticPct - haircutPct);
  const stopLossPct = -(1.5 * moveSigma * 0.5);

  // Time until cumulative fees reach the realistic TP: invert feeMinutes.
  const needed = (realisticPct / 100) * positionUsd / feesPerMinUsd;
  let minutesToRealistic: number | undefined;
  if (realisticPct > 0 && feesPerMinUsd > 0) {
    if (!fit.halfLifeMin) minutesToRealistic = needed;
    else if (needed < fit.halfLifeMin / LN2) minutesToRealistic = (-fit.halfLifeMin / LN2) * Math.log(1 - (needed * LN2) / fit.halfLifeMin);
  }
  return {
    optimisticPct,
    realisticPct,
    haircutPct,
    minutesToRealistic,
    halfLifeMin: fit.halfLifeMin,
    feesPerMinUsd,
    horizonMin,
    stopLossPct,
    outOfRange: !!outOfRange,
  };
}
