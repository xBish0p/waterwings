import { netResult, CHECKPOINTS, FEATURES, Features, PRIOR, Prediction, SCORE_HORIZONS, dueCheckpoint, examples, featurize, horizonsFor, predict, scoreOutcome, trackByHorizon, trackRecord, train } from './learn';

const zero = (): Features => Object.fromEntries(FEATURES.map((f) => [f, 0])) as Features;
const pred = (id: string, label: Prediction['label'], verdict = 'Watch', handScore = 50): Prediction => ({
  id, t: 1_800_000_000_000, key: 'k', pool: 'P', symbol: 'A-SOL', inRange: false, label, handScore,
  model: 'hand', features: zero(), verdict,
});

describe('learn', () => {
  it('encodes features into roughly [-1, 1]', () => {
    const x = featurize({ trend60: 1000, buySell1h: 0.0001, holders6h: -50, seriousRisk: true, inRange: false, higherLow: true });
    for (const f of FEATURES) {
      expect(x[f]).toBeGreaterThanOrEqual(-1);
      expect(x[f]).toBeLessThanOrEqual(1);
    }
    expect(x.trend1h).toBeCloseTo(1, 2);
    expect(x.higherLow).toBe(1);
  });

  it('starts at the prior and stays there with no data', () => {
    expect(train([])).toEqual({ bias: PRIOR.bias, weights: { ...PRIOR.weights } });
  });

  it('learns a signal that predicts recovery', () => {
    // Holder growth (holders6h) perfectly predicts recovery in this data; trend1h is noise.
    const ex = Array.from({ length: 200 }, (_, i) => {
      const x = zero();
      x.holders6h = i % 2 ? 0.8 : -0.8;
      x.trend1h = i % 3 ? 0.5 : -0.5;
      return { x, y: (i % 2 ? 1 : 0) as 0 | 1 };
    });
    const m = train(ex, PRIOR, { lr: 0.5, l2: 0.01, epochs: 400 });
    expect(m.weights.holders6h).toBeGreaterThan(PRIOR.weights.holders6h * 2);
    const up = zero();
    up.holders6h = 0.8;
    expect(predict(m, up)).toBeGreaterThan(0.8);
  });

  it('scores an outcome from candles', () => {
    const p = pred('a', 'Likely');
    const t0 = p.t / 1000;
    const candles = Array.from({ length: 95 }, (_, i) => {
      const t = t0 - 30 * 60 + i * 60;
      const close = t <= t0 ? 1 : 1 + (t - t0) / 3600 / 10; // +10% over the hour
      return { t, close, low: close * 0.99, volume: 10 };
    });
    const o = scoreOutcome(p, 60, candles, { recoverPct: 0, now: 0 })!;
    expect(o.returnPct).toBeCloseTo(10, 0);
    expect(o.recovered).toBeTrue();
    expect(o.maxDrawdownPct).toBeLessThan(0);
  });

  it('refuses to score without coverage of the horizon', () => {
    const p = pred('a', 'Likely');
    const t0 = p.t / 1000;
    expect(scoreOutcome(p, 60, [{ t: t0, close: 1, volume: 1 }], { recoverPct: 0, now: 0 })).toBeUndefined();
  });

  it('builds a track record per bucket', () => {
    const preds = [pred('a', 'Likely', 'Watch', 80), pred('b', 'Unlikely', 'Close', 20), pred('c', 'Unlikely', 'Close', 20)];
    const out = (id: string, h: number, ret: number) => ({ id, h, scoredAt: 0, returnPct: ret, maxDrawdownPct: 0, recovered: ret >= 0 });
    const outcomes = [out('a', 60, 5), out('a', 240, 8), out('b', 60, -5), out('b', 240, -9), out('c', 60, 2)];
    const r = trackRecord(preds, outcomes);
    const likely = r.buckets.find((b) => b.label === 'Likely')!;
    expect(likely.recovered4h).toBe(1);
    expect(r.closeCalls).toBe(2);
    expect(r.closeCorrect).toBe(1);
    expect(r.brier4h!).toBeCloseTo(((0.8 - 1) ** 2 + (0.2 - 0) ** 2) / 2, 5);
    expect(examples(preds, outcomes, 240).length).toBe(2);
  });
});

describe('dense checkpoints', () => {
  const start = 1_800_000_000_000;
  const min = 60_000;

  it('has 43 checkpoints from 5 minutes to 32 hours', () => {
    expect(CHECKPOINTS.length).toBe(43);
    expect(CHECKPOINTS.slice(0, 5)).toEqual([5, 10, 15, 30, 60]);
    expect(CHECKPOINTS).toContain(480);
    expect(CHECKPOINTS).toContain(540);
    expect(CHECKPOINTS.at(-1)).toBe(32 * 60);
  });

  it('records a snapshot only near a checkpoint, once', () => {
    expect(dueCheckpoint(start, start + 3 * min, new Set())).toBeUndefined();
    expect(dueCheckpoint(start, start + 5.5 * min, new Set())).toBe(5);
    expect(dueCheckpoint(start, start + 5.5 * min, new Set([5]))).toBeUndefined();
    // 9 minutes in: 5 passed long ago (spacing 5 -> tolerance 2.5), 10 not yet.
    expect(dueCheckpoint(start, start + 9 * min, new Set())).toBeUndefined();
    // Hourly stage: 9h checkpoint, 25 minutes late is still within half the spacing.
    expect(dueCheckpoint(start, start + (540 + 25) * min, new Set())).toBe(540);
    expect(dueCheckpoint(start, start + (540 + 35) * min, new Set())).toBeUndefined();
  });

  it('scores an episode start at every checkpoint and a snapshot at the track-record horizons', () => {
    const base = pred('a', 'Likely');
    expect(horizonsFor({ ...base, episodeStart: true })).toContain(5);
    expect(horizonsFor({ ...base, episodeStart: true })).toContain(1440);
    expect(horizonsFor({ ...base, kind: 'check' })).toContain(1920);
    expect(horizonsFor(base)).toEqual(SCORE_HORIZONS);
  });

  it('back-fills a long horizon from 30-minute candles', () => {
    const p = pred('a', 'Likely');
    const t0 = p.t / 1000;
    const candles = Array.from({ length: 40 }, (_, i) => ({ t: t0 - 1800 + i * 1800, close: 1 + i * 0.01, low: 1, volume: 5 }));
    const o = scoreOutcome(p, 480, candles, { recoverPct: 0, now: 0, resSec: 1800 })!;
    expect(o).toBeDefined();
    expect(o.returnPct).toBeGreaterThan(0);
    // Without the coarser tolerance the 30m candles would not bracket the start closely enough.
    expect(scoreOutcome(p, 480, candles.map((c) => ({ ...c, t: c.t + 900 })), { recoverPct: 0, now: 0 })).toBeUndefined();
  });

  it('builds the track record by horizon', () => {
    const preds = [pred('a', 'Likely'), pred('b', 'Unlikely')];
    const out = (id: string, h: number, ret: number) => ({ id, h, scoredAt: 0, returnPct: ret, maxDrawdownPct: 0, recovered: ret >= 0 });
    const rows = trackByHorizon(preds, [out('a', 15, 2), out('a', 60, -1), out('b', 15, -3)]);
    const likely = rows.find((r) => r.label === 'Likely')!;
    expect(likely.cells.find((c) => c.h === 15)).toEqual({ h: 15, count: 1, recovered: 1 });
    expect(likely.cells.find((c) => c.h === 60)).toEqual({ h: 60, count: 1, recovered: 0 });
    expect(rows.find((r) => r.label === 'Unlikely')!.cells[0].recovered).toBe(0);
  });
});

describe('time in position', () => {
  it('feeds age into learning on a 0-1 scale', () => {
    const at = (ageMin?: number) => featurize({ seriousRisk: false, inRange: true, ageMin }).ageInPool;
    expect(at(undefined)).toBe(0);
    expect(at(0)).toBe(0);
    expect(at(60)).toBeCloseTo(Math.tanh(0.5), 6);
    expect(at(600)).toBeGreaterThan(0.99);
  });
});

describe('fee-inclusive outcomes', () => {
  // 30 SOL-only bins below the price (offsets -1..-30), 0.03 SOL each, 10% of each bin.
  const m = { bins: Array.from({ length: 30 }, (_, k) => [-(k + 1), 0.03, 0.1] as [number, number, number]), binStep: 100, lpFeePct: 1, solUsd: 100 };

  it('counts fees only while price trades inside the bins', () => {
    const above = netResult(m, [{ close: 1, volume: 0 }, ...Array.from({ length: 10 }, () => ({ close: 1.05, volume: 10_000 }))])!;
    expect(above.feesSol).toBe(0);
    const inside = netResult(m, [{ close: 1, volume: 0 }, ...Array.from({ length: 10 }, () => ({ close: 0.95, volume: 10_000 }))])!;
    expect(inside.feesSol).toBeGreaterThan(0);
  });

  it('can be up net while price is down', () => {
    // Price dips 3% and chops there on heavy volume: small conversion loss, big fees.
    const r = netResult(m, [{ close: 1, volume: 0 }, ...Array.from({ length: 30 }, (_, i) => ({ close: i % 2 ? 0.97 : 0.975, volume: 50_000 }))])!;
    expect(r.netSol).toBeGreaterThan(0);
  });

  it('judges recovered on net when the bins are known', () => {
    const p = { ...pred('a', 'Likely'), pos: m };
    const t0 = p.t / 1000;
    const candles = [{ t: t0, close: 1, low: 1, volume: 0 }, ...Array.from({ length: 20 }, (_, i) => ({ t: t0 + (i + 1) * 300, close: 0.97, low: 0.97, volume: 50_000 }))];
    const o = scoreOutcome(p, 60, candles, { recoverPct: 0, now: 0, resSec: 300, pos: m })!;
    expect(o.basis).toBe('net');
    expect(o.priceRecovered).toBeFalse();
    expect(o.recovered).toBeTrue();
    expect(o.feesSol!).toBeGreaterThan(0);
  });
});
