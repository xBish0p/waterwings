import { bestWidth, binsStopRatio, binsValue, describeShape, peakTp, shapeWeights, sidedBins, sidedPlan, sidedValue, suggestedSl, widthSweep } from './sided';

const base = {
  depositSol: 1,
  bins: 60,
  binStep: 100,
  binLiquiditySol: new Array(60).fill(1),
  volumeSolPerMin: 10,
  lpFeePct: 1,
  sigmaPerMin: 0.01,
  horizonMin: 240,
};

describe('SOL-sided plan', () => {
  it('keeps full SOL value above the range and converts below it', () => {
    const ratio = (k: number) => Math.pow(1.01, -(k + 1));
    expect(sidedValue(1.5, 1 / 30, ratio, 30)).toBeCloseTo(1, 10);
    // Far below the range every bin's SOL became the token, now worth a fraction of what was paid.
    expect(sidedValue(0.1, 1 / 30, ratio, 30)).toBeLessThan(0.15);
  });

  it('covers the right price drop for 60 bins at 1%', () => {
    // From mid active bin down through 60 bins: 60.5 steps.
    expect(sidedPlan(base)!.rangeDropPct).toBeCloseTo((1 - Math.pow(1.01, -60.5)) * 100, 6);
  });

  it('shares fees by the liquidity in your bins, not pool TVL', () => {
    // 1/60 SOL per bin against 1 SOL already there: about 1.6% of each bin.
    const p = sidedPlan(base)!;
    expect(p.avgSharePct).toBeCloseTo(((1 / 60) / (1 / 60 + 1)) * 100, 6);
    const empty = sidedPlan({ ...base, binLiquiditySol: new Array(60).fill(0) })!;
    expect(empty.avgSharePct).toBeCloseTo(100, 6);
  });

  it('refuses to simulate when volatility is unknown or zero', () => {
    expect(sidedPlan({ ...base, sigmaPerMin: 0 })).toBeUndefined();
    expect(sidedPlan({ ...base, sigmaPerMin: NaN })).toBeUndefined();
  });

  it('spends time in range and earns fees when price moves', () => {
    const p = sidedPlan({ ...base, paths: 400 })!;
    expect(p.minutesInRange).toBeGreaterThan(30);
    expect(p.minutesInRange).toBeLessThan(240);
    expect(p.feesSol).toBeGreaterThan(0);
    expect(p.slPct).toBeLessThan(0);
  });

  it('puts the SL 5% under the range bottom, not at a nearby swing low', () => {
    const p = sidedPlan({ ...base, paths: 200, supportRatio: 0.9, supportFrom: 'swing low 2h ago' })!;
    const bottom = Math.pow(1.01, -60.5);
    expect(p.slPriceRatio).toBeCloseTo(Math.min(bottom * 0.95, Math.exp(-2 * base.sigmaPerMin * Math.sqrt(60))), 9);
    expect(p.slBasis).toContain('range bottom');
    const ratio = (k: number) => Math.pow(1.01, -(k + 1));
    expect(p.slPct).toBeCloseTo((sidedValue(p.slPriceRatio, 1 / 60, ratio, 60) - 1) * 100, 6);
  });

  it('never puts the SL inside an hour of normal price noise', () => {
    const s = suggestedSl(0.9, 0.02, 5);
    expect(s.ratio).toBeCloseTo(Math.exp(-2 * 0.02 * Math.sqrt(60)), 9);
    expect(s.basis).toContain('price noise');
    expect(suggestedSl(0.7, 0.001, 5).ratio).toBeCloseTo(0.665, 9);
  });

  it('closes paths at the SL when one is set, which cuts the worst outcomes', () => {
    const withSl = sidedPlan({ ...base, paths: 400, slExit: true })!;
    const without = sidedPlan({ ...base, paths: 400, slExit: false })!;
    expect(withSl.ilSol).toBeLessThanOrEqual(without.ilSol + 1e-9);
  });

  it('is deterministic for a given seed', () => {
    expect(sidedPlan({ ...base, paths: 300 })!.expectedPnlSol).toBe(sidedPlan({ ...base, paths: 300 })!.expectedPnlSol);
  });
});

describe('20-minute TP', () => {
  const bins = sidedBins(1, 60, 100, new Array(60).fill(1));
  const base = { bins, binStep: 100, volumeSolPerMin: 10, lpFeePct: 1, sigmaPerMin: 0.01, paths: 600 };

  it('values bins at their own prices', () => {
    // All SOL above the range: worth the deposit at today's price.
    expect(binsValue(1, bins)).toBeCloseTo(1, 10);
    expect(binsValue(0.5, bins)).toBeLessThan(1);
  });

  it('gives a TP above the cautious median, both from now', () => {
    const t = peakTp(base)!;
    expect(t.valueSol).toBeCloseTo(1, 10);
    expect(t.tpGainSol).toBeGreaterThanOrEqual(t.medianGainSol);
    expect(t.windowMin).toBe(20);
    expect(t.percentile).toBe(75);
    expect(t.pReach).toBeLessThanOrEqual(0.26);
  });

  it('aims higher with a higher percentile and with an uptrend', () => {
    // A position that holds the token (bins above price) gains when price rises.
    const tokenBins = Array.from({ length: 30 }, (_, k) => ({ ratio: Math.pow(1.01, k + 1), liquiditySol: 1 / 30, share: 0.1 }));
    const flat = peakTp({ ...base, bins: tokenBins })!;
    expect(peakTp({ ...base, bins: tokenBins, percentile: 90 })!.tpGainSol).toBeGreaterThan(flat.tpGainSol);
    expect(peakTp({ ...base, bins: tokenBins, trendPerMin: 0.004 })!.tpGainSol).toBeGreaterThan(flat.tpGainSol);
  });

  it('damps and caps the trend at half a sigma a minute', () => {
    const t = peakTp({ ...base, trendPerMin: 1 })!;
    expect(t.driftPctPerMin).toBeCloseTo((Math.exp(0.005) - 1) * 100, 6);
  });

  it('refuses without volatility', () => {
    expect(peakTp({ ...base, sigmaPerMin: 0 })).toBeUndefined();
  });
});

describe('shapes', () => {
  it('weights Spot evenly, Curve near the price, Bid-Ask far from it', () => {
    const spot = shapeWeights('Spot', 30);
    const curve = shapeWeights('Curve', 30);
    const bidAsk = shapeWeights('Bid-Ask', 30);
    for (const w of [spot, curve, bidAsk]) expect(w.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10);
    expect(curve[0]).toBeGreaterThan(spot[0]);
    expect(bidAsk[0]).toBeLessThan(spot[0]);
    expect(bidAsk[29]).toBeGreaterThan(curve[29]);
  });

  it('earns more fees near the price with Curve than Bid-Ask', () => {
    const liq = new Array(30).fill(1);
    const run = (shape: 'Curve' | 'Bid-Ask') =>
      sidedPlan({ depositSol: 1, bins: 30, binStep: 100, binLiquiditySol: liq, volumeSolPerMin: 10, lpFeePct: 1, sigmaPerMin: 0.004, horizonMin: 120, paths: 300, weights: shapeWeights(shape, 30) })!;
    expect(run('Curve').feesSol).toBeGreaterThan(run('Bid-Ask').feesSol);
  });

  it('describes a position shape from its bins', () => {
    const ratios = Array.from({ length: 30 }, (_, k) => Math.pow(1.01, k - 15));
    const curve = Array.from({ length: 30 }, (_, k) => 15 - Math.abs(k - 15) + 1);
    expect(describeShape(curve, ratios)).toContain('Curve-like');
    const edges = Array.from({ length: 30 }, (_, k) => Math.abs(k - 15) + 1);
    expect(describeShape(edges, ratios)).toContain('Bid-Ask-like');
    expect(describeShape(new Array(30).fill(1), ratios)).toContain('Spot-like');
    expect(describeShape(new Array(30).fill(1), ratios.map(() => 0.5))).toContain('all SOL');
  });

  it('re-centres in follows-price mode and keeps earning when price runs away', () => {
    // A tight 10-bin curve around the price, half the pool's liquidity in each bin.
    const bins = Array.from({ length: 11 }, (_, k) => ({ ratio: Math.pow(1.01, k - 5), liquiditySol: 0.1, share: 0.5 }));
    const base = { bins, binStep: 100, volumeSolPerMin: 5, lpFeePct: 1, sigmaPerMin: 0.02, windowMin: 20, paths: 400 };
    const fixed = peakTp(base)!;
    const follows = peakTp({ ...base, follow: { triggerBins: 5, costPct: 0.1 } })!;
    expect(follows.rebalances!).toBeGreaterThan(0);
    expect(fixed.rebalances).toBeUndefined();
    expect(follows.medianGainSol).toBeGreaterThan(fixed.medianGainSol);
  });
});

describe('headline numbers', () => {
  const base = { depositSol: 1, bins: 30, binStep: 100, binLiquiditySol: new Array(30).fill(1), volumeSolPerMin: 10, lpFeePct: 1, sigmaPerMin: 0.01, horizonMin: 240, paths: 400 };

  it('holds until volume fades or price leaves the range, whichever is first', () => {
    const p = sidedPlan(base)!;
    expect(p.holdP25).toBeLessThanOrEqual(p.holdP75);
    expect(p.holdP75).toBeLessThanOrEqual(240);
    const fading = sidedPlan({ ...base, fadeMin: 30 })!;
    expect(fading.holdP75).toBeLessThanOrEqual(30);
  });

  it('puts the SL price below today when there is a drop to protect against', () => {
    expect(sidedPlan(base)!.slPriceRatio).toBeLessThan(1);
  });

  it('reports the price where the TP is typically hit', () => {
    // Token-holding bins above the price gain when price rises, so the TP is hit above today's price.
    const bins = Array.from({ length: 30 }, (_, k) => ({ ratio: Math.pow(1.01, k + 1), liquiditySol: 1 / 30, share: 0.1 }));
    const t = peakTp({ bins, binStep: 100, volumeSolPerMin: 1, lpFeePct: 1, sigmaPerMin: 0.01, paths: 400 })!;
    expect(t.tpPriceRatio).toBeGreaterThan(1);
  });

  it('can floor the SL with a calmer noise than the paths use', () => {
    const base = { depositSol: 1, bins: 30, binStep: 100, binLiquiditySol: new Array(30).fill(5), volumeSolPerMin: 1, lpFeePct: 1, sigmaPerMin: 0.05, horizonMin: 60, paths: 200 };
    const spiky = sidedPlan(base)!;
    const calm = sidedPlan({ ...base, slSigmaPerMin: 0.005, slNoiseWindow: "the median hour's (last 6h)" })!;
    expect(calm.slPriceRatio).toBeGreaterThan(spiky.slPriceRatio);
    expect(calm.slBasis).toContain('range bottom');
  });
});

describe('range widths compared', () => {
  const { bins: _b, binLiquiditySol: _l, ...rest } = base as any;
  const liquidity = new Array(300).fill(1);
  it('compares widths on the same paths, marks yours and picks the best expected net', () => {
    const rows = widthSweep({ ...rest, paths: 200 }, liquidity, (b) => shapeWeights('Spot', b), [10, 50, 100], 33);
    expect(rows.map((r) => r.bins)).toEqual([10, 33, 50, 100]);
    expect(rows.filter((r) => r.mine).map((r) => r.bins)).toEqual([33]);
    const best = bestWidth(rows)!;
    expect(rows.every((r) => r.expectedSol <= best.expectedSol)).toBeTrue();
    // Your width matches a plain simulation of it on the same seed.
    const one = sidedPlan({ ...rest, paths: 200, bins: 33, binLiquiditySol: liquidity.slice(0, 33), weights: shapeWeights('Spot', 33) })!;
    expect(rows[1].expectedSol).toBeCloseTo(one.expectedPnlSol, 9);
  });
  it('skips widths wider than the liquidity read', () => {
    expect(widthSweep({ ...rest, paths: 50 }, liquidity.slice(0, 60), (b) => shapeWeights('Spot', b), [10, 100], 60).map((r) => r.bins)).toEqual([10, 60]);
  });
});

describe('your stop in the simulation', () => {
  it('puts the SL where the position is your stop down, and keeps the noise as a note', () => {
    const p = sidedPlan({ ...base, paths: 200, stopPct: 8 })!;
    expect(p.slPct).toBeCloseTo(-8, 1);
    expect(p.stopPct).toBe(8);
    expect(p.slBasis).toContain('your stop');
    expect(p.noiseSwingPct).toBeGreaterThan(0);
    const v = sidedPlan({ ...base, paths: 200 })!;
    expect(v.stopPct).toBeUndefined();
  });
});

describe('your stop on a held position', () => {
  it('finds the price where the bins are your stop down', () => {
    const bins = sidedBins(1, 40, 100, new Array(40).fill(0));
    const r = binsStopRatio(8, bins);
    expect(binsValue(r, bins) / binsValue(1, bins)).toBeCloseTo(0.92, 3);
    expect(r).toBeLessThan(1);
  });
});
