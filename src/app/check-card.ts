import { Assessment, Reason, RecoverySignal } from './models';
import { CALL_LABEL, EntryCall, HorizonCall, MIN_HISTORY_MIN, QUICK_MIN_TP_PCT, historyMinutes } from './poolcheck';
import { SmartLpSummary } from './smart-lp';
import { LpSummary, lpLine } from './known-lps/known-lps';

/**
 * The Pool check card (design E): one 10-30 minute call with a confidence level, a summary
 * sentence, a for/against bar and the same five checks in the same order on every card. The call
 * itself is today's Quick call, unchanged; everything here explains it.
 *
 * The call comes from rules (any Close-level reason is Don't open, any Watch-level one is Wait), so
 * each reason that decided it is put in its row first: that row is marked as deciding the call,
 * points against it, is named in the summary and gives the "would change if" conditions. The point
 * totals then only set how strongly the other rows lean.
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
  /** One of its reasons made the call Wait or Don't open. */
  decides?: boolean;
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
  /** "Would change to Open if" and its conditions; none on Open. A note instead when nothing quick would change it. */
  flip?: { to: string; items: string[]; note?: string };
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
  /** An older result's reasons (its single call), used when there is no Quick call. */
  fallbackReasons?: string[];
  smart?: SmartLpSummary;
  lps?: LpSummary;
  /** A saved copy (check log): the live LP reading isn't about then, so it's left out. */
  saved?: boolean;
  /** The same call's track record (Track record tab), for the confidence. */
  past?: PastRecord;
  tpWindowMin: number;
  /** Hold gate: chance of profit needed (0-1). */
  holdMinPProfit: number;
  /** SOL price, USD, for the fee line in SOL. */
  solUsd?: number;
}

/** Fewer scored past calls than this: shown, but not enough for High (or for Low on its own). */
export const MIN_PAST = 30;

const usdMin = (n: number) => (n >= 1000 ? `$${(n / 1000).toFixed(1)}k/min` : `$${Math.round(n)}/min`);
const signed = (n: number, d = 1) => `${n >= 0 ? '+' : ''}${n.toFixed(d)}%`;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** Point totals to weight dots: under 6 = 1, 6-12 = 2, over 12 = 3. */
export const weightOf = (points: number) => (points > 12 ? 3 : points >= 6 ? 2 : 1);

/** A token-risk reason in a few words, with what would clear it (none for what doesn't change in minutes). */
export function riskWords(text: string): { short: string; clause: string; flip?: string } {
  const t = text.replace(/^[^:]+:\s*/, '');
  const pct = (re: RegExp) => t.match(re)?.[1];
  if (/RugCheck risk score/i.test(t)) return { short: 'High RugCheck score', clause: 'RugCheck rates the token high risk' };
  if (/Coordinated selling|is selling|are selling|sold/i.test(t)) return { short: 'Holder group selling', clause: 'a group of top holders is selling', flip: 'the holder group stops selling' };
  if (/snipers hold/i.test(t)) return { short: `Snipers hold ${pct(/([\d.]+)%/) ?? ''}%`, clause: 'snipers still hold a lot', flip: 'the snipers sell down' };
  if (/bundlers hold/i.test(t)) return { short: 'Bundlers hold a lot', clause: 'bundlers hold a lot of supply', flip: 'the bundlers sell down' };
  if (/insiders hold/i.test(t)) return { short: 'Insiders hold a lot', clause: 'insiders hold a lot of supply', flip: 'the insiders sell down' };
  if (/top holders hold/i.test(t)) return { short: 'Top holders hold a lot', clause: 'a few wallets hold much of the supply' };
  if (/developer holds/i.test(t)) return { short: 'Dev holds a lot', clause: 'the developer holds a lot' };
  if (/holder cluster/i.test(t)) return { short: 'Large holder cluster', clause: 'one operator seems to hold a lot', flip: 'the holder cluster shrinks' };
  if (/mint authority/i.test(t)) return { short: 'Mint authority on', clause: 'the token can still be minted' };
  if (/freeze authority/i.test(t)) return { short: 'Freeze authority on', clause: 'the token can still be frozen' };
  if (/fresh wallets/i.test(t)) return { short: 'Many fresh wallets', clause: 'many holders are fresh wallets' };
  if (/rat \(insider\) traders/i.test(t)) return { short: 'Insider trading', clause: 'insider traders make up much of the volume' };
  if (/bundler bots/i.test(t)) return { short: 'Bundler bots trading', clause: 'bundler bots make up much of the volume' };
  if (/rug ratio/i.test(t)) return { short: 'High GMGN rug ratio', clause: 'GMGN rates the rug risk high' };
  if (/organic score/i.test(t)) return { short: 'Low organic score', clause: 'much of the volume may be bots' };
  if (/suspicious/i.test(t)) return { short: 'Marked suspicious', clause: 'Jupiter marks the token as suspicious' };
  return { short: 'Risk flag', clause: 'the token has a risk flag' };
}

/** Which row a reason that decided the call belongs to. */
type Decider = { area: CheckArea; text: string; level: 'Skip' | 'Caution' };

function deciders(a: Assessment, call: EntryCall, reasons: string[]): Decider[] {
  if (call === 'Go') return [];
  const byText = new Map(a.reasons.map((r) => [r.text, r] as const));
  const out: Decider[] = [];
  for (const text of reasons) {
    if (text.startsWith('+')) continue;
    const r = byText.get(text);
    // A Don't open lists its Wait-level reasons too; only the Don't open ones decided it.
    const level: Decider['level'] = r?.level === 'Close' || /^Serious token risk|Recovery outlook is Unlikely/.test(text) ? 'Skip' : 'Caution';
    if (call === 'Skip' && level !== 'Skip') continue;
    let area: CheckArea | undefined;
    if (r?.criterion === 'Volume' || /No recent candle data|Volume is fading fast: half-life/.test(text)) area = 'Volume';
    else if (r?.criterion === 'Pool health' || /Best reasonable gain in/.test(text)) area = 'Fee edge';
    else if (/minutes of price history/.test(text)) area = 'Price';
    else if (r?.criterion === 'Token risk') area = /price down \d+% in 24h/.test(text) ? 'Price' : 'Holders';
    else if (/^Serious token risk/.test(text)) area = 'Holders';
    else if (/Recovery outlook is (Unlikely|Uncertain)/.test(text)) area = outlookArea(a);
    if (area) out.push({ area, text, level });
  }
  return out;
}

/** The outlook's label is a sum of price and holder signals: it counts against whichever is weaker. */
function outlookArea(a: Assessment): CheckArea {
  const sum = (re: RegExp) => (a.outlook?.signals ?? []).filter((s) => re.test(s.name)).reduce((t, s) => t + s.points, 0);
  return sum(PRICE) <= sum(HOLDERS) ? 'Price' : 'Holders';
}

/** Splits a reason list by level. */
function byLevel(rs: Reason[]) {
  return { close: rs.filter((r) => r.level === 'Close'), watch: rs.filter((r) => r.level === 'Watch'), hold: rs.filter((r) => r.level === 'Hold') };
}

/** Every Volume row goes through decided(), so a Volume reason that decided the call always shows against. */
function volumeRow(a: Assessment, dec: Decider[]): CheckRow {
  return decided(volumeRead(a, dec), dec);
}

function volumeRead(a: Assessment, dec: Decider[]): CheckRow {
  const rs = a.reasons.filter((r) => r.criterion === 'Volume');
  const { close, watch, hold } = byLevel(rs);
  const detail: string[] = [];
  const tv = a.tokenVolume;
  if (tv) detail.push(`Token (all DEXes) ${usdMin(tv.perMin5m)} last 5m${tv.poolPerMin !== undefined ? ` · this pool ${usdMin(tv.poolPerMin)}` : ''}`);
  detail.push(...rs.map((r) => r.text));
  const half = a.tp?.halfLifeMin;
  const fadingFast = half !== undefined && half < 45;
  if (fadingFast) detail.push(`Volume half-life ${Math.round(half!)} minutes.`);
  const noCandles = dec.some((d) => /No recent candle data/.test(d.text));
  if (noCandles || (!rs.length && !tv && !fadingFast)) {
    if (noCandles) return { area: 'Volume', pull: 'mixed', weight: 1, phrase: 'No candle data', detail: [...detail, 'No recent candles for this pool.'], clause: 'there is no candle data yet', flip: 'candle data comes in for the pool' };
    return { area: 'Volume', pull: 'none', weight: 0, phrase: a.pace ? 'No volume read yet' : 'No candle data', detail: detail.length ? detail : ['No volume read yet.'] };
  }
  const has = (re: RegExp, list: Reason[]) => list.some((r) => re.test(r.text));
  const positive = hold.filter((r) => /Busy token|spiking|still busy|normal for this pool/.test(r.text));
  const busy = positive.length > 0;
  // Any Close or Watch volume reason (or fast fading) decides against opening, whatever else is busy.
  if (close.length) {
    return { area: 'Volume', pull: 'against', weight: 3, phrase: busy ? 'Busy, but leaving fast' : 'Leaving fast', detail, clause: 'volume is leaving fast', flip: 'volume stops falling for 15 minutes' };
  }
  if (watch.length || fadingFast) {
    const phrase = has(/leaving/, watch) ? 'Leaving, not confirmed yet' : has(/No recent volume/, watch) ? 'No recent volume' : busy ? 'Busy, but fading' : 'Fading';
    const clause = phrase === 'No recent volume' ? 'there is no recent volume' : busy ? 'volume is busy but fading' : 'volume is fading';
    return { area: 'Volume', pull: 'against', weight: 2, phrase, detail, clause, flip: phrase === 'No recent volume' ? 'volume comes back to the pool' : 'volume holds steady for 10 minutes' };
  }
  if (busy) {
    const strong = has(/spiking/, positive) || has(/Busy token/, positive);
    const phrase = has(/spiking/, positive) ? 'Spiking' : has(/Busy token|still busy/, positive) ? 'Busy' : 'Normal for this pool';
    return { area: 'Volume', pull: 'for', weight: strong ? 3 : 1, phrase, detail, clause: strong ? 'volume is strong' : 'volume is steady' };
  }
  return { area: 'Volume', pull: 'mixed', weight: 1, phrase: has(/quiet/, hold) ? 'Quiet' : 'Steady', detail, clause: 'volume is quiet', flip: 'volume picks up' };
}

const PRICE = /^(Price trend|Lows|Last |Off the 6h high|Fib|From ATH|From pool high)/;
const HOLDERS = /^(Buy\/sell|Net buyers|Holders|Accumulation|Smart money|Trending|Token risk)/;

/** Sums a group's points; both signs and a small total = both ways. */
function pullOf(signals: RecoverySignal[], extraMinus = 0): { pull: Pull; weight: number; sum: number } {
  const plus = signals.filter((s) => s.points > 0).reduce((t, s) => t + s.points, 0);
  const minus = -signals.filter((s) => s.points < 0).reduce((t, s) => t + s.points, 0) + extraMinus;
  const sum = plus - minus;
  if (!plus && !minus) return { pull: 'mixed', weight: 1, sum };
  if (plus && minus && Math.abs(sum) < 6) return { pull: 'mixed', weight: weightOf(Math.max(plus, minus)), sum };
  return { pull: sum > 0 ? 'for' : 'against', weight: weightOf(Math.abs(sum)), sum };
}

/** A row a deciding reason sits in: against, at least as heavy as the reason's level. */
function decided(row: CheckRow, dec: Decider[]): CheckRow {
  if (!dec.length) return row;
  const min = dec.some((d) => d.level === 'Skip') ? 3 : 2;
  return { ...row, pull: 'against', weight: Math.max(row.weight, min), decides: true };
}

function priceRow(a: Assessment, dec: Decider[]): CheckRow {
  const o = a.outlook;
  const sig = (o?.signals ?? []).filter((s) => PRICE.test(s.name));
  const hist = historyMinutes(a.pace);
  const detail = sig.map((s) => `${s.name}: ${s.value}`);
  if (o) detail.push(`Recovery outlook ${o.label} (${o.score}/100${o.scoreFrom === 'hand' || !o.scoreFrom ? ', hand-set' : ''}).`);
  const young = !!a.pace && hist < MIN_HISTORY_MIN;
  if (young) detail.push(`Only ${Math.round(hist)} minutes of price history: too new to judge (needs ${MIN_HISTORY_MIN}).`);
  const drop = dec.find((d) => /price down \d+% in 24h/.test(d.text));
  if (drop) detail.push(drop.text);
  const outlookDec = dec.find((d) => /Recovery outlook/.test(d.text));
  if (outlookDec) detail.push(`${outlookDec.text} Its weaker side is price.`);
  if (young && !sig.length) {
    return decided({ area: 'Price', pull: 'mixed', weight: 1, phrase: `Too new to judge (${Math.round(hist)} min)`, detail, clause: 'the pool is too new to judge', flip: `the pool has ${MIN_HISTORY_MIN} minutes of price history` }, dec);
  }
  if (!sig.length && !dec.length) return { area: 'Price', pull: 'none', weight: 0, phrase: a.pace ? 'No price read yet' : 'No candle data', detail: detail.length ? detail : ['No price history yet.'] };
  const p = pullOf(sig);
  const lows = sig.find((s) => s.name === 'Lows');
  const trend = sig.find((s) => s.name.startsWith('Price trend'));
  const higher = !!lows && lows.points > 0;
  const lowWord = lows ? (higher ? 'Higher lows' : 'Lower lows') : '';
  const trendWord = trend ? (trend.points > 0 ? 'trending up' : trend.points < 0 ? 'falling' : 'flat') : '';
  let phrase = cap([lowWord, trendWord].filter(Boolean).join(', ') || (p.pull === 'for' ? 'Holding up' : p.pull === 'against' ? 'Weak' : 'No clear direction'));
  if (drop) phrase = 'Down hard in 24h';
  else if (young) phrase = `${phrase} · only ${Math.round(hist)} min of history`;
  const clause = drop
    ? 'price is down hard over 24 hours'
    : young
      ? 'the pool is too new to judge'
      : p.pull === 'for'
        ? higher ? 'price is making higher lows' : 'price is holding up'
        : p.pull === 'against' || outlookDec
          ? lows && !higher ? 'price keeps making lower lows' : 'price is falling'
          : "price hasn't picked a direction";
  const flip = young ? `the pool has ${MIN_HISTORY_MIN} minutes of price history` : !higher ? 'price makes a higher low on the 1-minute chart' : 'the 1-hour price trend turns flat or up';
  return decided({ area: 'Price', pull: p.pull, weight: p.weight, phrase, detail, clause, flip: p.pull === 'for' && !dec.length ? undefined : flip }, dec);
}

function holdersRow(a: Assessment, dec: Decider[]): CheckRow {
  const o = a.outlook;
  const sig = (o?.signals ?? []).filter((s) => HOLDERS.test(s.name));
  const risk = a.reasons.filter((r) => r.criterion === 'Token risk' && !/price down \d+% in 24h/.test(r.text));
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
  const outlookDec = dec.find((d) => /Recovery outlook/.test(d.text));
  if (outlookDec) detail.push(`${outlookDec.text} Its weaker side is holders.`);
  const serious = !!o?.seriousRisk;
  if (!sig.length && !risk.length && !dec.length) return { area: 'Holders', pull: 'none', weight: 0, phrase: 'No holder data yet', detail: detail.length ? detail : ['Holder data not in yet.'] };
  // Serious risk is already in the outlook's signals (Token risk −25); the other flags add their own weight.
  const p = pullOf(sig, close.length * 15 + watch.length * 6);
  // The flags that decided the call, in words (the first two).
  const deciding = [...close, ...watch].filter((r) => dec.some((d) => d.text === r.text));
  const flags = (deciding.length ? deciding : [...close, ...watch]).map((r) => riskWords(r.text));
  const flow = o?.accumulation ? 'Accumulation' : o?.netSellers ? 'Sellers outweigh buyers' : o?.holdersShrinking ? 'Holders shrinking' : o?.recovering ? 'Buyers coming back' : sig.some((s) => s.name === 'Net buyers 1h' && s.points > 0) ? 'Net buyers' : '';
  const warn = serious ? 'Serious token risk' : flags.length ? flags.slice(0, 2).map((f) => f.short).join(' · ') : '';
  const phrase = [warn, flow].filter(Boolean).join(' · ') || (p.pull === 'for' ? 'Looking clean' : 'Nothing notable');
  const clause = serious
    ? 'the token has a serious risk flag'
    : flags.length
      ? flags[0].clause
      : p.pull === 'for'
        ? o?.accumulation ? 'buyers are absorbing the selling' : 'holders look healthy'
        : p.pull === 'against' || outlookDec
          ? o?.netSellers ? 'sellers outweigh buyers' : 'holders are thinning'
          : 'holders are mixed';
  const flip = serious ? undefined : flags.length ? (flags.find((f) => f.flip)?.flip ?? `the ${flags[0].short.toLowerCase()} warning clears`) : o?.netSellers ? 'buyers outweigh sellers for the hour' : p.pull === 'for' && !dec.length ? undefined : 'holders start growing';
  return decided({ area: 'Holders', pull: p.pull, weight: p.weight, phrase, detail, clause, flip }, dec);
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

function feeRow(a: Assessment, quick: HorizonCall | undefined, tpWindowMin: number, solUsd: number | undefined, dec: Decider[]): CheckRow {
  const g = quick?.gainPct;
  const detail: string[] = [];
  if (g !== undefined) detail.push(`Best reasonable gain in ${tpWindowMin} min: ${signed(g)} (needs +${QUICK_MIN_TP_PCT}% to open)`);
  if (a.pool?.baseFeePct !== undefined) detail.push(`Base fee ${a.pool.baseFeePct}%${a.pool.tvl !== undefined ? ` · TVL $${Math.round(a.pool.tvl).toLocaleString('en-US')}` : ''}`);
  if (a.tp && solUsd) detail.push(`Fees about ${((a.tp.feesPerMinUsd * 60) / solUsd).toFixed(3)} SOL/h for this size now (estimate, before price moves)`);
  const health = a.reasons.filter((r) => r.criterion === 'Pool health' && r.level !== 'Hold');
  detail.push(...health.map((r) => r.text));
  if (health.length) return decided({ area: 'Fee edge', pull: 'against', weight: 3, phrase: 'Pool flagged', detail, clause: 'the pool itself is flagged' }, dec);
  if (g === undefined) return { area: 'Fee edge', pull: 'none', weight: 0, phrase: 'No fee projection', detail: detail.length ? detail : ['Needs price history to project fees.'] };
  const lbl = `${signed(g)} in ${tpWindowMin} min`;
  if (g >= QUICK_MIN_TP_PCT) return { area: 'Fee edge', pull: 'for', weight: g >= 5 ? 3 : 2, phrase: `${lbl} expected`, detail, clause: `fees should earn about ${signed(g, 0)} in ${tpWindowMin} minutes` };
  // Under the +2% Quick minimum an Open becomes a Wait, so it always counts against.
  return decided({ area: 'Fee edge', pull: 'against', weight: g >= QUICK_MIN_TP_PCT / 2 ? 1 : 2, phrase: `Only ${lbl}`, detail, clause: `fees only promise ${signed(g)} in ${tpWindowMin} minutes`, flip: `the ${tpWindowMin}-minute take profit reaches +${QUICK_MIN_TP_PCT}%` }, dec);
}

/** The five rows, always in CHECK_ORDER, with the reasons that decided the call placed in theirs. */
export function checkRows(i: Pick<CardInputs, 'a' | 'quick' | 'fallback' | 'fallbackReasons' | 'smart' | 'lps' | 'tpWindowMin' | 'saved' | 'solUsd'>): CheckRow[] {
  const call = i.quick?.call ?? i.fallback;
  const dec = deciders(i.a, call, i.quick?.reasons ?? i.fallbackReasons ?? []);
  const of = (area: CheckArea) => dec.filter((d) => d.area === area);
  return [
    volumeRow(i.a, of('Volume')),
    priceRow(i.a, of('Price')),
    holdersRow(i.a, of('Holders')),
    lpsRow(i.smart, i.saved ? undefined : i.lps, !!i.saved),
    feeRow(i.a, i.quick, i.tpWindowMin, i.solUsd, of('Fee edge')),
  ];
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

/**
 * Whether a row agrees with the call. Open: it pulls for. Don't open: it pulls against. Wait: it
 * leans against but not strongly (both ways, or against at weight 1-2); a heavy against row points
 * to Don't open instead, and a for row to Open.
 */
const agrees = (call: EntryCall, r: CheckRow) =>
  call === 'Go' ? r.pull === 'for' : call === 'Skip' ? r.pull === 'against' : r.pull === 'mixed' || (r.pull === 'against' && r.weight < 3);

/**
 * High = nearly every counted check agrees with the call (all but one at most, and at least 3) and
 * past calls like it were right 65%+ of the time over MIN_PAST or more scored; Low = the checks are
 * split, or past calls were right under 55% over MIN_PAST or more, or under two checks have data;
 * Medium otherwise. With fewer than MIN_PAST scored past calls it can't be High, so until the
 * journal has enough it shows at most Medium; the basis line says so.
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
  const pc = rate !== undefined ? Math.round(rate * 100) : 0;
  const n = past ? `${past.total} check${past.total === 1 ? '' : 's'}` : '';
  const pastText = !past || !past.total
    ? `No past ${word} calls scored yet.`
    : call === 'Go'
      ? `Past Open calls made money by 20 min ${pc}% of the time (${n}).`
      : call === 'Skip'
        ? `Past Don't open calls would have lost by 20 min ${pc}% of the time (${n}).`
        : `Past Wait calls missed no clear gain by 20 min ${pc}% of the time (${n}).`;
  const few = past && past.total && !enough ? ` Based on only ${past.total}: it takes ${MIN_PAST} before the confidence can be High.` : '';
  return { level, steps, basis: `${checks} ${pastText}${few}` };
}

/** One plain sentence: what decided the call first, then what speaks the other way. */
export function summary(call: EntryCall, rows: CheckRow[], seriousRisk: boolean): string {
  const counted = rows.filter((r) => !r.displayOnly && r.pull !== 'none' && r.clause);
  const heavy = (xs: CheckRow[]) => [...xs].sort((x, y) => y.weight - x.weight);
  const join = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}` : (xs[0] ?? ''));
  if (seriousRisk && call === 'Skip') return 'The token has a serious risk flag: a hard stop, whatever the other checks say.';
  if (call === 'Go') {
    const forRows = heavy(counted.filter((r) => r.pull === 'for'));
    const against = heavy(counted.filter((r) => r.pull === 'against'));
    if (!forRows.length) return against.length ? `Nothing blocks an Open, though ${against[0].clause}.` : 'No warning signs found.';
    return `${cap(join(forRows.slice(0, 2).map((r) => r.clause!)))}${against.length ? `, though ${against[0].clause}` : ''}.`;
  }
  const deciding = heavy(counted.filter((r) => r.decides));
  const lead = deciding.length ? deciding : heavy(counted.filter((r) => r.pull === 'against'));
  if (!lead.length) return 'Not enough data yet to say more.';
  const good = heavy(counted.filter((r) => r.pull === 'for'));
  return `${cap(join(lead.slice(0, 2).map((r) => r.clause!)))}${good.length ? `, though ${good[0].clause}` : ''}.`;
}

/** The longer-hold strip: the 1-4h call and the simulation, with a caveat when they disagree. */
export function longHold(a: Assessment, hold: HorizonCall | undefined, holdMinPProfit: number, call?: EntryCall): CheckCard['long'] {
  if (!hold) return undefined;
  const p = hold.pProfit;
  const text = p !== undefined ? `${Math.round(p * 100)}% chance of profit over ${hold.holdMin && hold.holdMin < 240 ? `~${Math.round(hold.holdMin)} min` : '4h'} (simulation)${hold.gainPct !== undefined ? `, avg ${signed(hold.gainPct)}` : ''}.` : 'No simulation for this pool.';
  let caveat: string | undefined;
  if (call === 'Go' && hold.call === 'Caution') caveat = 'Stay past 30 minutes only while volume holds.';
  else if (call === 'Go' && hold.call === 'Skip') caveat = "The longer view says Don't open: plan to be out within 30 minutes.";
  else if (call && call !== 'Go' && hold.call === 'Go') caveat = 'The longer hold looks fine, but the checks above say not now.';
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
  const heavy = (xs: CheckRow[]) => [...xs].sort((x, y) => y.weight - x.weight);
  // Conditions: the rows that decided the call first, then the other rows against.
  const flipRows = [...heavy(rows.filter((r) => r.decides)), ...heavy(rows.filter((r) => !r.decides && !r.displayOnly && (r.pull === 'against' || r.pull === 'mixed')))];
  const items = [...new Set(flipRows.map((r) => r.flip).filter((f): f is string => !!f))].slice(0, 3);
  let flip: CheckCard['flip'];
  if (call !== 'Go') {
    const to = call === 'Skip' ? 'Wait' : 'Open';
    flip = serious
      ? { to, items: [], note: 'Nothing quick would change this: the serious token risk is a hard stop.' }
      : items.length
        ? { to, items }
        : { to, items: [], note: "Nothing on this card would change it soon: the flags that decided it don't clear in minutes." };
  }
  return {
    call,
    word: CALL_LABEL[call],
    summary: summary(call, rows, serious),
    rows,
    bar: balance(rows),
    confidence: confidence(call, rows, i.past),
    flip,
    long: longHold(i.a, i.hold, i.holdMinPProfit, call),
  };
}
