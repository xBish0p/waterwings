/**
 * Suggested range width for a SOL-sided position below the price: how many bins keep price inside
 * the range for a hold, with a given chance. Price is a random walk with no drift, so the chance
 * the lowest price over `minutes` stays above a drop of d (in log terms) is 1 - 2·Φ(-d / (σ√T)).
 * Volatility moving inside the range is fees; leaving the bottom is what ends them.
 */

/** Chance the range keeps price inside that the suggestion aims for. */
export const RANGE_STAY_P = 0.8;

/** Standard normal CDF (Abramowitz-Stegun 7.1.26 erf, error under 1.5e-7). */
export function normCdf(x: number): number {
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * z);
  const erf = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z);
  return x >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
}

/** Chance price never falls more than `dropPct` below today within `minutes` (σ: per-minute log noise). */
export function stayProb(dropPct: number, sigmaPerMin: number, minutes: number): number {
  if (!(sigmaPerMin > 0) || !(minutes > 0)) return 1;
  if (!(dropPct > 0)) return 0;
  const d = -Math.log(1 - Math.min(dropPct, 99.99) / 100);
  return Math.max(0, 1 - 2 * normCdf(-d / (sigmaPerMin * Math.sqrt(minutes))));
}

/** Inverse of the standard normal CDF by bisection (plenty for one number per check). */
function normInv(p: number): number {
  let lo = -10;
  let hi = 10;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (normCdf(mid) < p) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

export interface RangeSuggestion {
  /** Bins below the price. */
  bins: number;
  /** How far price can fall before leaving the bottom, %. */
  dropPct: number;
  /** The hold it was sized for, minutes, and the chance it keeps price inside for that long. */
  minutes: number;
  pStay: number;
}

/** The narrowest range (in bins of `binStep` bps) that keeps price inside for `minutes` with chance `pStay`. */
export function suggestRange(sigmaPerMin: number, binStep: number, minutes: number, pStay = RANGE_STAY_P): RangeSuggestion | undefined {
  if (!(sigmaPerMin > 0) || !(binStep > 0) || !(minutes > 0)) return undefined;
  const d = -normInv((1 - pStay) / 2) * sigmaPerMin * Math.sqrt(minutes);
  const bins = Math.max(1, Math.ceil(d / Math.log(1 + binStep / 10000)));
  const dropPct = (1 - Math.pow(1 + binStep / 10000, -bins)) * 100;
  return { bins, dropPct, minutes, pStay: stayProb(dropPct, sigmaPerMin, minutes) };
}
