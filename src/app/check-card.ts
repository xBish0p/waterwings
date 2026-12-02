import { Assessment, Reason, RecoverySignal } from './models';
import { CALL_LABEL, EntryCall, HorizonCall, MIN_HISTORY_MIN, QUICK_MIN_TP_PCT, historyMinutes } from './poolcheck';
import { SmartLpSummary } from './smart-lp';
import { LpSummary, lpLine } from './known-lps/known-lps';

/**
 * The Pool check card (design E): one 10-30 minute call with a confidence level, a summary
 * sentence, a for/against bar and the same five checks in the same order on every card. The call
 * itself is today's Quick call, unchanged; everything here explains it.
 */

export type CheckArea = 'Volume' | 'Price' | 'Holders' | 'Other LPs' | 'Fee edge';
/** Which way a check pulls: for opening, against, both ways, or no data yet. */
export type Pull = 'for' | 'against' | 'mixed' | 'none';

export const CHECK_ORDER: readonly CheckArea[] = ['Volume', 'Price', 'Holders', 'Other LPs', 'Fee edge'];

export interface CheckRow {
  area: CheckArea;
  pull: Pull;
  /** How much it counts, 1-3 (0: no data, or shown only). */
  weight: number;
  /** A few plain words. */
  phrase: string;
  /** The numbers behind it, shown on click. */
  detail: string[];
  /** Shown, never counted in the bar or the confidence (Other LPs until it has been backtested). */
  displayOnly?: boolean;
  /** Part of the summary sentence ("volume is leaving fast"). */
  clause?: string;
  /** What would flip it ("price makes a higher low on the 1-minute chart"). */
  flip?: string;
}

export type ConfidenceLevel = 'High' | 'Medium' | 'Low';

export interface Confidence {
  level: ConfidenceLevel;
  /** 1-5 steps on the meter. */
  steps: number;
  /** "4 of 4 checks point the same way. Past Don't open calls ...". */
  basis: string;
}

export interface CheckCard {
  call: EntryCall;
  word: string;
  summary: string;
  rows: CheckRow[];
  /** Shares of the bar, % (they add up to 100), or undefined when no check counts yet. */
  bar?: { forPct: number; againstPct: number };
  confidence: Confidence;
  /** "Would change to Open if" and its conditions; none on Open. */
  flip?: { to: string; items: string[] };
  /** The 1-4h strip: its call, the simulation figure and a caveat when they disagree. */
  long?: { call: EntryCall; word: string; text: string; caveat?: string };
}

/** Past calls of the same kind: how many were right, of how many scored (20-minute replay). */
export interface PastRecord {
  right: number;
  total: number;
}

export interface CardInputs {
  a: Assessment;
  /** The 10-30 min call (Quick) and the 1-4h call (Hold); an older result has only `fallback`. */
  quick?: HorizonCall;
  hold?: HorizonCall;
  fallback: EntryCall;
  smart?: SmartLpSummary;
  lps?: LpSummary;
  /** A saved copy (check log): the live LP reading isn't about then, so it's left out. */
  saved?: boolean;
  /** The same call's track record (Track record tab), for the confidence. */
  past?: PastRecord;
  tpWindowMin: number;
  /** Hold gate: chance of profit needed (0-1). */
  holdMinPProfit: number;
}

/** Fewer scored past calls than this: shown, but not enough to move the confidence. */
export const MIN_PAST = 30;

const usdMin = (n: number) => (n >= 1000 ? `$${(n / 1000).toFixed(1)}k/min` : `$${Math.round(n)}/min`);
const signed = (n: number, d = 1) => `${n >= 0 ? '+' : ''}${n.toFixed(d)}%`;
/** Point totals to weight dots: under 6 = 1, 6-12 = 2, over 12 = 3. */
export const weightOf = (points: number) => (points > 12 ? 3 : points >= 6 ? 2 : 1);

/** Splits a reason list by level. */
function byLevel(rs: Reason[]) {
  return { close: rs.filter((r) => r.level === 'Close'), watch: rs.filter((r) => r.level === 'Watch'), hold: rs.filter((r) => r.level === 'Hold') };
}

function volumeRow(a: Assessment): CheckRow {
  const rs = a.reasons.filter((r) => r.criterion === 'Volume');
  const { close, watch, hold } = byLevel(rs);
  const detail: string[] = [];
  const tv = a.tokenVolume;
  if (tv) detail.push(`Token (all DEXes) ${usdMin(tv.perMin5m)} last 5m${tv.poolPerMin !== undefined ? ` · this pool ${usdMin(tv.poolPerMin)}` : ''}`);
  detail.push(...rs.map((r) => r.text));
  const half = a.tp?.halfLifeMin;
  const fadingFast = half !== undefined && half < 45;
  if (fadingFast) detail.push(`Volume half-life ${Math.round(half!)} minutes.`);
  if (!rs.length && !tv) {
    return { area: 'Volume', pull: 'none', weight: 0, phrase: a.pace ? 'No volume read yet' : 'No candle data', detail: detail.length ? detail : ['No recent candles for this pool.'] };
  }
  const has = (re: RegExp, list: Reason[]) => list.some((r) => re.test(r.text));
  const positive = hold.filter((r) => /Busy token|spiking|still busy|normal for this pool/.test(r.text));
  const against = close.length + watch.length + (fadingFast ? 1 : 0);
  const phrase = close.length
    ? 'Leaving fast'
    : has(/leaving/, watch)
      ? 'Leaving, not confirmed yet'
      : has(/No recent volume/, watch)
        ? 'No recent volume'
        : has(/fading/, watch) || fadingFast
          ? positive.length
            ? 'Busy, but fading'
            : 'Fading'
          : has(/spiking/, positive)
            ? 'Spiking'
            : has(/Busy token|still busy/, positive)
              ? 'Busy'
              : has(/normal/, positive)
                ? 'Normal for this pool'
                : has(/quiet/, hold)
                  ? 'Quiet'
                  : 'Steady';
  if (against && positive.length) {
    return { area: 'Volume', pull: 'mixed', weight: 2, phrase, detail, clause: 'volume is busy but fading', flip: 'volume stops falling for 15 minutes' };
  }
  if (close.length) return { area: 'Volume', pull: 'against', weight: 3, phrase, detail, clause: 'volume is leaving fast', flip: 'volume stops falling for 15 minutes' };
  if (against) return { area: 'Volume', pull: 'against', weight: 2, phrase, detail, clause: phrase === 'No recent volume' ? 'there is no recent volume' : 'volume is fading', flip: 'volume holds steady for 10 minutes' };
  if (positive.length) {
    const strong = has(/spiking/, positive) || has(/Busy token/, positive);
    return { area: 'Volume', pull: 'for', weight: strong ? 3 : 1, phrase, detail, clause: strong ? 'volume is strong' : 'volume is steady' };
  }
  return { area: 'Volume', pull: 'mixed', weight: 1, phrase, detail, clause: 'volume is quiet', flip: 'volume picks up' };
}

const PRICE = /^(Price trend|Lows|Last |Off the 6h high|Fib|From ATH|From pool high)/;
const HOLDERS = /^(Buy\/sell|Net buyers|Holders|Accumulation|Smart money|Trending|Token risk)/;

/** Sums a group's points; both signs and a small total = both ways. */
function pullOf(signals: RecoverySignal[], extraPlus = 0, extraMinus = 0): { pull: Pull; weight: number; sum: number } {
  const plus = signals.filter((s) => s.points > 0).reduce((t, s) => t + s.points, 0) + extraPlus;
  const minus = -signals.filter((s) => s.points < 0).reduce((t, s) => t + s.points, 0) + extraMinus;
  const sum = plus - minus;
  if (!plus && !minus) return { pull: 'mixed', weight: 1, sum };
  if (plus && minus && Math.abs(sum) < 6) return { pull: 'mixed', weight: weightOf(Math.max(plus, minus)), sum };
  return { pull: sum > 0 ? 'for' : 'against', weight: weightOf(Math.abs(sum)), sum };
}

function priceRow(a: Assessment): CheckRow {
  const o = a.outlook;
  const sig = (o?.signals ?? []).filter((s) => PRICE.test(s.name));
  const hist = historyMinutes(a.pace);
  const detail = sig.map((s) => `${s.name}: ${s.value}`);
  if (o) detail.push(`Recovery outlook ${o.label} (${o.score}/100${o.scoreFrom === 'hand' || !o.scoreFrom ? ', hand-set' : ''}).`);
  if (a.pace && hist < MIN_HISTORY_MIN) detail.push(`Only ${Math.round(hist)} minutes of price history.`);
  if (!sig.length) return { area: 'Price', pull: 'none', weight: 0, phrase: a.pace ? 'Too little history' : 'No candle data', detail: detail.length ? detail : ['No price history yet.'] };
  const p = pullOf(sig);
  const lows = sig.find((s) => s.name === 'Lows');
  const trend = sig.find((s) => s.name.startsWith('Price trend'));
  const lowWord = lows ? (lows.points > 0 ? 'Higher lows' : 'Lower lows') : '';
  const trendWord = trend ? (trend.points > 0 ? 'trending up' : trend.points < 0 ? 'falling' : 'flat') : '';
  const phrase = [lowWord, trendWord].filter(Boolean).join(', ') || (p.pull === 'for' ? 'Holding up' : p.pull === 'against' ? 'Weak' : 'No clear direction');
  const phraseCap = phrase.charAt(0).toUpperCase() + phrase.slice(1);
  const clause =
    p.pull === 'for' ? (lows && lows.points > 0 ? 'price is making higher lows' : 'price is holding up') : p.pull === 'against' ? (lows && lows.points < 0 ? 'price keeps making lower lows' : 'price is falling') : "price hasn't picked a direction";
  return { area: 'Price', pull: p.pull, weight: p.weight, phrase: phraseCap, detail, clause, flip: p.pull === 'for' ? undefined : 'price makes a higher low on the 1-minute chart' };
}

function holdersRow(a: Assessment): CheckRow {
  const o = a.outlook;
  const sig = (o?.signals ?? []).filter((s) => HOLDERS.test(s.name));
  const risk = a.reasons.filter((r) => r.criterion === 'Token risk');
  const { close, watch, hold } = byLevel(risk);
  const detail = [...sig.map((s) => `${s.name}: ${s.value}`), ...close.map((r) => r.text), ...watch.map((r) => r.text), ...hold.map((r) => r.text)];
  for (const r of a.risks) {
    const parts = [
      r.snipersPct !== undefined ? `snipers ${r.snipersPct.toFixed(1)}%` : '',
      r.insidersPct !== undefined ? `insiders ${r.insidersPct.toFixed(1)}%` : '',
      r.bundlersPct !== undefined ? `bundlers ${r.bundlersPct.toFixed(1)}%` : '',
      r.devPct !== undefined ? `dev ${r.devPct.toFixed(1)}%` : '',
      r.topHoldersPct !== undefined ? `top holders ${r.topHoldersPct.toFixed(1)}%` : '',
    ].filter(Boolean);
    if (parts.length) detail.push(`${r.symbol ?? 'Token'}: ${parts.join(' · ')}`);
  }
  // A Close-level token risk counts like a strong signal; a Watch like a moderate one. Serious risk is
  // already in the outlook's signals (Token risk −25), so its own Close reason isn't counted twice.
  const serious = !!o?.seriousRisk;
  const closeCount = serious ? Math.max(0, close.length - 1) : close.length;
  if (!sig.length && !risk.length) return { area: 'Holders', pull: 'none', weight: 0, phrase: 'No holder data yet', detail: detail.length ? detail : ['Holder data not in yet.'] };
  const p = pullOf(sig, 0, closeCount * 15 + watch.length * 6);
  const flow = o?.accumulation ? 'Accumulation' : o?.netSellers ? 'Sellers outweigh buyers' : o?.holdersShrinking ? 'Holders shrinking' : o?.recovering ? 'Buyers coming back' : sig.some((s) => s.name === 'Net buyers 1h' && s.points > 0) ? 'Net buyers' : '';
  const warns = serious ? 'Serious token risk' : close.length ? 'Selling by top holders' : watch.length ? `${watch.length} holder warning${watch.length === 1 ? '' : 's'}` : '';
  const phrase = [flow, warns].filter(Boolean).join(' · ') || (p.pull === 'for' ? 'Looking clean' : 'Nothing notable');
  const clause = serious
    ? 'the token has a serious risk flag'
    : p.pull === 'for'
      ? o?.accumulation
        ? 'buyers are absorbing the selling'
        : 'holders look healthy'
      : p.pull === 'against'
        ? close.length
          ? 'top holders are selling'
          : o?.netSellers
            ? 'sellers outweigh buyers'
            : 'the holder picture is risky'
        : 'holders are mixed';
  const flip = serious ? undefined : close.length ? 'the top-holder selling stops' : o?.netSellers ? 'buyers outweigh sellers for the hour' : p.pull === 'for' ? undefined : 'holders start growing';
  return { area: 'Holders', pull: p.pull, weight: p.weight, phrase, detail, clause, flip };
}

function lpsRow(smart: SmartLpSummary | undefined, lps: LpSummary | undefined, saved: boolean): CheckRow {
  const detail: string[] = [];
  if (lps) detail.push(lpLine(lps));
  if (smart) {
    const inRange = smart.inRangeShare !== undefined ? `, ${Math.round(smart.inRangeShare * 100)}% of their ranges in range` : '';
    detail.push(`Smart LP: ${smart.inPool} proven wallet${smart.inPool === 1 ? '' : 's'} in${smart.closing ? `, ${smart.closing} closing` : ''}${inRange}`);
  }
  detail.push('Shown only: not part of the call or the bar until it has been backtested.');
  const known = lps?.known ?? 0;
  const smartIn = smart?.inPool ?? 0;
  const leaving = !!smart && smart.closing > 0 && smart.closing >= smart.inPool;
  if (!lps && !smart) return { area: 'Other LPs', pull: 'none', weight: 0, phrase: saved ? 'Not saved with this check' : "Reading this pool's LPs", detail, displayOnly: true };
  if (leaving) return { area: 'Other LPs', pull: 'against', weight: 0, phrase: 'Proven LPs closing', detail, displayOnly: true };
  const proven = known + smartIn;
  if (proven > 0) return { area: 'Other LPs', pull: 'for', weight: 0, phrase: `${proven} proven LP${proven === 1 ? '' : 's'} in`, detail, displayOnly: true };
  if (lps && !lps.owners) return { area: 'Other LPs', pull: 'mixed', weight: 0, phrase: 'No other LPs yet', detail, displayOnly: true };
  return { area: 'Other LPs', pull: 'mixed', weight: 0, phrase: 'No proven LPs here', detail, displayOnly: true };
}

function feeRow(a: Assessment, quick: HorizonCall | undefined, tpWindowMin: number): CheckRow {
  const g = quick?.gainPct;
  const detail: string[] = [];
  if (g !== undefined) detail.push(`Best reasonable gain in ${tpWindowMin} min: ${signed(g)} (needs +${QUICK_MIN_TP_PCT}% to open)`);
  if (a.pool?.baseFeePct !== undefined) detail.push(`Base fee ${a.pool.baseFeePct}%${a.pool.tvl !== undefined ? ` · TVL $${Math.round(a.pool.tvl).toLocaleString('en-US')}` : ''}`);
  if (a.tp) detail.push(`Fees about $${Math.round(a.tp.feesPerMinUsd * 60).toLocaleString('en-US')}/h for this size now (estimate)`);
  const health = a.reasons.filter((r) => r.criterion === 'Pool health' && r.level !== 'Hold');
  detail.push(...health.map((r) => r.text));
  if (health.length) return { area: 'Fee edge', pull: 'against', weight: 3, phrase: 'Pool flagged', detail, clause: 'the pool itself is flagged' };
  if (g === undefined) return { area: 'Fee edge', pull: 'none', weight: 0, phrase: 'No fee projection', detail: detail.length ? detail : ['Needs price history to project fees.'] };
  const lbl = `${signed(g)} in ${tpWindowMin} min`;
  if (g >= QUICK_MIN_TP_PCT) return { area: 'Fee edge', pull: 'for', weight: g >= 5 ? 3 : 2, phrase: `${lbl} expected`, detail, clause: `fees should earn about ${signed(g, 0)} in ${tpWindowMin} minutes` };
  if (g >= QUICK_MIN_TP_PCT / 2) return { area: 'Fee edge', pull: 'mixed', weight: 1, phrase: `Only ${lbl}`, detail, clause: `fees only promise ${signed(g)} in ${tpWindowMin} minutes`, flip: `the ${tpWindowMin}-minute take profit reaches +${QUICK_MIN_TP_PCT}%` };
  return { area: 'Fee edge', pull: 'against', weight: 2, phrase: `Only ${lbl}`, detail, clause: `fees only promise ${signed(g)} in ${tpWindowMin} minutes`, flip: `the ${tpWindowMin}-minute take profit reaches +${QUICK_MIN_TP_PCT}%` };
}

/** The five rows, always in CHECK_ORDER. */
export function checkRows(i: Pick<CardInputs, 'a' | 'quick' | 'smart' | 'lps' | 'tpWindowMin' | 'saved'>): CheckRow[] {
  return [volumeRow(i.a), priceRow(i.a), holdersRow(i.a), lpsRow(i.smart, i.saved ? undefined : i.lps, !!i.saved), feeRow(i.a, i.quick, i.tpWindowMin)];
}

/** For vs against from the rows that count; both ways splits half and half. */
export function balance(rows: CheckRow[]): CheckCard['bar'] {
  let f = 0;
  let ag = 0;
  for (const r of rows) {
    if (r.displayOnly || r.pull === 'none') continue;
    if (r.pull === 'for') f += r.weight;
    else if (r.pull === 'against') ag += r.weight;
    else {
      f += r.weight / 2;
      ag += r.weight / 2;
    }
  }
  const tot = f + ag;
  if (!tot) return undefined;
  const forPct = Math.round((f / tot) * 100);
  return { forPct, againstPct: 100 - forPct };
}

/** Which way a call leans: Open is for opening; Wait and Don't open are against (for now). */
const agrees = (call: EntryCall, r: CheckRow) => (call === 'Go' ? r.pull === 'for' : r.pull === 'against' || (call === 'Caution' && r.pull === 'mixed'));

/**
 * High = nearly every counted check agrees with the call (all but one at most, at least 3) and past
 * calls like it were right 65%+ of the time; Low = the checks are split, or past calls were right
 * under 55%; Medium otherwise. Fewer than MIN_PAST scored past calls: shown, but they can't make it
 * High or Low by themselves.
 */
export function confidence(call: EntryCall, rows: CheckRow[], past: PastRecord | undefined): Confidence {
  const counted = rows.filter((r) => !r.displayOnly && r.pull !== 'none');
  const agree = counted.filter((r) => agrees(call, r)).length;
  const fr = counted.filter((r) => r.pull === 'for').length;
  const ag = counted.filter((r) => r.pull === 'against').length;
  const mx = counted.filter((r) => r.pull === 'mixed').length;
  const split = fr >= 2 && ag >= 2;
  const enough = !!past && past.total >= MIN_PAST;
  const rate = past && past.total ? past.right / past.total : undefined;
  const strongAgree = counted.length >= 3 && agree >= counted.length - 1 && agree >= 3;
  let level: ConfidenceLevel;
  if (split || (enough && rate! < 0.55) || counted.length < 2) level = 'Low';
  else if (strongAgree && enough && rate! >= 0.65) level = 'High';
  else level = 'Medium';
  const steps = level === 'High' ? (agree === counted.length && rate! >= 0.75 ? 5 : 4) : level === 'Medium' ? 3 : split && enough && rate! < 0.45 ? 1 : 2;

  const word = CALL_LABEL[call];
  const checks = !counted.length
    ? 'No checks have data yet.'
    : split
      ? `Checks are split: ${fr} for, ${ag} against${mx ? `, ${mx} both ways` : ''}.`
      : `${agree} of ${counted.length} counted checks point the same way as the call.`;
  const outcome = call === 'Go' ? 'up' : call === 'Skip' ? 'down' : 'right';
  const pastText = !past || !past.total
    ? `No past ${word} calls scored yet.`
    : call === 'Caution'
      ? `Past Wait calls were right at 20 min ${Math.round(rate! * 100)}% of the time (${past.total} check${past.total === 1 ? '' : 's'}).`
      : `Past ${word} calls were ${outcome} at 20 min ${Math.round(rate! * 100)}% of the time (${past.total} check${past.total === 1 ? '' : 's'}).`;
  const few = past && past.total && !enough ? ` Based on only ${past.total}, so it doesn't count yet.` : '';
  return { level, steps, basis: `${checks} ${pastText}${few}` };
}

/** One plain sentence from the strongest rows that side with the call. */
export function summary(call: EntryCall, rows: CheckRow[], seriousRisk: boolean): string {
  const counted = rows.filter((r) => !r.displayOnly && r.pull !== 'none' && r.clause);
  const side = counted.filter((r) => agrees(call, r)).sort((x, y) => y.weight - x.weight);
  const other = counted.filter((r) => !agrees(call, r) && r.pull !== 'mixed').sort((x, y) => y.weight - x.weight);
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  const join = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}` : (xs[0] ?? ''));
  if (seriousRisk && call === 'Skip') return 'The token has a serious risk flag: a hard stop, whatever the other checks say.';
  if (!side.length) return call === 'Go' ? 'No warning signs found.' : 'Not enough data yet to say more.';
  const main = cap(join(side.slice(0, 2).map((r) => r.clause!)));
  if (call === 'Caution' && other.length) return `${cap(other[0].clause!)}, but ${join(side.slice(0, 2).map((r) => r.clause!))}.`;
  return `${main}.`;
}

/** The longer-hold strip: the 1-4h call and the simulation, with a caveat when they disagree. */
export function longHold(a: Assessment, hold: HorizonCall | undefined, holdMinPProfit: number, call?: EntryCall): CheckCard['long'] {
  if (!hold) return undefined;
  const p = hold.pProfit;
  const text = p !== undefined ? `${Math.round(p * 100)}% chance of profit over ${hold.holdMin && hold.holdMin < 240 ? `~${Math.round(hold.holdMin)} min` : '4h'} (simulation)${hold.gainPct !== undefined ? `, avg ${signed(hold.gainPct)}` : ''}.` : 'No simulation for this pool.';
  let caveat: string | undefined;
  if (call === 'Go' && hold.call !== 'Go') caveat = 'Stay past 30 minutes only while volume holds.';
  else if (p !== undefined && p >= holdMinPProfit && hold.call !== 'Go') {
    caveat = a.outlook?.downtrend ? "Likely too high: the simulation can't see the downtrend." : "Likely too high: the simulation can't see the warning signs above.";
  }
  return { call: hold.call, word: CALL_LABEL[hold.call], text, caveat };
}

/** The whole card model for a check result. */
export function checkCard(i: CardInputs): CheckCard {
  const call = i.quick?.call ?? i.fallback;
  const rows = checkRows(i);
  const serious = !!i.a.outlook?.seriousRisk;
  const flips = rows
    .filter((r) => !r.displayOnly && r.flip && (r.pull === 'against' || r.pull === 'mixed'))
    .sort((x, y) => y.weight - x.weight)
    .slice(0, 3)
    .map((r) => r.flip!);
  return {
    call,
    word: CALL_LABEL[call],
    summary: summary(call, rows, serious),
    rows,
    bar: balance(rows),
    confidence: confidence(call, rows, i.past),
    flip: call === 'Go' || serious || !flips.length ? undefined : { to: call === 'Skip' ? 'Wait' : 'Open', items: flips },
    long: longHold(i.a, i.hold, i.holdMinPProfit, call),
  };
}
