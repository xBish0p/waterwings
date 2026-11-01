/**
 * SOL-sided DLMM position below the price: `depositSol` spread evenly over `bins` bins starting
 * just below the active bin (how HawkFi/Meteora "SOL only, below price" positions are opened).
 *
 * - Fee share comes from your SOL against the liquidity already in those same bins (read on-chain),
 *   not total pool TVL: when price trades in bin k you earn fee × your share of bin k.
 * - You only earn while price is inside the range. As price falls through a bin, that bin's SOL is
 *   swapped into the token at the bin's price; if price climbs back, it swaps back (a round trip at
 *   the same price, so no loss). Below the range you hold only the token.
 * - Time in range, fees and the end value are estimated by simulating price as a random walk with
 *   the recent 1m volatility and no drift, and volume fading at its recent half-life. Pure and
 *   seeded, so it is unit-testable.
 */

export interface SidedInputs {
  depositSol: number;
  bins: number;
  /** Pool bin step in basis points (100 = 1% per bin). */
  binStep: number;
  /** Existing liquidity, in SOL, in the bins you'd use: index 0 = the bin just below the active bin. */
  binLiquiditySol: number[];
  /** Pool volume now, SOL per minute. */
  volumeSolPerMin: number;
  /** Volume half-life in minutes; undefined = flat. */
  halfLifeMin?: number;
  /** Swap fee % paid to LPs. */
  lpFeePct: number;
  /** Std dev of 1-minute log returns. */
  sigmaPerMin: number;
  horizonMin: number;
  /** Chart support as a ratio to the current price (e.g. 0.8 = 20% below), if any. */
  supportRatio?: number;
  supportFrom?: string;
  paths?: number;
  seed?: number;
  /** Share of the deposit in each bin (index 0 nearest the price); even (Spot) when omitted. */
  weights?: number[];
  /** Minutes until volume has faded too far to be worth staying (undefined = not fading). */
  fadeMin?: number;
  /** SL placed this % under the range bottom (default 5). */
  slBufferPct?: number;
  /** Noise for the SL's floor, when it's measured differently from the paths' (calmer, gap-scaled); default sigmaPerMin. */
  slSigmaPerMin?: number;
  /** How that noise was measured, for the SL's explanation. */
  slNoiseWindow?: string;
  /** The SL is set in HawkFi: paths that reach it close there (default true). */
  slExit?: boolean;
  /** Your stop: close when the position is this far down, % of the deposit (before fees). Replaces the volatility SL when set. */
  stopPct?: number;
}

/**
 * Suggested SL: a buffer under the bottom of the range (the dip the range was sized for stays
 * inside it), and never closer than two standard deviations of an hour's price noise, so normal
 * wicks don't trigger it.
 */
export function suggestedSl(bottomRatio: number, sigmaPerMin: number, bufferPct = 5, noiseWindow = "an hour's"): SlSuggestion {
  const fromRange = bottomRatio * (1 - bufferPct / 100);
  const noise = sigmaPerMin > 0 ? Math.exp(-2 * sigmaPerMin * Math.sqrt(60)) : 1;
  const pct = (r: number) => `${((1 - r) * 100).toFixed(0)}%`;
  if (noise < fromRange) {
    return { ratio: noise, rule: 'noise', bufferRatio: fromRange, noiseRatio: noise, basis: `${pct(noise)} below today: two standard deviations of ${noiseWindow} price noise, wider than ${bufferPct}% under the range bottom (${pct(fromRange)} below today)` };
  }
  return { ratio: fromRange, rule: 'buffer', bufferRatio: fromRange, noiseRatio: noise, basis: `${bufferPct}% under the range bottom (${pct(fromRange)} below today), wider than the price noise (${pct(noise)})` };
}

export interface SlSuggestion {
  /** SL price as a multiple of today's price. */
  ratio: number;
  basis: string;
  /** Which rule set it: the buffer under the range bottom, or the price noise (the wider wins). */
  rule: 'buffer' | 'noise';
  bufferRatio: number;
  noiseRatio: number;
}

/**
 * Hours of fees to win back the position's loss at the SL, at a fee rate in % of the position's
 * value per hour. Undefined when there are no fees to speak of.
 */
export function winBackHours(positionPctAtSl: number, feePctPerHour: number): number | undefined {
  if (!(feePctPerHour > 0)) return undefined;
  return Math.max(0, -positionPctAtSl) / feePctPerHour;
}

export interface SidedPlan {
  depositSol: number;
  bins: number;
  /** How far price can fall before leaving the bottom of the range, %. */
  rangeDropPct: number;
  /** Your average share of the liquidity in your bins, %. */
  avgSharePct: number;
  /** Fees per minute while price is in your range, at today's volume, SOL. */
  feesPerMinInRangeSol: number;
  /** Expected minutes with price inside your range over the horizon. */
  minutesInRange: number;
  /** Expected fees over the horizon, SOL. */
  feesSol: number;
  /** Expected loss in SOL from SOL converted to the token at higher prices than the end price. */
  ilSol: number;
  /** Fees minus that loss, SOL. */
  expectedPnlSol: number;
  /** Share of simulated paths that end in profit. */
  pProfit: number;
  /** Share of paths that end below the whole range (all SOL converted to the token). */
  pBelowRange: number;
  /**
   * Expected hold, minutes: per path, until volume fades or price drops out of the bottom of the
   * range, whichever comes first (capped at the horizon). 25th and 75th percentiles.
   */
  holdP25: number;
  holdP75: number;
  /** Suggested HawkFi TP as position PnL %: a level reached in about 40% of paths. */
  tpPct: number;
  tpBasis: string;
  /** Suggested HawkFi SL as position PnL % (negative). */
  slPct: number;
  /** Price (ratio to today's) where the SL sits. */
  slPriceRatio: number;
  slBasis: string;
  /** Normal price swings: two standard deviations of an hour's noise, % below today. */
  noiseSwingPct: number;
  /** The stop used, when it's yours (Settings) rather than the volatility SL. */
  stopPct?: number;
  horizonMin: number;
}

/** For a held position's bins: the price (ratio to today's) where its value, before fees, is `stopPct`% down. */
export function binsStopRatio(stopPct: number, bins: PositionBin[]): number {
  const v0 = binsValue(1, bins);
  const target = v0 * (1 - stopPct / 100);
  let lo = 1e-6;
  let hi = 1;
  if (!(v0 > 0) || binsValue(lo, bins) >= target) return lo;
  for (let it = 0; it < 60; it++) {
    const mid = Math.sqrt(lo * hi);
    if (binsValue(mid, bins) >= target) hi = mid;
    else lo = mid;
  }
  return hi;
}

/** The price (ratio to today's) where the position, before fees, is `stopPct`% down. */
export function stopPriceRatio(stopPct: number, perBin: number[], binRatio: (k: number) => number, bins: number, depositSol: number): number {
  const target = depositSol * (1 - stopPct / 100);
  let lo = 1e-6;
  let hi = 1;
  if (sidedValue(lo, perBin, binRatio, bins) >= target) return lo;
  for (let it = 0; it < 60; it++) {
    const mid = Math.sqrt(lo * hi);
    if (sidedValue(mid, perBin, binRatio, bins) >= target) hi = mid;
    else lo = mid;
  }
  return hi;
}

/** Small deterministic RNG (mulberry32) so results are stable between refreshes and in tests. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Value in SOL, at price ratio r (to the entry price), of the SOL-sided position without fees. */
export function sidedValue(r: number, perBin: number | number[], binRatio: (k: number) => number, bins: number): number {
  let v = 0;
  for (let k = 0; k < bins; k++) {
    const p = binRatio(k);
    const m = typeof perBin === 'number' ? perBin : perBin[k];
    v += r < p ? (m * r) / p : m;
  }
  return v;
}

export type Shape = 'Spot' | 'Curve' | 'Bid-Ask' | 'Hybrid';

/**
 * Weights (summing to 1) for a SOL-sided position over `bins` bins below the price, bin 0 nearest
 * the price. Spot = even; Curve = more near the price, tapering away; Bid-Ask = more at the far end.
 */
export function shapeWeights(shape: Shape, bins: number): number[] {
  // Hybrid = half Spot, half Bid-Ask (HawkFi's Precision Hybrid).
  if (shape === 'Hybrid') {
    const spot = shapeWeights('Spot', bins);
    const ba = shapeWeights('Bid-Ask', bins);
    return spot.map((s, k) => 0.5 * s + 0.5 * ba[k]);
  }
  const raw = Array.from({ length: bins }, (_, k) => (shape === 'Curve' ? bins - k : shape === 'Bid-Ask' ? k + 1 : 1));
  const total = raw.reduce((a, b) => a + b, 0);
  return raw.map((w) => w / total);
}

/** Undefined when volatility can't be measured (too little price history): nothing to simulate. */
export function sidedPlan(i: SidedInputs): SidedPlan | undefined {
  if (!(i.sigmaPerMin > 0) || !Number.isFinite(i.sigmaPerMin)) return undefined;
  const N = Math.max(1, Math.round(i.bins));
  const step = 1 + i.binStep / 10000;
  // Today's price sits mid-way through the active bin. Bin k (0 = just below the active bin) is
  // centred k+1 bins down: price enters it after falling k+½ bins and leaves it below k+1½.
  const binRatio = (k: number) => Math.pow(step, -(k + 1));
  const w = i.weights && i.weights.length === N ? i.weights : new Array(N).fill(1 / N);
  const perBin = w.map((x) => i.depositSol * x);
  const shares = perBin.map((m, k) => m / (m + Math.max(0, i.binLiquiditySol[k] ?? 0)));
  const fee = i.lpFeePct / 100;
  const bottom = Math.pow(step, -(N + 0.5));
  const rangeDropPct = (1 - bottom) * 100;
  const lnStep = Math.log(step);

  const paths = i.paths ?? 2000;
  const rand = rng(i.seed ?? 42);
  const normal = () => {
    const u = Math.max(rand(), 1e-12);
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
  };
  const decay = (t: number) => (i.halfLifeMin ? Math.pow(0.5, t / i.halfLifeMin) : 1);

  let sumFees = 0;
  let sumIl = 0;
  let sumIn = 0;
  let profit = 0;
  let below = 0;
  const maxPnl: number[] = [];
  const holds: number[] = [];
  const lnBottom = Math.log(bottom);
  const volSl = suggestedSl(bottom, i.slSigmaPerMin ?? i.sigmaPerMin, i.slBufferPct ?? 5, i.slNoiseWindow);
  const stop = i.stopPct && i.stopPct > 0 ? i.stopPct : undefined;
  const sl = stop
    ? (() => {
        const r = stopPriceRatio(stop, perBin, binRatio, N, i.depositSol);
        return { ratio: r, basis: `your stop: −${stop}% of the position (Settings → Exit), at a price ${((1 - r) * 100).toFixed(0)}% below today` };
      })()
    : volSl;
  const lnSl = Math.log(sl.ratio);
  const slExit = i.slExit ?? true;
  for (let p = 0; p < paths; p++) {
    let x = 0; // log price ratio
    let fees = 0;
    let inMin = 0;
    let best = -Infinity;
    let exit = i.horizonMin;
    let stopped = false;
    for (let t = 0; t < i.horizonMin; t++) {
      x += i.sigmaPerMin * normal();
      // SL hit: the position closes at the SL price (fees so far kept).
      if (slExit && x <= lnSl) {
        x = lnSl;
        exit = Math.min(exit, t + 1);
        stopped = true;
        break;
      }
      if (exit === i.horizonMin && x < lnBottom) exit = t + 1;
      // Which of your bins the price is in, if any (negative = still in the active bin or above).
      const k = Math.floor(-x / lnStep - 0.5);
      if (k >= 0 && k < N) {
        inMin++;
        fees += i.volumeSolPerMin * decay(t) * fee * shares[k];
      }
      if ((t & 7) === 7) best = Math.max(best, sidedValue(Math.exp(x), perBin, binRatio, N) + fees - i.depositSol);
    }
    const end = sidedValue(Math.exp(x), perBin, binRatio, N);
    const pnl = end + fees - i.depositSol;
    sumFees += fees;
    sumIl += i.depositSol - end;
    sumIn += inMin;
    if (pnl > 0) profit++;
    if (Math.exp(x) < bottom && !stopped) below++;
    maxPnl.push(Math.max(best, pnl));
    holds.push(Math.min(exit, i.fadeMin ?? i.horizonMin, i.horizonMin));
  }
  holds.sort((a, b) => a - b);
  maxPnl.sort((a, b) => a - b);
  // TP: a PnL level that about 40% of paths touch at some point.
  const tpSol = Math.max(0, maxPnl[Math.floor(paths * 0.6)]);
  const tpPct = (tpSol / i.depositSol) * 100;

  // SL: under the range bottom (see suggestedSl); the loss is the position's value there, before fees.
  const slRatio = sl.ratio;
  const slBasis = sl.basis;
  const slPct = ((sidedValue(slRatio, perBin, binRatio, N) - i.depositSol) / i.depositSol) * 100;

  const feesSol = sumFees / paths;
  const ilSol = sumIl / paths;
  return {
    depositSol: i.depositSol,
    bins: N,
    rangeDropPct,
    avgSharePct: (shares.reduce((a, b) => a + b, 0) / N) * 100,
    feesPerMinInRangeSol: i.volumeSolPerMin * fee * (shares.reduce((a, b) => a + b, 0) / N),
    minutesInRange: sumIn / paths,
    feesSol,
    ilSol,
    expectedPnlSol: feesSol - ilSol,
    pProfit: profit / paths,
    pBelowRange: below / paths,
    holdP25: holds[Math.floor(paths * 0.25)],
    holdP75: holds[Math.floor(paths * 0.75)],
    tpPct,
    tpBasis: tpPct > 0 ? 'a PnL level reached in about 40% of simulated price paths (fees while in range, plus SOL swapped back)' : 'no profit level is reached often enough: fees here are too thin',
    slPct,
    slPriceRatio: slRatio,
    slBasis,
    noiseSwingPct: (1 - volSl.noiseRatio) * 100,
    stopPct: stop,
    horizonMin: i.horizonMin,
  };
}

// ---- 20-minute TP: the best reasonable PnL if the chart goes well ------------------------------

/** One bin of a position: its price as a ratio to today's, its liquidity and your share of it. */
export interface PositionBin {
  /** Bin price / today's price. */
  ratio: number;
  /** Your liquidity in the bin, valued in SOL at the bin's price. */
  liquiditySol: number;
  /** Your share of all liquidity in the bin (0-1), for fees. */
  share: number;
}

export interface PeakInputs {
  bins: PositionBin[];
  /** Bin step in basis points. */
  binStep: number;
  volumeSolPerMin: number;
  halfLifeMin?: number;
  lpFeePct: number;
  sigmaPerMin: number;
  /** Recent drift of log price per minute; damped by half and capped before use. */
  trendPerMin?: number;
  /** Look-ahead, minutes (default 20). */
  windowMin?: number;
  /** Percentile of each path's peak PnL used as the TP (default 75). */
  percentile?: number;
  paths?: number;
  seed?: number;
  /**
   * HawkFi-style management: when price has moved `triggerBins` from where the liquidity is centred,
   * the observed shape profile (liquidity relative to the price) is re-centred on the new price,
   * keeping the position's value minus `costPct` per rebalance.
   */
  follow?: { triggerBins: number; costPct: number };
}

export interface PeakTp {
  /** Position value now, SOL. */
  valueSol: number;
  /** TP gain from now at the chosen percentile of path peaks, SOL and % of current value. */
  tpGainSol: number;
  tpGainPct: number;
  /** Median of path peaks: the conservative alternative. */
  medianGainSol: number;
  medianGainPct: number;
  /** Share of paths whose peak reaches the TP. */
  pReach: number;
  windowMin: number;
  percentile: number;
  /** Drift used, % per minute, after damping. */
  driftPctPerMin: number;
  /** Average simulated rebalances per path (follows-price mode only). */
  rebalances?: number;
  /** Typical price (ratio to today's) at the moment paths near the TP percentile hit their peak. */
  tpPriceRatio: number;
}

/** Value in SOL at price ratio r of liquidity sitting in fixed-price bins. */
export function binsValue(r: number, bins: PositionBin[]): number {
  let v = 0;
  for (const b of bins) v += r >= b.ratio ? b.liquiditySol : (b.liquiditySol * r) / b.ratio;
  return v;
}

/**
 * Simulates the next `windowMin` minutes: price as a random walk with recent 1m volatility plus
 * half the recent trend (capped at half a sigma a minute), fees for whichever of your bins price
 * is in, and the DLMM value change as price crosses your bins. Each path's peak PnL is kept; the TP
 * is the `percentile` of those peaks ("goes well but plausible"), the median is the cautious one.
 */
export function peakTp(i: PeakInputs & { slRatio?: number }): PeakTp | undefined {
  if (!(i.sigmaPerMin > 0) || !Number.isFinite(i.sigmaPerMin) || !i.bins.length) return undefined;
  const window = i.windowMin ?? 20;
  const pct = Math.min(99, Math.max(50, i.percentile ?? 75));
  const paths = i.paths ?? 2000;
  const lnStep = Math.log(1 + i.binStep / 10000);
  const cap = i.sigmaPerMin / 2;
  const mu = Math.max(-cap, Math.min(cap, (i.trendPerMin ?? 0) / 2));
  const fee = i.lpFeePct / 100;
  const v0 = binsValue(1, i.bins);
  if (v0 <= 0) return undefined;
  // Map each bin to its index in log-price space so a price can find "its" bin quickly.
  const byIndex = new Map<number, PositionBin>();
  for (const b of i.bins) byIndex.set(Math.round(Math.log(b.ratio) / lnStep), b);
  const rand = rng(i.seed ?? 7);
  const normal = () => Math.sqrt(-2 * Math.log(Math.max(rand(), 1e-12))) * Math.cos(2 * Math.PI * rand());
  const decay = (t: number) => (i.halfLifeMin ? Math.pow(0.5, t / i.halfLifeMin) : 1);
  const peaks: number[] = [];
  const peakRatio: number[] = [];
  let rebalances = 0;
  for (let p = 0; p < paths; p++) {
    let x = 0;
    let fees = 0;
    let peak = 0;
    // Follows-price mode: liquidity is centred at log price `c` and scaled by `scale` (value kept).
    let c = 0;
    let scale = 1;
    let atPeak = 1;
    for (let t = 0; t < window; t++) {
      x += mu + i.sigmaPerMin * normal();
      if (i.follow && Math.abs(x - c) / lnStep >= i.follow.triggerBins) {
        scale = (scale * binsValue(Math.exp(x - c), i.bins) * (1 - i.follow.costPct / 100)) / v0;
        c = x;
        rebalances++;
      }
      const bin = byIndex.get(Math.round((x - c) / lnStep));
      if (bin) fees += i.volumeSolPerMin * decay(t) * fee * bin.share * scale;
      const pnl = scale * binsValue(Math.exp(x - c), i.bins) + fees - v0;
      if (pnl > peak) {
        peak = pnl;
        atPeak = Math.exp(x);
      }
      // SL set in HawkFi: the path closes there.
      if (i.slRatio !== undefined && Math.exp(x) <= i.slRatio) break;
    }
    peaks.push(peak);
    peakRatio.push(atPeak);
  }
  // Price at the TP: median price-at-peak of the paths whose peak sits around the TP percentile.
  const order = peaks.map((_, k) => k).sort((a, b) => peaks[a] - peaks[b]);
  const centre = Math.floor((paths * Math.min(99, Math.max(50, i.percentile ?? 75))) / 100);
  const near = order.slice(Math.max(0, centre - Math.ceil(paths * 0.025)), Math.min(paths, centre + Math.ceil(paths * 0.025)) + 1).map((k) => peakRatio[k]).sort((a, b) => a - b);
  const tpPriceRatio = near.length ? near[Math.floor(near.length / 2)] : 1;
  peaks.sort((a, b) => a - b);
  const at = (q: number) => peaks[Math.min(paths - 1, Math.floor((paths * q) / 100))];
  const tp = at(pct);
  const med = at(50);
  return {
    valueSol: v0,
    tpGainSol: tp,
    tpGainPct: (tp / v0) * 100,
    medianGainSol: med,
    medianGainPct: (med / v0) * 100,
    pReach: peaks.filter((x) => x >= tp && tp > 0).length / paths,
    windowMin: window,
    percentile: pct,
    driftPctPerMin: (Math.exp(mu) - 1) * 100,
    rebalances: i.follow ? rebalances / paths : undefined,
    tpPriceRatio,
  };
}

/**
 * Describes a position's shape from its liquidity per bin (in bin order): how much sits in the
 * middle third of the range compared with an even spread, and how much is still SOL.
 */
export function describeShape(liquiditySol: number[], ratios: number[]): string {
  const n = liquiditySol.length;
  const total = liquiditySol.reduce((a, b) => a + b, 0);
  if (!n || total <= 0) return 'empty';
  const third = Math.max(1, Math.floor(n / 3));
  const mid = liquiditySol.slice(third, n - third).reduce((a, b) => a + b, 0) / total;
  const even = (n - 2 * third) / n;
  const kind = mid > even * 1.35 ? 'Curve-like (concentrated mid-range)' : mid < even * 0.75 ? 'Bid-Ask-like (heavier at the edges)' : 'Spot-like (fairly even)';
  // Bins at or below today's price hold SOL; above it they hold the token.
  const sol = liquiditySol.reduce((s, l, k) => s + (ratios[k] <= 1 ? l : 0), 0) / total;
  const side = sol > 0.95 ? 'all SOL' : sol < 0.05 ? 'all token' : `${Math.round(sol * 100)}% SOL / ${Math.round((1 - sol) * 100)}% token`;
  return `${kind}, ${side}, ${n} bins`;
}

/** The SOL-sided Pool check position as bins: `depositSol` over `bins` bins below the price. */
export function sidedBins(depositSol: number, bins: number, binStep: number, binLiquiditySol: number[], weights?: number[]): PositionBin[] {
  const step = 1 + binStep / 10000;
  const w = weights && weights.length === bins ? weights : new Array(bins).fill(1 / bins);
  return Array.from({ length: bins }, (_, k) => {
    const per = depositSol * w[k];
    return { ratio: Math.pow(step, -(k + 1)), liquiditySol: per, share: per / (per + Math.max(0, binLiquiditySol[k] ?? 0)) };
  });
}

/** One range width on a given horizon: what the simulation expects (fees in). */
export interface WidthRow {
  bins: number;
  /** How far price can fall before leaving the bottom of the range, %. */
  dropPct: number;
  expectedSol: number;
  expectedPct: number;
  feesSol: number;
  pProfit: number;
  minutesInRange: number;
  /** Your planned width. */
  mine: boolean;
}

/**
 * Several widths on the same horizon and the same price paths (same seed), so they compare fairly:
 * the best expected net is the width to suggest. `liquidity` covers the widest width (index 0 = the
 * bin just below the price); `weightsFor` gives the shape's weights for a width.
 */
export function widthSweep(base: Omit<SidedInputs, 'bins' | 'binLiquiditySol' | 'weights'>, liquidity: number[], weightsFor: (bins: number) => number[], widths: number[], mine: number): WidthRow[] {
  const rows: WidthRow[] = [];
  for (const bins of [...new Set([...widths, mine])].filter((b) => b >= 1 && b <= liquidity.length).sort((a, b) => a - b)) {
    const p = sidedPlan({ ...base, bins, binLiquiditySol: liquidity.slice(0, bins), weights: weightsFor(bins), seed: base.seed ?? 42 });
    if (!p) continue;
    rows.push({ bins, dropPct: p.rangeDropPct, expectedSol: p.expectedPnlSol, expectedPct: (p.expectedPnlSol / p.depositSol) * 100, feesSol: p.feesSol, pProfit: p.pProfit, minutesInRange: p.minutesInRange, mine: bins === mine });
  }
  return rows;
}

/** The width with the best expected net (ties: the narrower). */
export function bestWidth(rows: WidthRow[]): WidthRow | undefined {
  return rows.reduce<WidthRow | undefined>((b, r) => (!b || r.expectedSol > b.expectedSol + 1e-9 ? r : b), undefined);
}
