/**
 * Liquidity shapes for an open position or a planned one: which shape the position has now (from
 * its on-chain liquidity per bin), and how each shape would do over the same range and value.
 *
 * Every shape is run through the SAME simulated price paths (common random numbers), so the
 * differences come from where the liquidity sits, not from luck. Scenarios are shown separately:
 * chop (no drift), a 30% dip then half of it won back, a 30% pump, and the general hold (today's
 * trend). HawkFi's reshaping (liquidity re-centred on the price as it moves) is approximated by
 * re-centring after a few bins of movement, at a small cost.
 */

export type ShapeName = 'Curve' | 'Spot' | 'Bid-Ask' | 'Hybrid';
export const SHAPES: ShapeName[] = ['Curve', 'Spot', 'Bid-Ask', 'Hybrid'];

/**
 * Weights (sum 1) over bins by their distance from the price (0 = nearest). Curve is heaviest near
 * the price, Bid-Ask at the far edges, Spot even, Hybrid half Spot and half Bid-Ask (like HawkFi's
 * Precision Hybrid).
 */
export function weightsByDistance(shape: ShapeName, distances: number[]): number[] {
  const maxD = Math.max(0, ...distances);
  const raw = distances.map((d) => {
    const spot = 1;
    const curve = maxD + 1 - d;
    const bidAsk = d + 1;
    return shape === 'Spot' ? spot : shape === 'Curve' ? curve : shape === 'Bid-Ask' ? bidAsk : 0;
  });
  if (shape === 'Hybrid') {
    const spot = weightsByDistance('Spot', distances);
    const ba = weightsByDistance('Bid-Ask', distances);
    return spot.map((s, i) => 0.5 * s + 0.5 * ba[i]);
  }
  const total = raw.reduce((a, b) => a + b, 0) || 1;
  return raw.map((x) => x / total);
}

/** Bin distances from the price for bins at these price ratios (1 = today's price). */
export function distancesOf(ratios: number[], binStep: number): number[] {
  const ln = Math.log(1 + binStep / 10000);
  return ratios.map((r) => Math.max(0, Math.round(Math.abs(Math.log(r)) / ln) - 1));
}

/** The closest shape to a liquidity distribution, and how close (100% = exact). */
export function classifyShape(liquidity: number[], ratios: number[], binStep: number): { shape: ShapeName; matchPct: number; scores: Record<ShapeName, number> } {
  const total = liquidity.reduce((a, b) => a + b, 0) || 1;
  const p = liquidity.map((x) => x / total);
  const d = distancesOf(ratios, binStep);
  const scores = {} as Record<ShapeName, number>;
  for (const s of SHAPES) {
    const w = weightsByDistance(s, d);
    // 1 − total variation distance between the two distributions.
    scores[s] = (1 - 0.5 * p.reduce((sum, x, i) => sum + Math.abs(x - w[i]), 0)) * 100;
  }
  const shape = SHAPES.reduce((a, b) => (scores[b] > scores[a] ? b : a));
  return { shape, matchPct: scores[shape], scores };
}

export interface ShapeInputs {
  /** Bins of the range: price ratio of each to today's price (below 1 = SOL side, above = token side). */
  ratios: number[];
  binStep: number;
  /** Other LPs' liquidity in each bin, SOL. */
  othersSol: number[];
  /** Position value now, SOL. */
  valueSol: number;
  volumeSolPerMin: number;
  halfLifeMin?: number;
  lpFeePct: number;
  sigmaPerMin: number;
  /** Today's drift, log per minute (general scenario only). */
  trendPerMin?: number;
  horizonMin: number;
  /** SL as a price ratio; paths close there when set. */
  slRatio?: number;
  /** HawkFi reshaping: re-centre after this many bins of movement, at this cost (% of value). */
  follow?: { triggerBins: number; costPct: number };
  paths?: number;
  seed?: number;
}

export type Scenario = 'general' | 'chop' | 'dip' | 'pump';
export const SCENARIOS: Scenario[] = ['general', 'chop', 'dip', 'pump'];
export const SCENARIO_LABEL: Record<Scenario, string> = {
  general: 'Hold (today’s trend)',
  chop: 'Chop',
  dip: 'Dip −30%, half back',
  pump: 'Pump +30%',
};

export interface ShapeResult {
  shape: ShapeName;
  /** Per scenario: average fees and net result (value change + fees), % of value; chance net > 0. */
  byScenario: Record<Scenario, { feesPct: number; netPct: number; pProfit: number }>;
  /** Position value change if price falls to the SL, before fees, %. */
  atSlPct?: number;
}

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

/** Value of a bin holding `m` SOL-worth today at price ratio `r`, when price is at `x`. */
const binValue = (m: number, r: number, x: number) => (r <= 1 ? m * Math.min(1, x / r) : m * Math.min(x, r));

/** Log-price path of the scenario's deterministic part at minute t (on top of the shared noise). */
function drift(sc: Scenario, t: number, horizon: number, trendPerMin: number): number {
  if (sc === 'general') return trendPerMin * t;
  if (sc === 'chop') return 0;
  const third = horizon / 3;
  if (sc === 'pump') return Math.log(1.3) * Math.min(1, t / third);
  // Dip: down 30% over the first third, then half of the drop won back by the end.
  const low = Math.log(0.7);
  const end = Math.log(0.85);
  return t <= third ? (low * t) / third : low + ((end - low) * (t - third)) / (horizon - third);
}

/** Simulates every shape over the same paths and scenarios. */
export function compareShapes(i: ShapeInputs): ShapeResult[] | undefined {
  if (!(i.sigmaPerMin > 0) || !i.ratios.length || i.valueSol <= 0) return undefined;
  const paths = i.paths ?? 200;
  const stepMin = 2;
  const steps = Math.max(1, Math.round(i.horizonMin / stepMin));
  const lnStep = Math.log(1 + i.binStep / 10000);
  const fee = i.lpFeePct / 100;
  const d = distancesOf(i.ratios, i.binStep);
  const rand = rng(i.seed ?? 11);
  const normal = () => Math.sqrt(-2 * Math.log(Math.max(rand(), 1e-12))) * Math.cos(2 * Math.PI * rand());
  // Shared noise: one series per path, reused for every shape and scenario.
  const noise = Array.from({ length: paths }, () => {
    let w = 0;
    return Array.from({ length: steps }, () => (w += i.sigmaPerMin * Math.sqrt(stepMin) * normal()));
  });
  const decay = (t: number) => (i.halfLifeMin ? Math.pow(0.5, t / i.halfLifeMin) : 1);
  // Bin index (in log-price units) of each bin, to find the bin the price is in.
  const idx = i.ratios.map((r) => Math.round(Math.log(r) / lnStep));
  const lnSl = i.slRatio !== undefined ? Math.log(i.slRatio) : -Infinity;

  return SHAPES.map((shape) => {
    const w = weightsByDistance(shape, d);
    const m = w.map((x) => x * i.valueSol);
    const share = m.map((x, k) => x / (x + Math.max(0, i.othersSol[k] ?? 0)));
    const value = (x: number) => m.reduce((s, mk, k) => s + binValue(mk, i.ratios[k], x), 0);
    const byIdx = new Map(idx.map((b, k) => [b, k]));
    const byScenario = {} as ShapeResult['byScenario'];
    for (const sc of SCENARIOS) {
      let fees = 0;
      let net = 0;
      let wins = 0;
      for (let p = 0; p < paths; p++) {
        let pf = 0;
        let scale = 1;
        let c = 0;
        let x = 0;
        for (let s = 0; s < steps; s++) {
          const t = (s + 1) * stepMin;
          x = drift(sc, t, i.horizonMin, i.trendPerMin ?? 0) + noise[p][s];
          if (x <= lnSl) {
            x = lnSl;
            break;
          }
          if (i.follow && Math.abs(x - c) / lnStep >= i.follow.triggerBins) {
            scale = (scale * value(Math.exp(x - c)) * (1 - i.follow.costPct / 100)) / i.valueSol;
            c = x;
          }
          const k = byIdx.get(Math.round((x - c) / lnStep));
          if (k !== undefined) pf += i.volumeSolPerMin * stepMin * decay(t) * fee * share[k] * scale;
        }
        const end = scale * value(Math.exp(x - c));
        const n = end + pf - i.valueSol;
        fees += pf;
        net += n;
        if (n > 0) wins++;
      }
      byScenario[sc] = { feesPct: (fees / paths / i.valueSol) * 100, netPct: (net / paths / i.valueSol) * 100, pProfit: wins / paths };
    }
    const atSlPct = i.slRatio !== undefined ? ((value(i.slRatio) - i.valueSol) / i.valueSol) * 100 : undefined;
    return { shape, byScenario, atSlPct };
  });
}

export interface ShapeAdvice {
  current?: ShapeName;
  best: ShapeName;
  switchTo?: ShapeName;
  text: string;
}

/**
 * Suggest a switch only when the best shape beats the current one in the general hold by more than
 * the cost of closing and reopening, and isn't worse in the dip scenario.
 */
export function shapeAdvice(results: ShapeResult[], current: ShapeName | undefined, switchCostPct: number): ShapeAdvice {
  const g = (s: ShapeName) => results.find((r) => r.shape === s)!.byScenario;
  const best = results.reduce((a, b) => (b.byScenario.general.netPct > a.byScenario.general.netPct ? b : a)).shape;
  if (!current) return { best, text: `Best over today's hold: ${best}.` };
  if (best === current) return { current, best, text: `Keep ${current}: it's the best of the four for today's hold.` };
  const gain = g(best).general.netPct - g(current).general.netPct;
  const dipOk = g(best).dip.netPct >= g(current).dip.netPct;
  if (gain > switchCostPct && dipOk) {
    return { current, best, switchTo: best, text: `Consider ${best}: about ${gain.toFixed(1)}% better over the hold than ${current}, more than the ~${switchCostPct}% cost of closing and reopening, and no worse in a dip.` };
  }
  const why = gain <= switchCostPct ? `${best} is only ${gain.toFixed(1)}% better, less than the ~${switchCostPct}% cost of switching` : `${best} does worse than ${current} in a dip`;
  return { current, best, text: `Keep ${current}: ${why}.` };
}

/**
 * The short shape note next to the current shape on a closed card, from shapeAdvice: "→ Hybrid"
 * (amber) when a switch clears the cost, "✓ best" when the current shape is already the best of the
 * four, "keep" when a better one doesn't pay for the switch, or the best shape when the current one
 * couldn't be classified. The full advice is the tooltip.
 */
export function shapeNote(advice: ShapeAdvice): { text: string; tone: 'switch' | 'keep'; title: string } {
  if (advice.switchTo) return { text: `→ ${advice.switchTo}`, tone: 'switch', title: advice.text };
  if (advice.current && advice.best === advice.current) return { text: '✓ best', tone: 'keep', title: advice.text };
  if (advice.current) return { text: 'keep', tone: 'keep', title: advice.text };
  return { text: `best: ${advice.best}`, tone: 'keep', title: advice.text };
}
