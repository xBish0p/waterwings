import { firmAllowed, moveBins, rerangeCall, rerangeCompare, rerangeRecord, scoreRerange, RerangeEntry } from './rerange';
import { netResult, PosModel } from './learn';
import { PositionBin, binsValue } from './sided';

const STEP = 100; // bin step, bp
const r = (k: number) => Math.pow(1 + STEP / 10000, k);
/** All token, 10 bins starting `gap` bins above the price (the price fell below the range). */
const outBelow = (gap: number): PositionBin[] => Array.from({ length: 10 }, (_, k) => ({ ratio: r(gap + k), liquiditySol: 0.1 * r(gap + k), share: 0.2 }));
const base = { binStep: STEP, lpFeePct: 1, paths: 600, horizons: [60, 240] };

describe('moveBins', () => {
  it('moves the same value (less the cost) to the active bin outwards, keeping the profile', () => {
    const stay = outBelow(30);
    const move = moveBins(stay, STEP, 1, () => 0.4);
    expect(move.length).toBe(stay.length);
    expect(Math.round(Math.log(move[0].ratio) / Math.log(r(1)))).toBe(0);
    expect(Math.round(Math.log(move[1].ratio) / Math.log(r(1)))).toBe(1);
    expect(binsValue(1, move)).toBeCloseTo(binsValue(1, stay) * 0.99, 6);
    expect(move[0].share).toBeCloseTo(move[0].liquiditySol / (move[0].liquiditySol + 0.4), 6);
  });

  it('puts SOL below the price when the price ran above the range', () => {
    const stay: PositionBin[] = Array.from({ length: 5 }, (_, k) => ({ ratio: r(-20 - k), liquiditySol: 0.2, share: 0.5 }));
    const move = moveBins(stay, STEP, 0, () => 0);
    expect(move.every((b) => b.ratio <= 1)).toBeTrue();
    expect(binsValue(1, move)).toBeCloseTo(1, 6);
  });
});

describe('rerangeCompare', () => {
  it('favours moving when volume is high and the old range is far away', () => {
    const stay = outBelow(60);
    const res = rerangeCompare({ ...base, stay, move: moveBins(stay, STEP, 0.1, () => 0.5), volumeSolPerMin: 20, sigmaPerMin: 0.003 })!;
    const at4h = res.at.find((a) => a.horizonMin === 240)!;
    expect(at4h.stay.pReenter).toBeLessThan(0.05);
    expect(at4h.move.feesSol).toBeGreaterThan(at4h.stay.feesSol);
    expect(at4h.diffSol).toBeGreaterThan(0);
    expect(rerangeCall(at4h, res.valueSol, 2)).toBe('Move');
  });

  it('favours staying with no volume, a close range and a strong uptrend', () => {
    const stay = outBelow(2);
    const res = rerangeCompare({ ...base, stay, move: moveBins(stay, STEP, 1, () => 0), volumeSolPerMin: 0, sigmaPerMin: 0.004, trendPerMin: 0.004 })!;
    const at4h = res.at.find((a) => a.horizonMin === 240)!;
    expect(at4h.stay.pReenter).toBeGreaterThan(0.9);
    expect(at4h.diffSol).toBeLessThan(0);
    expect(rerangeCall(at4h, res.valueSol, 2)).toBe('Stay');
  });

  it('runs both options on the same paths (same seed, same answer)', () => {
    const stay = outBelow(10);
    const i = { ...base, stay, move: moveBins(stay, STEP, 0.1, () => 1), volumeSolPerMin: 5, sigmaPerMin: 0.005 };
    expect(rerangeCompare(i)).toEqual(rerangeCompare(i));
  });
});

describe('rerangeCall', () => {
  const at = (diffSol: number, pMoveWins: number) => ({ horizonMin: 240, stay: { netSol: 0, feesSol: 0, pReenter: 0 }, move: { netSol: 0, feesSol: 0 }, diffSol, pMoveWins, recoveryGivenUpSol: 0 });
  it('is too close to call under the margin, or without a clear majority of paths', () => {
    expect(rerangeCall(at(0.015, 0.9), 1, 2)).toBe('Too close to call');
    expect(rerangeCall(at(0.05, 0.55), 1, 2)).toBe('Too close to call');
    expect(rerangeCall(at(0.05, 0.7), 1, 2)).toBe('Move');
    expect(rerangeCall(at(-0.05, 0.3), 1, 2)).toBe('Stay');
  });
});

describe('scoring', () => {
  const step = r(1);
  const model = (bins: PositionBin[]): PosModel => ({ bins: bins.map((b) => [Math.round(Math.log(b.ratio) / Math.log(step)), b.liquiditySol, b.share]), binStep: STEP, lpFeePct: 1, solUsd: 100 });
  const stay = outBelow(30);
  const move = moveBins(stay, STEP, 0, () => 0.5);
  const entry = (id: string, key: string, lean: 'Stay' | 'Move'): RerangeEntry => ({
    id, t: 0, key, pool: 'P', symbol: 'A-SOL', stay: model(stay), move: model(move), valueSol: 1, reenterPct: 35, moveFeesPerHourSol: 0.01,
    calls: [{ horizonMin: 240, call: 'Too close to call', lean, diffSol: 0, pMoveWins: 0.5, stayNetSol: 0, moveNetSol: 0, pReenter: 0 }],
  });
  // Flat price with heavy volume: the moved range earns fees, the old one nothing.
  const flat = Array.from({ length: 49 }, () => ({ close: 1, volume: 100_000 }));

  it('scores what each option really returned on real candles', () => {
    const o = scoreRerange(entry('a', 'k1', 'Move'), 240, flat, 1, netResult)!;
    expect(o.moveNetSol).toBeGreaterThan(o.stayNetSol);
    expect(o.better).toBe('Move');
    expect(o.leanRight).toBeTrue();
    expect(scoreRerange(entry('b', 'k1', 'Stay'), 240, flat, 1, netResult)!.leanRight).toBeFalse();
  });

  it('keeps firm calls off until 30 scored over 10 positions are right at least 60% of the time', () => {
    const entries = Array.from({ length: 30 }, (_, k) => entry(`e${k}`, `k${k % 10}`, 'Move'));
    const outcomes = entries.map((e, k) => ({ id: e.id, horizonMin: 240, scoredAt: 1, stayNetSol: 0, moveNetSol: 0, better: 'Move' as const, leanRight: k < 20 }));
    const rec = rerangeRecord(entries, outcomes);
    expect(rec).toEqual(jasmine.objectContaining({ scored: 30, right: 20, positions: 10 }));
    expect(firmAllowed(rec)).toBeTrue();
    expect(firmAllowed(rerangeRecord(entries.slice(0, 29), outcomes))).toBeFalse();
    expect(firmAllowed({ scored: 30, right: 17, positions: 10 })).toBeFalse();
  });
});
