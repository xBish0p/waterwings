import { Assessment, PoolHolding, TpProjection, TrackedWallet, VolumePace } from './models';

/**
 * Pre-entry check for a pool you don't hold yet. The pool is assessed as if a new, in-range
 * position of the planned size were opened now, using the same rules as open positions, then
 * summarised as Go / Caution / Skip.
 */

export type EntryCall = 'Go' | 'Caution' | 'Skip';

/** What the headline says for each call. */
export const CALL_LABEL: Record<EntryCall, string> = { Go: 'Open', Caution: 'Wait', Skip: "Don't open" };

/** A call's label ("Open", "Wait", "Don't open"); anything else as it is. */
export function callLabel(c: string): string {
  return (CALL_LABEL as Record<string, string>)[c] ?? c;
}

/** A call as a short badge label: Open, Wait or Skip; anything else as it is. */
export function shortCall(c: string): string {
  return c === 'Go' ? 'Open' : c === 'Caution' ? 'Wait' : c === 'Skip' ? 'Skip' : c;
}

/**
 * Minutes until volume has faded to a quarter of today's pace (two half-lives), stretched when the
 * recent pace is above its baseline and shortened when below (pace ratio clamped to 0.5-2).
 * Undefined when volume isn't fading.
 */
export function fadeMinutes(halfLifeMin: number | undefined, paceRatio: number | undefined): number | undefined {
  if (halfLifeMin === undefined) return undefined;
  const m = Math.min(2, Math.max(0.5, paceRatio ?? 1));
  return 2 * halfLifeMin * m;
}

/** Journal key prefix that keeps pool checks apart from real positions. */
export const CHECK_WALLET: TrackedWallet = { address: 'pool-check', label: 'Pool check', hawkfi: false };

export interface PoolSummary {
  address: string;
  name: string;
  tokenX: string;
  tokenY: string;
  tokenXMint: string;
  tokenYMint: string;
  binStep: number;
  /** Base fee %, and the current dynamic fee % when known (how Meteora labels pools: "100 bin · 2% fee"). */
  baseFeePct?: number;
  dynamicFeePct?: number;
}

/** A planned, in-range position of `depositUsd` in the pool. PnL is unknown, so it stays out. */
export function plannedHolding(p: PoolSummary, depositUsd: number): PoolHolding {
  return {
    wallet: CHECK_WALLET,
    poolAddress: p.address,
    tokenX: p.tokenX,
    tokenY: p.tokenY,
    tokenXMint: p.tokenXMint,
    tokenYMint: p.tokenYMint,
    binStep: p.binStep,
    balancesUsd: depositUsd,
    unclaimedFeesUsd: 0,
    totalDepositUsd: depositUsd,
    pnlUsd: 0,
    pnlPct: 0,
    feePerTvl24h: 0,
    positions: ['planned'],
    positionsOutOfRange: [],
    pnlReliable: false,
  };
}

export interface EntryVerdict {
  call: EntryCall;
  /** Why, most important first. */
  reasons: string[];
}

/** Price history needed before volatility, time in range, TP and SL mean anything, minutes. */
export const MIN_HISTORY_MIN = 30;

/** Minutes of priced candles available (newest close time minus oldest open time). */
export function historyMinutes(pace: VolumePace | undefined): number {
  const priced = (pace?.candles ?? []).filter((c) => c.close && c.close > 0);
  if (!pace || priced.length < 2) return priced.length && pace ? pace.resolutionSec / 60 : 0;
  return (priced[priced.length - 1].t - priced[0].t + pace.resolutionSec) / 60;
}

/** One horizon's call: Quick (about 20 minutes) or Hold (1-4 hours). */
export interface HorizonCall {
  call: EntryCall;
  reasons: string[];
  /** Projected gain over the horizon, % of the deposit (Quick: 20-minute TP; Hold: expected net). */
  gainPct?: number;
  /** Hold: expected hold, minutes, and the chance of ending in profit. */
  holdMin?: number;
  pProfit?: number;
  /** Score the call was judged on, and what it came from. */
  score?: number;
  scoreFrom: 'hand' | 'hand+entry';
  /** The horizon's entry model score, shown (and averaged in only once it has proved itself). */
  entryScore?: number;
}

export interface HorizonInputs {
  likely: number;
  unlikely: number;
  /** Quick: best reasonable gain within the TP window (peakTp), %. */
  quickTpPct?: number;
  tpWindowMin: number;
  /** Hold: expected fees minus price risk over the hold (sidedPlan), % of deposit, and its odds. */
  holdPnlPct?: number;
  holdPProfit?: number;
  holdMin?: number;
  quickEntry?: { score: number; active: boolean };
  holdEntry?: { score: number; active: boolean };
  /** Hold gate (Settings): chance of profit needed, and the worst average result allowed, %. */
  holdMinPProfit?: number;
  holdMaxAvgLossPct?: number;
}

/** Below these the horizon isn't worth opening for (Wait). */
export const QUICK_MIN_TP_PCT = 2;
/**
 * Hold is judged mainly on the chance of ending in profit: the simulation's average is dragged down
 * by the few paths where price falls through the whole SOL-sided range, which the SL handles.
 */
export const HOLD_MIN_P_PROFIT = 0.6;
export const HOLD_MAX_AVG_LOSS_PCT = 6;

/**
 * Quick and Hold calls for a Pool check. Both share the risk checks (token risk, sell-offs, the
 * outlook); Quick also needs a worthwhile 20-minute TP, Hold a positive expected result over its
 * hold and ignores minute-scale volume dips.
 */
export function horizonCalls(a: Assessment, x: HorizonInputs): { quick: HorizonCall; hold: HorizonCall; best: EntryVerdict } {
  const hand = a.outlook?.handScore;
  const judge = (e?: { score: number; active: boolean }) => {
    if (hand === undefined) return { scoreFrom: 'hand' as const };
    const score = e?.active ? Math.round((hand + e.score) / 2) : hand;
    const label = score >= x.likely ? ('Likely' as const) : score <= x.unlikely ? ('Unlikely' as const) : ('Uncertain' as const);
    return { score, label, scoreFrom: e?.active ? ('hand+entry' as const) : ('hand' as const) };
  };
  const q = judge(x.quickEntry);
  const quickV = entryCall(a, { score: q.score, label: q.label });
  const quick: HorizonCall = { ...quickV, gainPct: x.quickTpPct, score: q.score, scoreFrom: q.scoreFrom, entryScore: x.quickEntry?.score };
  if (quick.call === 'Go' && x.quickTpPct !== undefined && x.quickTpPct < QUICK_MIN_TP_PCT) {
    quick.call = 'Caution';
    quick.reasons = [`Best reasonable gain in ${x.tpWindowMin} minutes is only +${x.quickTpPct.toFixed(1)}%.`, ...quick.reasons];
  }

  const h = judge(x.holdEntry);
  const holdV = entryCall(a, { score: h.score, label: h.label, longView: true });
  const hold: HorizonCall = { ...holdV, gainPct: x.holdPnlPct, holdMin: x.holdMin, pProfit: x.holdPProfit, score: h.score, scoreFrom: h.scoreFrom, entryScore: x.holdEntry?.score };
  const minP = (x.holdMinPProfit ?? HOLD_MIN_P_PROFIT * 100) / 100;
  const maxLoss = x.holdMaxAvgLossPct ?? HOLD_MAX_AVG_LOSS_PCT;
  if (x.holdPnlPct !== undefined && x.holdPProfit !== undefined) {
    const odds = `${Math.round(x.holdPProfit * 100)}% chance of profit, average ${x.holdPnlPct >= 0 ? '+' : ''}${x.holdPnlPct.toFixed(1)}% over the hold (fees minus price risk)`;
    if (hold.call === 'Go' && (x.holdPProfit < minP || x.holdPnlPct < -maxLoss)) {
      hold.call = 'Caution';
      hold.reasons = [`${odds}: needs ${Math.round(minP * 100)}%+ and no worse than −${maxLoss}%.`, ...hold.reasons];
    } else if (hold.call === 'Go') hold.reasons = [`${odds}.`, ...hold.reasons];
  }

  const rank: Record<EntryCall, number> = { Go: 2, Caution: 1, Skip: 0 };
  const better = rank[hold.call] > rank[quick.call] ? hold : quick;
  const which = better === hold ? 'Hold (1–4h)' : 'Quick (20m)';
  return { quick, hold, best: { call: better.call, reasons: better.call === 'Go' ? [`${which}: ${better.reasons[0] ?? 'no warning signs'}`, ...better.reasons.slice(1)] : better.reasons } };
}

/** Volume half-life below which fees fade too fast to rely on, minutes. */
const MIN_HALF_LIFE = 45;

export interface EntryOptions {
  /** Score and label to judge on, when not the outlook's own (per-horizon blends). */
  score?: number;
  label?: 'Likely' | 'Uncertain' | 'Unlikely';
  /** Hold view: short-window volume warnings (minutes-scale dips) don't count. */
  longView?: boolean;
}

export function entryCall(a: Assessment, opts: EntryOptions = {}): EntryVerdict {
  const skip: string[] = [];
  const caution: string[] = [];
  const o = a.outlook ? { ...a.outlook, score: opts.score ?? a.outlook.score, label: opts.label ?? a.outlook.label } : undefined;
  const tp = a.tp;
  const shortVolume = (a.tokenVolume?.recentMinutes ?? a.pace?.recentMinutes ?? 0) < 60;

  for (const r of a.reasons) {
    if (r.criterion === 'Recovery' || r.criterion === 'Range' || r.criterion === 'Bookkeeping') continue;
    // The fee-APR check reads the position's own 24h fees, which a planned position doesn't have.
    if (r.criterion === 'Fees vs IL') continue;
    if (opts.longView && shortVolume && r.criterion === 'Volume' && r.level === 'Watch') continue;
    if (r.level === 'Close') skip.push(r.text);
    else if (r.level === 'Watch') caution.push(r.text);
  }
  if (o?.seriousRisk) {
    // Name the rule and the flag that tripped it, rather than a bare "Serious token risk".
    const tokenRisk = a.reasons.filter((r) => r.criterion === 'Token risk');
    const rule = tokenRisk.find((r) => /RugCheck risk score|rugged/i.test(r.text));
    const flag = tokenRisk.find((r) => /RugCheck flags/i.test(r.text));
    const why = [rule?.text, flag?.text].filter(Boolean).join(' ');
    const at = rule ? skip.indexOf(rule.text) : -1;
    if (at >= 0) skip.splice(at, 1);
    skip.unshift(`Serious token risk (a hard stop, whatever the profit odds)${why ? `: ${why}` : '.'} The simulation doesn't include a rug, which can take the whole position at once.`);
  }
  if (o?.label === 'Unlikely') skip.push(`Recovery outlook is Unlikely (${o.score}/100): a dip here probably wouldn't come back.`);
  else if (o?.label === 'Uncertain') caution.push(`Recovery outlook is Uncertain (${o.score}/100).`);
  if (!a.pace) caution.push('No recent candle data, so volume and price action are unknown.');
  else if (historyMinutes(a.pace) < MIN_HISTORY_MIN) {
    caution.push(`Only ${Math.round(historyMinutes(a.pace))} minutes of price history: the pool is too new to judge volatility, time in range, TP or SL.`);
  }
  if (tp) {
    if (tp.halfLifeMin !== undefined && tp.halfLifeMin < MIN_HALF_LIFE) {
      caution.push(`Volume is fading fast: half-life ${Math.round(tp.halfLifeMin)} minutes.`);
    }
  }

  // Positives are listed after the warnings so they're visible but don't hide them.
  const plus = o?.accumulation ? [`+ Accumulation: ${o.accumulation}.`] : [];
  if (skip.length) return { call: 'Skip', reasons: [...skip, ...caution, ...plus] };
  if (caution.length) return { call: 'Caution', reasons: [...caution, ...plus] };
  const why = [o ? `Recovery outlook ${o.label} (${o.score}/100).` : '', ...plus].filter(Boolean);
  return { call: 'Go', reasons: why.length ? why : ['No warning signs found.'] };
}

// ---- Chart levels and the entry plan (TP / SL in SOL) ------------------------------------------

export interface Level {
  price: number;
  /** Where the level came from, for the card: "swing high 42m ago", "6h high". */
  from: string;
}

export interface ChartLevels {
  price: number;
  /** Nearest resistance above the price, if any. */
  resistance?: Level;
  /** Nearest support below the price, if any. */
  support?: Level;
}

const ago = (sec: number) => (sec < 5400 ? `${Math.round(sec / 60)}m ago` : `${(sec / 3600).toFixed(1)}h ago`);

/**
 * Support and resistance from the candles (up to 6h): confirmed swing highs and lows, meaning a
 * candle whose high (low) is the extreme of the candles around it, about 10 minutes either side.
 * Resistance is the nearest swing high at least 0.5% above the price, else the 6h high; support
 * likewise below. Prices are in the candles' units (USD or quote token); only ratios are used.
 */
export function chartLevels(candles: VolumePace['candles'], resolutionSec: number): ChartLevels | undefined {
  const pts = candles
    .filter((c) => c.close && c.close > 0)
    .map((c) => ({ t: c.t, close: c.close!, high: c.high ?? c.close!, low: c.low ?? c.close! }));
  if (pts.length < 10) return undefined;
  const last = pts[pts.length - 1];
  const price = last.close;
  const k = Math.max(2, Math.round(600 / resolutionSec));
  const highs: Level[] = [];
  const lows: Level[] = [];
  for (let i = k; i < pts.length - k; i++) {
    const win = pts.slice(i - k, i + k + 1);
    if (pts[i].high >= Math.max(...win.map((p) => p.high))) highs.push({ price: pts[i].high, from: `swing high ${ago(last.t - pts[i].t)}` });
    if (pts[i].low <= Math.min(...win.map((p) => p.low))) lows.push({ price: pts[i].low, from: `swing low ${ago(last.t - pts[i].t)}` });
  }
  const above = highs.filter((h) => h.price > price * 1.005).sort((a, b) => a.price - b.price);
  const below = lows.filter((l) => l.price < price * 0.995).sort((a, b) => b.price - a.price);
  const hi = Math.max(...pts.map((p) => p.high));
  const lo = Math.min(...pts.map((p) => p.low));
  const span = `${Math.round((last.t - pts[0].t) / 3600)}h`;
  return {
    price,
    resistance: above[0] ?? (hi > price * 1.005 ? { price: hi, from: `${span} high` } : undefined),
    support: below[0] ?? (lo < price * 0.995 ? { price: lo, from: `${span} low` } : undefined),
  };
}

export interface EntryPlan {
  depositSol: number;
  solUsd: number;
  /** Fees projected for this size (no price haircut), SOL. */
  feesSol: number;
  /** Price-risk haircut (expected IL and drift), SOL. */
  haircutSol: number;
  /** Fees minus the haircut, SOL. */
  expectedProfitSol: number;
  /** Suggested HawkFi TP as position PnL %, and what it's based on. */
  tpPct: number;
  tpBasis: string;
  /** Suggested HawkFi SL as position PnL % (negative), and what it's based on. */
  slPct: number;
  slBasis: string;
  tpProfitSol: number;
  slLossSol: number;
}

/**
 * Entry plan in SOL. While in range an LP captures roughly half of a price move (the rest is
 * converted along the way), so a move up to resistance adds about half of it to fees, and a drop
 * to support costs about half of it. TP = realistic fees + half the move to resistance; SL = half
 * the drop to support plus the volatility haircut as a buffer. Without levels, falls back to the
 * fee projection (TP) and the volatility stop (SL).
 */
export function entryPlan(tp: TpProjection, levels: ChartLevels | undefined, depositSol: number, solUsd: number): EntryPlan {
  const fmt = (n: number) => (n >= 0.01 ? n.toPrecision(4) : n.toExponential(3));
  const up = levels?.resistance ? (levels.resistance.price / levels.price - 1) * 100 : undefined;
  const down = levels?.support ? (1 - levels.support.price / levels.price) * 100 : undefined;
  const tpPct = up !== undefined ? tp.realisticPct + up / 2 : Math.max(tp.realisticPct, tp.optimisticPct);
  const tpBasis =
    up !== undefined
      ? `fees +${tp.realisticPct.toFixed(1)}% plus half the ${up.toFixed(1)}% move to resistance at ${fmt(levels!.resistance!.price)} (${levels!.resistance!.from})`
      : 'projected fees only: no resistance above the price in the last 6h';
  const slPct = down !== undefined ? -(down / 2 + tp.haircutPct) : tp.stopLossPct;
  const slBasis =
    down !== undefined
      ? `half the ${down.toFixed(1)}% drop to support at ${fmt(levels!.support!.price)} (${levels!.support!.from}) plus a ${tp.haircutPct.toFixed(1)}% volatility buffer`
      : 'volatility only (1.5σ move): no support below the price in the last 6h';
  return {
    depositSol,
    solUsd,
    feesSol: (depositSol * tp.optimisticPct) / 100,
    haircutSol: (depositSol * tp.haircutPct) / 100,
    expectedProfitSol: (depositSol * (tp.optimisticPct - tp.haircutPct)) / 100,
    tpPct,
    tpBasis,
    slPct,
    slBasis,
    tpProfitSol: (depositSol * tpPct) / 100,
    slLossSol: (depositSol * slPct) / 100,
  };
}

/** Compact USD for market caps: $1.2K, $340K, $5.6M. */
export function usdShort(n: number | undefined): string {
  if (n === undefined || !Number.isFinite(n)) return 'n/a';
  const a = Math.abs(n);
  return a >= 1e9 ? `$${(n / 1e9).toFixed(2)}B` : a >= 1e6 ? `$${(n / 1e6).toFixed(2)}M` : a >= 1e3 ? `$${(n / 1e3).toFixed(1)}K` : `$${n.toFixed(0)}`;
}

// ---- Recent checks: replaying a past check against what actually happened -------------------

/** What a Pool check planned, saved with it so the check can be replayed and re-run later. */
/** Which pool of a token's several was suggested (best by fee yield) and which one this check ran on. */
export interface PoolPickLog {
  suggested?: string;
  picked: string;
  /** Run by itself on the suggestion (true) or clicked. */
  auto: boolean;
  /** How many pools the token had. */
  options: number;
  yieldPctDay?: number;
  status?: 'ok' | 'thin' | 'dead';
}

export interface CheckPlan {
  poolPick?: PoolPickLog;
  depositSol: number;
  bins: number;
  shape: 'Spot' | 'Curve' | 'Bid-Ask' | 'Hybrid';
  binStep: number;
  baseFeePct?: number;
  lpFeePct?: number;
  /** Your share of each bin's liquidity (index 0 nearest the price), from the check. */
  shares?: number[];
  /** Share of the deposit in each bin (index 0 nearest the price). */
  weights?: number[];
  solUsd?: number;
  /** Expected TP (% of position) and the SL (% and price ratio) shown at the time. */
  tpPct?: number;
  slPct?: number;
  slPriceRatio?: number;
  mcap?: number;
  /** Where the check came from: run by hand, or automatically from a Ting alert or a Smart LP alert. */
  source?: 'ting' | 'smartlp';
  /** An alert check of another pool of a token you already hold (the first alert about that pool). */
  heldTokenNewPool?: boolean;
  /** Smart LP checks: the smart wallets in the pool at the alert (log and show only, not part of the score). */
  smart?: import('./smart-lp').SmartLpSummary;
  /** Suggested range for the planned hold (range-suggest.ts), logged to score later: did price stay inside? */
  suggestedRange?: import('./range-suggest').RangeSuggestion;
  /** Pool sanity at check time (pool-sanity.ts): SOL side, TVL and the price gap vs the market, logged to score later. */
  sanity?: { solSide?: number; tvlUsd?: number; gapPct?: number; level: string };
  /** Ting checks: the alert's token stats (log only, not part of the score). */
  ting?: import('./ting-fields').TingStats;
}

export interface ReplayCandle {
  t: number;
  close: number;
  high?: number;
  low?: number;
  /** USD traded in the candle. */
  volume: number;
}

export interface Replay {
  /** Minutes of real data replayed so far (capped at 24h). */
  minutes: number;
  /** Price change since the check, % (latest candle). */
  pricePct: number;
  /** Replayed result in SOL at 15m, 1h, 4h where reached: fees minus SOL converted below cost. */
  at: { h: number; pnlSol: number; pricePct: number; feesSol: number }[];
  /** Which of the TP or SL levels was reached first, if either, and when (minutes after the check). */
  firstHit?: 'TP' | 'SL';
  firstHitMin?: number;
  /** The result when the SL was hit (the position closes there when an SL is set). */
  slPnlSol?: number;
  /** Latest replayed result, SOL. */
  pnlSol: number;
  /** Fees earned so far, SOL. */
  feesSol: number;
  /** True when fees couldn't be estimated (no share data saved): price effect only. */
  priceOnly: boolean;
}

/**
 * Replays a SOL-sided plan over real candles since the check. Each bin k (0 = just below the price)
 * holds weight[k] × deposit at about step^-(k+1) of the start price; it converts to the token when
 * price trades below it and back above. Fees: the candle's volume × LP fee × your share of the bin
 * price closed in. TP is hit when the result reaches tpPct; SL when the candle's low reaches the SL
 * price.
 */
export function replayCheck(plan: CheckPlan, startT: number, candles: ReplayCandle[]): Replay | undefined {
  const pts = candles.filter((c) => c.t >= startT - 300 && c.close > 0).sort((a, b) => a.t - b.t);
  if (pts.length < 2) return undefined;
  const p0 = pts[0].close;
  const N = Math.max(1, plan.bins);
  const step = 1 + plan.binStep / 10000;
  const w = plan.weights && plan.weights.length === N ? plan.weights : new Array(N).fill(1 / N);
  const ratio = (k: number) => Math.pow(step, -(k + 1));
  const value = (r: number) => w.reduce((s, wk, k) => s + (r < ratio(k) ? (plan.depositSol * wk * r) / ratio(k) : plan.depositSol * wk), 0);
  const priceOnly = !plan.shares || !plan.solUsd || !plan.lpFeePct;
  const lnStep = Math.log(step);
  let fees = 0;
  let firstHit: 'TP' | 'SL' | undefined;
  let firstHitMin: number | undefined;
  let slPnlSol: number | undefined;
  const at: Replay['at'] = [];
  const marks = [15, 20, 60, 240, 1440];
  let last = { pnl: 0, r: 1, t: pts[0].t };
  for (const c of pts.slice(1)) {
    const mins = (c.t - startT) / 60;
    if (mins > 1440 + 30) break;
    const r = c.close / p0;
    if (!priceOnly) {
      const k = Math.floor(-Math.log(r) / lnStep - 0.5);
      if (k >= 0 && k < N) fees += (c.volume / plan.solUsd!) * (plan.lpFeePct! / 100) * (plan.shares![k] ?? 0);
    }
    const pnl = value(r) + fees - plan.depositSol;
    if (!firstHit) {
      const low = (c.low ?? c.close) / p0;
      if (plan.slPriceRatio !== undefined && low <= plan.slPriceRatio) {
        firstHit = 'SL';
        slPnlSol = value(plan.slPriceRatio) + fees - plan.depositSol;
      }
      else if (plan.tpPct !== undefined && plan.tpPct > 0 && (pnl / plan.depositSol) * 100 >= plan.tpPct) firstHit = 'TP';
      if (firstHit) firstHitMin = mins;
    }
    while (marks.length && mins >= marks[0]) at.push({ h: marks.shift()!, pnlSol: pnl, pricePct: (r - 1) * 100, feesSol: fees });
    last = { pnl, r, t: c.t };
  }
  return {
    minutes: Math.min(1440, Math.max(0, (last.t - startT) / 60)),
    pricePct: (last.r - 1) * 100,
    at,
    firstHit,
    firstHitMin,
    slPnlSol,
    pnlSol: last.pnl,
    feesSol: fees,
    priceOnly,
  };
}

export type Mark = '✓' | '✗' | '~';

/**
 * Was the verdict right? Open: right if the planned position made money (or hit TP before SL).
 * Don't open: right if it would have lost (or hit SL first). Wait: right unless it would clearly
 * have paid (TP hit, or more than +1%). Under 15 minutes of data is too early to tell.
 */
export function markVerdict(call: EntryCall, r: Replay | undefined, depositSol: number, atMin?: number): Mark {
  if (!r || r.minutes < 15) return '~';
  // Judged at a horizon (e.g. 4h or 24h): only data up to it counts; too early if not reached yet.
  let pnl = r.pnlSol;
  let hit = r.firstHit;
  if (atMin !== undefined) {
    if (r.minutes < atMin - 5) return '~';
    const point = r.at.find((a) => a.h === atMin);
    if (point) pnl = point.pnlSol;
    if (r.firstHitMin !== undefined && r.firstHitMin > atMin) hit = undefined;
  }
  const pct = (pnl / depositSol) * 100;
  if (call === 'Go') return hit === 'TP' || (hit !== 'SL' && pct > 0) ? '✓' : '✗';
  if (call === 'Skip') return hit === 'SL' || (hit !== 'TP' && pct < 0) ? '✓' : '✗';
  return hit === 'TP' || pct > 1 ? '✗' : '✓';
}

/** A Hold call judged at 4h on the fee-inclusive net result (or where the SL closed it, when SLs are set). */
export function markHold(call: EntryCall, r: Replay | undefined, depositSol: number, atMin = 240, slExit = false): Mark {
  if (!r) return '~';
  // With an SL set, a position stopped out before the horizon is judged on where it closed.
  const stopped = slExit && r.firstHit === 'SL' && r.slPnlSol !== undefined && (r.firstHitMin ?? Infinity) <= atMin;
  if (!stopped && r.minutes < atMin - 5) return '~';
  const point = r.at.find((a) => a.h === atMin);
  if (!stopped && !point) return '~';
  const pct = ((stopped ? r.slPnlSol! : point!.pnlSol) / depositSol) * 100;
  if (call === 'Go') return pct > 0 ? '✓' : '✗';
  if (call === 'Skip') return pct < 0 ? '✓' : '✗';
  return pct > 1 ? '✗' : '✓';
}

/** "1h later: price −18%, would have lost 0.040 SOL" */
export function replayLine(r: Replay | undefined): string {
  if (!r) return 'No price data since the check yet.';
  const last = r.at.at(-1);
  const when = last ? (last.h < 60 ? `${last.h}m later` : `${last.h / 60}h later`) : `${Math.round(r.minutes)}m later`;
  const pnl = last ? last.pnlSol : r.pnlSol;
  const price = last ? last.pricePct : r.pricePct;
  const fees = last ? last.feesSol : r.feesSol;
  const sign = (n: number) => `${n >= 0 ? '+' : '−'}${Math.abs(n).toFixed(Math.abs(n) >= 10 ? 0 : 1)}`;
  const net = Math.abs(pnl) < 0.0005 ? 'net flat' : `net ${pnl > 0 ? '+' : '−'}${Math.abs(pnl).toFixed(3)} SOL`;
  const feePart = r.priceOnly ? '' : `fees +${fees.toFixed(3)} SOL, `;
  const hit = r.firstHit ? `, ${r.firstHit} hit first` : '';
  return `${when}: price ${sign(price)}%, ${feePart}${net}${hit}${r.priceOnly ? ' (price effect only: no share data saved)' : ''}`;
}
