/**
 * Re-range or wait: for a position that's fully out of range, compares staying put (waiting for
 * price to come back into the old bins) with moving the same value to bins next to the price now,
 * on the same simulated price paths, fee-inclusive, with the SL applied. Also scores past
 * suggestions against what really happened. Pure: every input is passed in.
 *
 * Model, in short:
 * - Price: a random walk per minute with recent 1m volatility and half the recent trend (capped at
 *   half a sigma a minute), as for the TP.
 * - Value: DLMM bins (binsValue): a bin above the price holds the token, at or below holds SOL.
 * - Fees: volume per minute (decaying with the fitted half-life) × LP fee × your share of the bin
 *   the price is in, only while it's in one of your bins.
 * - Move: swapless, as HawkFi re-ranges: what you hold (all token below the range, all SOL above it)
 *   goes into the same number of bins with the same profile, starting at the active bin and going
 *   out on the side that holding sits on, less a re-range cost. Neither option follows price
 *   afterwards.
 * - SL: a price level; a path that reaches it closes both options there.
 */
import { PositionBin, binsValue } from './sided';
import type { PosModel } from './learn';

export interface RerangeInputs {
  /** The position as it is: bins relative to today's price (all on one side of it). */
  stay: PositionBin[];
  /** The moved position (see moveBins). */
  move: PositionBin[];
  binStep: number;
  volumeSolPerMin: number;
  halfLifeMin?: number;
  lpFeePct: number;
  sigmaPerMin: number;
  trendPerMin?: number;
  /** SL price as a ratio to today's price, when set. */
  slRatio?: number;
  /** Horizons to compare at, minutes (default 60 and 240). */
  horizons?: number[];
  paths?: number;
  seed?: number;
}

export interface RerangeOption {
  /** Mean net result (value + fees − value now), SOL. */
  netSol: number;
  feesSol: number;
}

export interface RerangeAt {
  horizonMin: number;
  stay: RerangeOption & { /** Share of paths that get back into the old range. */ pReenter: number };
  move: RerangeOption;
  /** Mean of move − stay, SOL, and the share of paths where moving ends ahead. */
  diffSol: number;
  pMoveWins: number;
  /** Mean value (not fees) staying would have had over moving, on paths where it's ahead: what a move gives up. */
  recoveryGivenUpSol: number;
}

export interface RerangeResult {
  valueSol: number;
  side: 'below' | 'above';
  /** Price move needed to touch the old range again, % (positive = up). */
  reenterPct: number;
  /** Fees per hour in the moved range at today's volume, SOL. */
  moveFeesPerHourSol: number;
  at: RerangeAt[];
}

export type RerangeCall = 'Stay' | 'Move' | 'Too close to call';

/**
 * The moved position: everything held goes into as many bins as now, same profile (in order from
 * the price outwards), starting at the active bin and going out on the side the holding sits on. Shares of
 * each new bin come from `othersSol(offset)`, the other liquidity in the bin `offset` bins from the
 * active one. `costPct` of the value is lost to the re-range.
 */
export function moveBins(stay: PositionBin[], binStep: number, costPct: number, othersSol: (offset: number) => number): PositionBin[] {
  if (!stay.length) return [];
  const step = 1 + binStep / 10000;
  const below = Math.min(...stay.map((b) => b.ratio)) > 1; // price below the range: holding the token
  const value = binsValue(1, stay) * (1 - costPct / 100);
  // Profile from the price outwards: nearest bin first.
  const ordered = [...stay].sort((a, b) => (below ? a.ratio - b.ratio : b.ratio - a.ratio));
  const valueNow = ordered.map((b) => binsValue(1, [b]));
  const total = valueNow.reduce((s, v) => s + v, 0) || 1;
  return ordered.map((_, k) => {
    const offset = below ? k : -k;
    const ratio = Math.pow(step, offset);
    const v = (value * valueNow[k]) / total;
    // Valued at the bin's price (binsValue's convention): token above the price, SOL below.
    const liquiditySol = below ? v * ratio : v;
    const others = Math.max(0, othersSol(offset));
    return { ratio, liquiditySol, share: liquiditySol / (liquiditySol + others) };
  });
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

/** Runs both options on the same paths. Undefined without volatility or a position. */
export function rerangeCompare(i: RerangeInputs): RerangeResult | undefined {
  if (!(i.sigmaPerMin > 0) || !Number.isFinite(i.sigmaPerMin) || !i.stay.length || !i.move.length) return undefined;
  const v0 = binsValue(1, i.stay);
  if (!(v0 > 0)) return undefined;
  const horizons = [...(i.horizons ?? [60, 240])].sort((a, b) => a - b);
  const window = horizons[horizons.length - 1];
  const paths = i.paths ?? 2000;
  const lnStep = Math.log(1 + i.binStep / 10000);
  const cap = i.sigmaPerMin / 2;
  const mu = Math.max(-cap, Math.min(cap, (i.trendPerMin ?? 0) / 2));
  const fee = i.lpFeePct / 100;
  const index = (bins: PositionBin[]) => new Map(bins.map((b) => [Math.round(Math.log(b.ratio) / lnStep), b] as const));
  const stayAt = index(i.stay);
  const moveAt = index(i.move);
  const below = Math.min(...i.stay.map((b) => b.ratio)) > 1;
  // The old range's nearest edge, as a log price.
  const edge = below ? Math.log(Math.min(...i.stay.map((b) => b.ratio))) : Math.log(Math.max(...i.stay.map((b) => b.ratio)));
  const rand = rng(i.seed ?? 11);
  const normal = () => Math.sqrt(-2 * Math.log(Math.max(rand(), 1e-12))) * Math.cos(2 * Math.PI * rand());
  const decay = (t: number) => (i.halfLifeMin ? Math.pow(0.5, t / i.halfLifeMin) : 1);
  const acc = horizons.map(() => ({ stayNet: 0, stayFees: 0, moveNet: 0, moveFees: 0, reenter: 0, moveWins: 0, diff: 0, givenUp: 0 }));
  for (let p = 0; p < paths; p++) {
    let x = 0;
    let fs = 0;
    let fm = 0;
    let back = false;
    let closedAt: number | undefined;
    let h = 0;
    for (let t = 1; t <= window; t++) {
      if (closedAt === undefined) {
        x += mu + i.sigmaPerMin * normal();
        if (below ? x >= edge : x <= edge) back = true;
        const vol = i.volumeSolPerMin * decay(t) * fee;
        const k = Math.round(x / lnStep);
        const bs = stayAt.get(k);
        const bm = moveAt.get(k);
        if (bs) fs += vol * bs.share;
        if (bm) fm += vol * bm.share;
        if (i.slRatio !== undefined && Math.exp(x) <= i.slRatio) closedAt = x;
      }
      while (h < horizons.length && t === horizons[h]) {
        const r = Math.exp(closedAt ?? x);
        const vs = binsValue(r, i.stay);
        const vm = binsValue(r, i.move);
        const a = acc[h];
        const ns = vs + fs - v0;
        const nm = vm + fm - v0;
        a.stayNet += ns;
        a.stayFees += fs;
        a.moveNet += nm;
        a.moveFees += fm;
        a.reenter += back ? 1 : 0;
        a.moveWins += nm > ns ? 1 : 0;
        a.diff += nm - ns;
        a.givenUp += Math.max(0, vs - vm);
        h++;
      }
    }
  }
  const moveFeesPerHourSol = (() => {
    const near = moveAt.get(0);
    return near ? i.volumeSolPerMin * 60 * fee * near.share : 0;
  })();
  return {
    valueSol: v0,
    side: below ? 'below' : 'above',
    reenterPct: (Math.exp(edge) - 1) * 100,
    moveFeesPerHourSol,
    at: horizons.map((horizonMin, k) => {
      const a = acc[k];
      return {
        horizonMin,
        stay: { netSol: a.stayNet / paths, feesSol: a.stayFees / paths, pReenter: a.reenter / paths },
        move: { netSol: a.moveNet / paths, feesSol: a.moveFees / paths },
        diffSol: a.diff / paths,
        pMoveWins: a.moveWins / paths,
        recoveryGivenUpSol: a.givenUp / paths,
      };
    }),
  };
}

/**
 * The call at one horizon: Stay or Move only when the expected difference is at least `marginPct`
 * of the position's value AND that option wins on at least 60% of paths; otherwise too close.
 */
export function rerangeCall(at: RerangeAt, valueSol: number, marginPct: number): RerangeCall {
  const margin = (valueSol * marginPct) / 100;
  if (at.diffSol >= margin && at.pMoveWins >= 0.6) return 'Move';
  if (-at.diffSol >= margin && 1 - at.pMoveWins >= 0.6) return 'Stay';
  return 'Too close to call';
}

/** A logged suggestion (data/rerange.jsonl). */
export interface RerangeEntry {
  id: string;
  t: number;
  /** wallet:pool, as in the prediction journal. */
  key: string;
  pool: string;
  symbol: string;
  /** Both options as position models (no following), for scoring on real candles. */
  stay: PosModel;
  move: PosModel;
  /** Leaning call per horizon (whether or not shown as firm), and the model's numbers. */
  calls: { horizonMin: number; call: RerangeCall; lean: 'Stay' | 'Move'; diffSol: number; pMoveWins: number; stayNetSol: number; moveNetSol: number; pReenter: number }[];
  valueSol: number;
  reenterPct: number;
  moveFeesPerHourSol: number;
  pacePct?: number;
  slRatio?: number;
}

/** A scored suggestion (data/rerange-outcomes.jsonl): what each option really returned. */
export interface RerangeOutcome {
  id: string;
  horizonMin: number;
  scoredAt: number;
  stayNetSol: number;
  moveNetSol: number;
  /** Which option really did better, and whether the model's lean picked it. */
  better: 'Stay' | 'Move';
  leanRight: boolean;
}

/**
 * Scores one suggestion at one horizon on real candles from the suggestion onwards (first candle =
 * the price then), with the real volume for fees. The SL closes both options where it's crossed.
 */
export function scoreRerange(e: RerangeEntry, horizonMin: number, candles: { close: number; volume: number }[], now: number, net: (m: PosModel, c: { close: number; volume: number }[]) => { netSol: number } | undefined): RerangeOutcome | undefined {
  const call = e.calls.find((c) => c.horizonMin === horizonMin);
  if (!call || candles.length < 2) return undefined;
  // Cut at the SL: the rest of the path doesn't count.
  const p0 = candles[0].close;
  const cut = e.slRatio === undefined ? candles.length : candles.findIndex((c) => c.close / p0 <= e.slRatio!) + 1 || candles.length;
  const used = candles.slice(0, cut);
  const s = net(e.stay, used);
  const m = net(e.move, used);
  if (!s || !m) return undefined;
  const better = m.netSol > s.netSol ? 'Move' : 'Stay';
  return { id: e.id, horizonMin, scoredAt: now, stayNetSol: s.netSol, moveNetSol: m.netSol, better, leanRight: better === call.lean };
}

/** The live track record: scored leans (at 4h), right, and how many positions they cover. */
export function rerangeRecord(entries: RerangeEntry[], outcomes: RerangeOutcome[], horizonMin = 240): { scored: number; right: number; positions: number; firmScored: number; firmRight: number } {
  const byId = new Map(entries.map((e) => [e.id, e]));
  const at = outcomes.filter((o) => o.horizonMin === horizonMin && byId.has(o.id));
  const firm = at.filter((o) => byId.get(o.id)!.calls.find((c) => c.horizonMin === horizonMin)?.call !== 'Too close to call');
  return {
    scored: at.length,
    right: at.filter((o) => o.leanRight).length,
    positions: new Set(at.map((o) => byId.get(o.id)!.key)).size,
    firmScored: firm.length,
    firmRight: firm.filter((o) => o.leanRight).length,
  };
}

/** Firm calls only once the live record supports them: 30+ scored over 10+ positions, right ≥ 60%. */
export function firmAllowed(rec: { scored: number; right: number; positions: number }): boolean {
  return rec.scored >= 30 && rec.positions >= 10 && rec.right / rec.scored >= 0.6;
}

/**
 * Backtest on the journal (2026-10-22), before any live record: out-of-range snapshots replayed on
 * real 5m candles, one per position per 30 minutes. The model's lean was no better than a coin
 * flip, while moving really did better in most cases, so there are no firm calls yet. Shown on the
 * panel as is; nothing was tuned on it.
 */
export const BACKTEST = { cases: 51, positions: 4, biggest: 24, lean1h: 27, lean4h: 22, moveBetter1h: 40, moveBetter4h: 46 } as const;
