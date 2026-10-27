import { Assessment, RecoveryOutlook, Thresholds, VolumePace } from './models';

/**
 * Live stay-or-close call for an open position, refreshed by the fast volume check. It stays
 * consistent with the card's verdict: falling volume alone never makes it Close; price or holders
 * have to agree (the same rule as the card). When volume is leaving and the rest is only borderline,
 * it says "Close soon".
 */

export type LiveLevel = 'Stay' | 'Watch' | 'Close soon' | 'Close';
export const LEVEL_RANK: Record<LiveLevel, number> = { Stay: 0, Watch: 1, 'Close soon': 2, Close: 3 };

export interface VolumeTrend {
  /** Volume per minute over the last `minutes`, vs the same span just before, as a ratio. */
  ratio: number;
  minutes: number;
  /** "volume down 40% in the last 10 min" / "volume back up 2.1× in 5 min" / "volume steady". */
  text: string;
}

/** Volume in [from, to) seconds, from completed candles. */
function sum(candles: VolumePace['candles'], from: number, to: number): number {
  return candles.filter((c) => c.t >= from && c.t < to).reduce((s, c) => s + c.volume, 0);
}

/**
 * Short volume trend: the last 5 and 10 minutes against the 5 and 10 minutes before. A jump in the
 * last 5 minutes is reported first (volume returning); otherwise the 10-minute change.
 */
export function volumeTrend(pace: VolumePace | undefined): VolumeTrend | undefined {
  if (!pace || !pace.candles.length) return undefined;
  const res = pace.resolutionSec;
  const end = pace.candles[pace.candles.length - 1].t + res;
  const span = (min: number) => {
    const s = Math.max(min * 60, res);
    const recent = sum(pace.candles, end - s, end);
    const before = sum(pace.candles, end - 2 * s, end - s);
    return { ratio: before > 0 ? recent / before : recent > 0 ? Infinity : 1, minutes: s / 60 };
  };
  const five = span(5);
  const ten = span(10);
  if (five.ratio >= 1.5 && Number.isFinite(five.ratio)) {
    return { ...five, text: `volume back up ${five.ratio.toFixed(1)}× in ${five.minutes} min` };
  }
  if (!Number.isFinite(ten.ratio)) return { ratio: ten.ratio, minutes: ten.minutes, text: `volume restarting after a quiet ${ten.minutes} min` };
  const pct = Math.round((ten.ratio - 1) * 100);
  const text =
    Math.abs(pct) < 10
      ? `volume steady over the last ${ten.minutes} min`
      : pct < 0
        ? `volume down ${-pct}% in the last ${ten.minutes} min`
        : `volume up ${pct}% in the last ${ten.minutes} min`;
  return { ...ten, text };
}

/**
 * Live pace: volume per minute over the last `recentMin` minutes vs the 30 minutes before. Steadier
 * than the card's 1-2 minute window, which swings on single quiet minutes.
 */
export function livePaceRatio(pace: VolumePace | undefined, recentMin = 5): number | undefined {
  if (!pace || !pace.candles.length) return undefined;
  const res = pace.resolutionSec;
  const end = pace.candles[pace.candles.length - 1].t + res;
  const r = Math.max(recentMin * 60, res);
  const recent = sum(pace.candles, end - r, end) / (r / 60);
  const base = sum(pace.candles, end - r - 1800, end - r) / 30;
  return base > 0 ? recent / base : undefined;
}

export interface LiveCall {
  level: LiveLevel;
  /** One line: why. */
  reason: string;
  trend?: VolumeTrend;
  /** Recent pace vs the 30-minute baseline (1 = same). */
  paceRatio?: number;
  /** What the level rests on: live volume, or the last full check's reasons. */
  cause?: 'volume' | 'check';
}

/** What, besides volume, says the token is still going down (mirrors the card's rule). */
function confirmations(o: RecoveryOutlook | undefined): string[] {
  if (!o) return [];
  return [
    o.downtrend ? 'price still falling with no higher low' : '',
    o.holdersShrinking ? 'holders leaving' : '',
    o.netSellers ? 'sellers outweigh buyers' : '',
    o.seriousRisk ? 'serious token risk' : '',
  ].filter(Boolean);
}

/**
 * `paceRatio` is the live recent-vs-baseline volume pace (from the fast check's candles). The card's
 * own verdict and recovery outlook come from the last full check.
 */
export function liveCall(a: Assessment, paceRatio: number | undefined, trend: VolumeTrend | undefined, t: Thresholds, now = Date.now()): LiveCall {
  const o = a.outlook;
  const drop = paceRatio === undefined ? 0 : (1 - paceRatio) * 100;
  const pace = paceRatio === undefined ? '' : `last 5 min at ${Math.round(paceRatio * 100)}% of the 30-min pace`;
  const base = { trend, paceRatio };
  if (a.verdict === 'Close') {
    const why = a.reasons.find((r) => r.level === 'Close')?.text ?? 'close signals on the last full check';
    return { ...base, level: 'Close', reason: why };
  }
  if (paceRatio !== undefined && drop >= t.volumeFadeClosePct) {
    const confirm = confirmations(o);
    if (confirm.length) return { ...base, level: 'Close', reason: `Volume leaving (${pace}) and ${confirm.join(', ')}.` };
    if (!o || o.label !== 'Likely') {
      return { ...base, level: 'Close soon', reason: `Volume leaving (${pace}); price and holders are borderline${o ? ` (outlook ${o.label}, ${o.score}/100)` : ''}.` };
    }
    return { ...base, level: 'Watch', reason: `Volume leaving (${pace}), but the recovery outlook is Likely (${o.score}/100).` };
  }
  // A position younger than minAlertAgeMin gets no fading heads-up yet (Close signals above still apply).
  const since = a.holding.runStart ?? a.holding.openedAt;
  const young = since !== undefined && now - since < t.minAlertAgeMin * 60_000;
  if (paceRatio !== undefined && drop >= t.volumeFadeWatchPct && !young) {
    return { ...base, level: 'Watch', cause: 'volume', reason: `Volume fading (${pace}).` };
  }
  if (a.verdict === 'Watch') {
    const why = a.reasons.find((r) => r.level === 'Watch')?.text ?? 'watch signals on the last full check';
    return { ...base, level: 'Watch', cause: 'check', reason: why };
  }
  return { ...base, level: 'Stay', reason: pace ? `Volume holding up (${pace}).` : 'Nothing flagged.' };
}

/** What the horizon mode reads for one position: its band, the pool's own drift and the price trend. */
export interface HorizonRead {
  band: import('./horizon').Band;
  drift?: import('./drift').Drift;
  trend?: import('./indicators').TrendState;
  /** Bars in a row that were at least 2 usual swings quieter than normal (persistence). */
  quietStreak: number;
  waiting?: boolean;
  /** No volume call: the newest candle is this many minutes old (stale), or only coarser candles were available. */
  staleMin?: number;
  coarser?: boolean;
}

/** Bars in a row needed before a quiet spell is called (one bar of the band's size each). */
export const QUIET_BARS = 2;
/** Usual swings (MAD of log volume) below this pool's median for a Watch, and for Close soon. */
export const QUIET_Z = -2;
export const LEAVING_Z = -3;

/** "40m", "5h", "2d": rounded to the unit that reads best. */
const span = (min: number) => (min < 120 && min % 60 !== 0 ? `${Math.round(min)}m` : min < 120 ? `${min / 60}h` : min < 2880 ? `${Math.round(min / 60)}h` : `${Math.round(min / 1440)}d`);

/** "Trend: down on 5m, flipped 40m ago, under the 20 EMA". */
export function trendText(tr: import('./indicators').TrendState | undefined, label: string, nowSec: number): string | undefined {
  if (!tr) return undefined;
  const ago = tr.flippedAt !== undefined ? `, flipped ${span(Math.max(1, Math.round((nowSec - tr.flippedAt) / 60)))} ago` : '';
  const emaText = tr.aboveEma === undefined ? '' : tr.aboveEma ? ', over the 20 EMA' : ', under the 20 EMA';
  return `Trend ${tr.dir} on ${label}${ago}${emaText}`;
}

/** Why there's no volume call for a read without drift: stale data, only coarser candles, or too little history. */
export function noVolumeRead(r: HorizonRead): string {
  if (r.staleMin !== undefined) return `No volume call: the newest ${r.band.label} candle is ${Math.round(r.staleMin)} min old.`;
  if (r.coarser) return `No volume call: ${r.band.label} candles unavailable right now (rate limited), retrying.`;
  return `Not enough ${r.band.label} history to judge this pool's normal volume yet.`;
}

/** "volume down 55% vs this pool's 24h median over the last 1h, 2.6× its usual swing (15m candles)". */
export function horizonWhere(r: HorizonRead): string {
  const d = r.drift;
  const b = r.band;
  if (!d) return '';
  // The baseline actually covered (a younger pool, or a backup source, has less history than the band asks for).
  const covered = Math.min(b.baselineMin, ((d.n + Math.round((b.recentMin * 60) / b.resolutionSec) - 1) * b.resolutionSec) / 60);
  return `volume ${d.ratio >= 1 ? 'up' : 'down'} ${Math.round(Math.abs(1 - d.ratio) * 100)}% vs this pool's ${span(covered)} median over the last ${span(b.recentMin)}, ${Math.abs(d.z).toFixed(1)}× its usual swing (${b.label} candles)`;
}

/**
 * Live call in horizon mode: volume is judged against this pool's own normal drift on the
 * position's band (horizon.ts, drift.ts), and the price trend on the same candles decides how
 * serious a quiet spell is. Crash alerts (fast drop, sell-offs) are separate and unchanged.
 */
export function horizonCall(a: Assessment, r: HorizonRead, nowSec = Date.now() / 1000): LiveCall {
  const o = a.outlook;
  if (a.verdict === 'Close') {
    const why = a.reasons.find((x) => x.level === 'Close')?.text ?? 'close signals on the last full check';
    return { level: 'Close', reason: why };
  }
  const d = r.drift;
  const b = r.band;
  const tr = r.trend;
  const trendDown = !!tr && (tr.dir === 'down' || tr.aboveEma === false);
  const trendUp = !!tr && tr.dir === 'up' && tr.aboveEma !== false;
  const where = horizonWhere(r);
  const tt = trendText(tr, b.label, nowSec);
  const suffix = tt ? ` ${tt}.` : '';
  if (d && d.z <= LEAVING_Z && r.quietStreak >= QUIET_BARS && trendDown && !r.waiting) {
    const confirm = confirmations(o);
    if (confirm.length) return { level: 'Close', cause: 'volume', reason: `Volume leaving: ${where}, and ${confirm.join(', ')}.${suffix}` };
    return { level: 'Close soon', cause: 'volume', reason: `Volume leaving: ${where}.${suffix}` };
  }
  if (d && d.z <= QUIET_Z && r.quietStreak >= QUIET_BARS && !r.waiting) {
    return { level: 'Watch', cause: 'volume', reason: `Volume fading: ${where}${trendUp ? '; trend intact' : ''}.${suffix}` };
  }
  if (a.verdict === 'Watch') {
    const why = a.reasons.find((x) => x.level === 'Watch')?.text ?? 'watch signals on the last full check';
    return { level: 'Watch', cause: 'check', reason: why };
  }
  if (!d) return { level: 'Stay', reason: `${noVolumeRead(r)}${suffix}` };
  return { level: 'Stay', reason: d.z <= QUIET_Z ? `Volume quiet (${where}); waiting for it to persist.${suffix}` : `Volume normal for this pool (${where}).${suffix}` };
}

/** Kinds of live alert, each with its own cooldown per position. */
export type AlertKind = 'fading' | 'watch' | 'close-soon' | 'close' | 'returning';

export interface AlertDecision {
  kind: AlertKind;
  title: string;
  body: string;
}

/**
 * Which alert (if any) a change of live call deserves: an early "fading" heads-up when a position
 * leaves Stay, "close soon" and "close" as it gets worse, and "volume returning" when it improves
 * back with volume jumping. Cooldowns are applied by the caller.
 */
export function alertFor(name: string, prev: LiveCall | undefined, next: LiveCall): AlertDecision | undefined {
  const was = prev ? LEVEL_RANK[prev.level] : 0;
  const now = LEVEL_RANK[next.level];
  if (now > was) {
    if (next.level === 'Close') return { kind: 'close', title: `Close ${name}`, body: next.reason };
    if (next.level === 'Close soon') return { kind: 'close-soon', title: `Close soon: ${name}`, body: next.reason };
    // Titled by its cause: a Watch from the last full check isn't "volume fading".
    if (next.cause === 'check') return { kind: 'watch', title: `Watch: ${name}`, body: next.reason };
    return { kind: 'fading', title: `Volume fading: ${name}`, body: `${next.reason}${next.trend ? ` ${cap(next.trend.text)}.` : ''}` };
  }
  if (prev && now < was && next.trend && next.trend.ratio >= 1.5) {
    return { kind: 'returning', title: `Volume returning: ${name}`, body: `${cap(next.trend.text)}. Now ${next.level}.` };
  }
  return undefined;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
