import { Injectable, inject, signal } from '@angular/core';
import { Assessment } from './models';
import { HorizonRead, LiveCall } from './monitor';
import { SettingsService } from './settings.service';
import { PersonalService } from './personal.service';
import { PeakState, gaveBack } from './giveback';
import { FastDrop } from './fastdrop';
import { Bucket, afterDip, coversPositions, hourBucket, losingAfter, poolAgeBucket, tpAdvice } from './personal';
import { holdingId, manualPnl } from './cards';
import { vsEntry } from './entry-volume';
import { RugRisk, feeTier, gambleView, rugRisk } from './rug-risk';
import { poolAge } from './advisor';
import { withoutFirstSeen } from './alerts';
import { TpRow } from './tp-row';
import { stopText } from './position-card/card-clock';

/**
 * Your open positions' state, shared by the refresh and the position cards: per-card figures (TP rows,
 * live calls, peaks, entry volume), which cards are open, and the card's derived lines (PnL, chips,
 * range). The refresh and the TP pass write it; the cards read it.
 */
const SOL = 'So11111111111111111111111111111111111111112';

/** Two deposit totals (USD at each deposit's time) that agree, within a cent or 0.5%. */
export function sameDeposit(a: number, b: number): boolean {
  return Math.abs(a - b) <= Math.max(0.01, 0.005 * Math.max(a, b));
}

@Injectable({ providedIn: 'root' })
export class PositionsStore {
  private readonly settings = inject(SettingsService);
  private readonly personal = inject(PersonalService);

  /** A card's id: wallet and pool, plus the card's key when the pool has more than one (cards.ts). */
  rowId(a: Assessment): string {
    return holdingId(a.holding);
  }

  /** Price above a TOKEN-SOL range: all SOL, no fees (advisor.ts), as a neutral line on the card. */
  idleNote(a: Assessment): string | undefined {
    return a.reasons.find((r) => r.criterion === 'Range' && r.text.startsWith('Idle'))?.text;
  }

  /** The card's main figure: PnL now in SOL and %, fees in (HawkFi: the run on your own deposits), and its low and peak. */
  cardPnl(a: Assessment): { sol: number; pct: number; low?: number; peak?: number; title: string } | undefined {
    const h = a.holding;
    const s = this.peaks().get(this.rowId(a));
    const range = s ? { low: s.low, peak: s.peak } : {};
    if (h.pnlReliable && !h.wallet.hawkfi) {
      const sol = this.solUsdNow();
      if (!sol || h.totalDepositUsd <= 0) return undefined;
      // Meteora's own SOL figures (as its app shows them). Its USD PnL turned into SOL at today's SOL
      // price mixed SOL's own move into the result (FOOD read −5.7% while Meteora said −3.4%).
      const m = manualPnl(h, sol);
      return { ...m, ...range, title: m.inSol ? "Meteora's PnL for this position in SOL, fees in." : "Meteora's PnL for this position (in USD, shown in SOL at today's price), fees in." };
    }
    const rr = this.runResult(a);
    if (!rr) return undefined;
    return { sol: rr.sol, pct: rr.pct, ...range, title: `HawkFi run after HawkFi's ${this.settings.thresholds().hawkfiFeePct}% fee cut, fees in, on ${rr.freshSol.toFixed(3)} SOL of your own deposits (re-ranges and compounding inside the run aren’t deposits). Before the cut: ${rr.grossSol >= 0 ? '+' : ''}${rr.grossSol.toFixed(3)} SOL (${rr.grossPct >= 0 ? '+' : ''}${rr.grossPct.toFixed(1)}%).` };
  }

  /** Walk-away TP from your HawkFi runs, from where this position is now (from the open below +5%). */
  walkTp(a: Assessment) {
    return tpAdvice(this.personal.allRuns(), this.heldPct(a) ?? 0);
  }

  tpTitle(a: Assessment, wt: ReturnType<typeof tpAdvice>, row: TpRow | undefined): string {
    const fc = row?.tp ? ` Next ${this.settings.thresholds().tpWindowMin} min forecast: +${row.tp.tpGainPct.toFixed(1)}%.` : '';
    if (!wt) return 'Learning your HawkFi runs (needs 15 or more).' + fc;
    const where = (this.heldPct(a) ?? 0) >= 5 ? 'that reached where this one is now' : 'from the open';
    const direct = a.holding.wallet.hawkfi ? '' : ' This is a direct position: the figures come from your HawkFi history.';
    const ladder = wt.ladder.map((l) => `+${l.tp}%: ${Math.round(l.p * 100)}%`).join(', ');
    return `From your ${wt.runs} HawkFi runs ${where}, how often they reached ${ladder}. A TP at +${wt.tp}% would have made ${wt.solAtTp.toFixed(1)} SOL vs ${wt.solActual.toFixed(1)} SOL without one (levels within 1 SOL count as a tie; the lowest is shown). Measured at rebalances, so real hit rates are a bit higher.${direct}${fc}`;
  }

  /** The card's peak line: shown once a position has been up 5% or more. */
  peakLine(a: Assessment): { tone: 'close' | 'watch' | 'hold'; text: string; title: string } | undefined {
    const s = this.peaks().get(this.rowId(a));
    const pct = this.heldPct(a);
    if (!s || pct === undefined || s.peak < 5) return undefined;
    const t = this.settings.thresholds();
    const back = s.peak > 0 ? Math.max(0, (1 - pct / s.peak) * 100) : 0;
    const tone = gaveBack(s, pct, t.giveBackMinPct, t.giveBackSharePct) ? 'close' : back >= 25 ? 'watch' : 'hold';
    return { tone, text: `peak +${s.peak.toFixed(1)}% ${this.age(s.peakAt)} ago, now ${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%${back >= 100 ? ' (all of it given back)' : back >= 1 ? ` (${back.toFixed(0)}% given back)` : ''}`, title: `Best result of this position so far, fees in${a.holding.wallet.hawkfi ? ' (HawkFi: the run’s closed positions plus the open one)' : ''}. The give-back alarm goes off once it has been +${t.giveBackMinPct}% and gives back ${t.giveBackSharePct}% (Settings → Exit).` };
  }

  /** Fewer holdings than this in a group and the line isn't shown. */
  readonly recordMin = 10;

  /**
   * A held position's result so far, % of the money in it, fees in. Direct wallets: Meteora's PnL.
   * HawkFi: the run's closed positions (stored history) plus the open one, over the most deployed.
   */
  heldPct(a: Assessment): number | undefined {
    const h = a.holding;
    if (h.pnlReliable && !h.wallet.hawkfi) return h.totalDepositUsd > 0 ? (h.pnlSolPct ?? h.pnlPct) : undefined;
    return this.runResult(a)?.pct;
  }

  /**
   * A HawkFi run's result: the position's value now plus what left the run, minus the fresh SOL that
   * came in (personal.ts runAccount). Undefined until the run's events are read (then the card says
   * "see HawkFi" as before).
   */
  runResult(a: Assessment): { sol: number; pct: number; grossSol: number; grossPct: number; freshSol: number } | undefined {
    const h = a.holding;
    // The run of each open position on the card (one, unless the pool couldn't be split): a position
    // whose run isn't read yet (just opened, or a rebalance) leaves the card waiting, so the value and
    // the deposits cover the same positions (MAMESUKE read +101% when a second position's value met
    // the first one's deposits).
    const rs = h.positions.map((p) => this.personal.runs().get(p));
    const sol = this.solUsdNow();
    if (!rs.length || rs.some((x) => !x)) return undefined;
    // Money added to or taken from the position since its run was read (Meteora's deposit total moved):
    // the value already has it and the deposits don't yet. Wait for the re-read (AMD read +65% at +10%).
    if (!h.cardNo && rs.length === 1 && rs[0]!.depositUsd !== undefined && !sameDeposit(rs[0]!.depositUsd, h.totalDepositUsd)) return undefined;
    const r = rs.reduce((s, x) => ({ freshSol: s.freshSol + x!.freshSol, leftSol: s.leftSol + x!.leftSol, leftTokens: s.leftTokens + x!.leftTokens * x!.tokenPriceSol, claimsSol: s.claimsSol + x!.claimsSol, tokenPriceSol: 1 }), { freshSol: 0, leftSol: 0, leftTokens: 0, claimsSol: 0, tokenPriceSol: 1 });
    if (!sol || !(r.freshSol > 0)) return undefined;
    // Value now: from the on-chain bins at the pool's price when fresh (Meteora's balance can price the
    // token side well above the pool in a dump: CAPY read 0.64 SOL minutes before it withdrew 0.36).
    const row = this.tpByRow().get(this.rowId(a));
    // All SOL (a TOKEN-SOL position with the price above its range): Meteora's balance has no token to
    // misprice, so it's exact; the bins only add the risk of a read in the middle of a re-range.
    const allSol = h.rangeSide === 'above' && h.tokenYMint === SOL && h.positions.length > 0 && h.positionsOutOfRange.length === h.positions.length;
    const live = !allSol && row?.valueSol !== undefined && row.valueAt && Date.now() - row.valueAt < 3 * 60_000 && coversPositions(row.valueFor, h.positions) ? row.valueSol : undefined;
    const value = (live ?? h.balancesUsd / sol) + h.unclaimedFeesUsd / sol;
    // What left the run includes HawkFi's cut of each claim (it isn't yours): take it off once.
    const gross = value + r.leftSol + r.leftTokens * r.tokenPriceSol - r.freshSol;
    const fee = (r.claimsSol * this.settings.thresholds().hawkfiFeePct) / 100;
    const res = gross - fee;
    return { sol: res, pct: (res / r.freshSol) * 100, grossSol: gross, grossPct: (gross / r.freshSol) * 100, freshSol: r.freshSol };
  }

  /** Card lines: your stop, your time stop, and your record once a position is 3% down. */
  personalLines(a: Assessment): { tone: 'close' | 'watch'; badge: string; text: string; title: string }[] {
    const t = this.settings.thresholds();
    const pct = this.heldPct(a);
    if (pct === undefined) return [];
    const hs = this.personal.all().holdings;
    const out: { tone: 'close' | 'watch'; badge: string; text: string; title: string }[] = [];
    const how = a.holding.wallet.hawkfi ? 'HawkFi run: closed positions so far plus the open one, fees in (HawkFi fee not taken off).' : "Meteora's PnL for this position, fees in.";
    const dipAt = t.personalStopPct > 0 ? t.personalStopPct : 5;
    const dip = afterDip(hs, dipAt);
    const record = dip.n >= this.recordMin ? `${dip.back} of ${dip.n} of yours got back from −${dipAt}%` : '';
    const recordLong = dip.n >= this.recordMin ? ` Once ${dipAt}% down (realised), ${dip.back} of your ${dip.n} holdings got back to even.` : '';
    const p = `${pct.toFixed(1)}%`;
    if (pct >= 0) {
      // Up: only the time stop line (closing around then beat holding on, up or down).
      const ts = this.timeStopLine(a, pct, how);
      return ts ? [ts] : [];
    }
    if (t.personalStopPct > 0 && pct <= -t.personalStopPct) {
      out.push({ tone: 'close', badge: 'Your stop', text: `${p}, past your −${t.personalStopPct}%${record ? ' · ' + record : ''}`, title: `${how}${recordLong} Your stop is a Setting (display only; the verdict and alerts don't use it).` });
    } else if (pct <= -3 && record) {
      out.push({ tone: 'watch', badge: 'Your record', text: `${p} · ${record}`, title: `${how}${recordLong} From your own closed positions (Settings → Wallets).` });
    }
    const ts = this.timeStopLine(a, pct, how);
    if (ts) out.push(ts);
    return out;
  }

  /**
   * The time stop line once a position is past your time stop, up or down. In the HawkFi history (16 Nov:
   * 245 runs) closing anywhere from 25 to 50 minutes beat holding on by about 0.09 SOL a run, and the gain
   * came from closing whether up or down, not only when losing.
   */
  private timeStopLine(a: Assessment, pct: number, how: string): { tone: 'close' | 'watch'; badge: string; text: string; title: string } | undefined {
    const t = this.settings.thresholds();
    const since = a.holding.runStart ?? a.holding.openedAt;
    const heldH = since ? (this.clock() - since) / 3_600_000 : 0;
    const stopH = t.personalStopMin / 60;
    const p = `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;
    // Before the time stop: up at the nudge time (winners then did better closed than held on).
    if (pct > 0 && t.upNudgeMin > 0 && heldH * 60 >= t.upNudgeMin && !(stopH > 0 && heldH >= stopH))
      return { tone: 'watch', badge: 'Up early', text: `${p} after ${this.hoursText(heldH)}: your winners here did better closed than held`, title: `${how} In your HawkFi history, runs up ${t.upNudgeMin} minutes in did better closed then than held on (about +0.17 SOL a run; about half still ended higher, but the ones that fell fell further). Soft nudge only (Settings → Exit).` };
    if (!(stopH > 0 && heldH >= stopH)) return undefined;
    const base = `${how} Past your ${stopText(stopH)} time stop (Settings → Exit). In your HawkFi history, closing at 25-50 minutes beat holding on by about 0.09 SOL a run, up or down. Display only: the verdict doesn't use it.`;
    if (pct >= 0) return { tone: 'watch', badge: 'Your time stop', text: `${p} after ${this.hoursText(heldH)}: past your time stop`, title: base };
    const la = losingAfter(this.personal.all().holdings, stopH);
    const tail = la.n >= this.recordMin ? ` · ${la.endedLower} of ${la.n} of yours ended lower` : '';
    return { tone: 'close', badge: 'Your time stop', text: `still losing after ${this.hoursText(heldH)}${tail}`, title: `${base} Of your holdings still losing ${stopText(stopH)} in, ${la.endedLower} of ${la.n} closed lower than they were then.` };
  }

  hoursText(h: number): string {
    return h < 1 ? `${Math.max(1, Math.round(h * 60))}m` : h < 48 ? `${Math.round(h)}h` : h <= 30 * 24 ? `${Math.round(h / 24)}d` : 'over a month';
  }

  age(ms: number | undefined): string {
    if (ms === undefined) return '';
    const m = Math.max(0, Math.floor((this.clock() - ms) / 60_000));
    return m < 60 ? `${m}m` : m < 2880 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` : `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h`;
  }

  /**
   * For HawkFi holdings, follow each position back through the positions it replaced (closed in the
   * same pool within 90 seconds before it opened: a HawkFi rebalance) to the start of the run. At most 40
   * steps; every step is cached, so later refreshes only look at new rebalances.
   */
  /** Each held position's entry volume (15 minutes before it opened) and the last 15 minutes now, kept across reloads. */
  readonly entryVol = signal<Map<string, { since: number; entry?: number; now?: number; at: number }>>(this.loadEntryVol());

  private loadEntryVol(): Map<string, { since: number; entry?: number; now?: number; at: number }> {
    try {
      return new Map(JSON.parse(localStorage.getItem('lp-close-advisor-entry-volume') ?? '[]'));
    } catch {
      return new Map();
    }
  }

  /** Volume now vs entry, for the card. */
  volVsEntry(a: Assessment): { ratio: number; entry: number; now: number } | undefined {
    const e = this.entryVol().get(this.rowId(a));
    const r = vsEntry(e?.entry, e?.now);
    return r !== undefined ? { ratio: r, entry: e!.entry!, now: e!.now! } : undefined;
  }

  /** Positions marked "Waiting for recovery": judged on the longest band, only crash alerts. */
  readonly waitingKey = 'lp-close-advisor-waiting';

  readonly waitingRows = signal<Set<string>>(this.loadWaiting());

  private loadWaiting(): Set<string> {
    try {
      return new Set(JSON.parse(localStorage.getItem(this.waitingKey) ?? '[]'));
    } catch {
      return new Set();
    }
  }

  /** Minutes held: from the start of the run in this pool (HawkFi rebalances don't reset it). */
  heldMin(a: Assessment): number {
    const since = a.holding.runStart ?? a.holding.openedAt;
    return since ? (Date.now() - since) / 60_000 : 0;
  }

  /**
   * The facts the recovery outlook is built from, in one line and without its label: time out of
   * range (or in range), 1h buy/sell and the lows. The move to re-enter or to the bottom edge is on
   * the range bar just above.
   */
  /** The range header: in or out (and for how long), the lows, and how many positions are in. */
  /**
   * The range line's text. Meteora's in/out status lags the chain: when the bin read (fresher) puts the
   * price more than a bin outside a range Meteora still calls in, the line follows the chain.
   */
  rangeLabel(a: Assessment, chain?: 'above' | 'below'): string {
    const h = a.holding;
    const n = h.positions.length;
    const out = chain ? n : h.positionsOutOfRange.length;
    const parts: string[] = [];
    if (chain && h.positionsOutOfRange.length < n) parts.push(`out ${chain}`);
    else if (out && out === n) {
      const since = this.settings.outOfRangeSince();
      const seen = h.positionsOutOfRange.map((p) => since[p]).filter((x): x is number => x !== undefined);
      const side = h.rangeSide ? `out ${h.rangeSide}` : 'out';
      parts.push(seen.length ? `${side} ${this.age(Math.min(...seen))}` : h.rangeSide ? side : 'out of range');
    } else parts.push(out ? `${out}/${n} out` : 'in range');
    const lows = a.outlook?.signals.find((s) => s.name === 'Lows')?.value;
    if (lows) parts.push(lows.replace(' (basing)', ''));
    parts.push(`${n - out}/${n} in`);
    return parts.join(' · ');
  }

  /** The card's warning chips, red first, each with its full text on hover. */
  flagChips(a: Assessment): { tone: 'close' | 'watch' | 'hold' | 'outline'; text: string; title: string }[] {
    const chips: { tone: 'close' | 'watch' | 'hold' | 'outline'; text: string; title: string }[] = [];
    const rr = rugRisk(a.risks[0]);
    if (rr.level === 'High' || rr.level === 'Elevated') {
      chips.push({ tone: rr.level === 'High' ? 'close' : 'watch', text: `Rug risk ${rr.level}`, title: 'Rug risk (shown only, not in the verdict): ' + rr.reasons.join(' · ') });
      const ft = feeTier(a.pool?.baseFeePct);
      if (ft) chips.push({ tone: ft.label === 'too low' ? 'watch' : 'hold', text: `Fee ${+ft.pct.toFixed(2)}% · ${ft.label}`, title: 'Fee tier for a knowing gamble: under 3% too low, 3-5% good, 10% amazing' });
    }
    const fd = this.liveDrop().get(this.rowId(a));
    if (fd) chips.push({ tone: fd.level === 'close' ? 'close' : 'watch', text: `${fd.level === 'close' ? 'Fast drop' : fd.level === 'close-soon' ? 'Dropping' : 'Slow drop'} −${fd.dropPct.toFixed(0)}% / ${fd.minutes}m`, title: `${fd.text}. Speed of the drop against your range width (shown and alerted; not part of the verdict yet).` });
    // HawkFi runs past an hour whose pool volume fell under 1/3 of entry ended at a median −17% (vs about 0%).
    const ve = this.volVsEntry(a);
    if (a.holding.wallet.hawkfi && ve && ve.ratio < 1 / 3 && this.heldMin(a) >= 60) {
      chips.push({ tone: 'watch', text: `Vol ${Math.round(ve.ratio * 100)}% of entry`, title: `Pool volume, last 15 min: ${Math.round(ve.ratio * 100)}% of the 15 min before you opened. Of your HawkFi runs still open after an hour, those whose volume had fallen under a third of entry ended at a median −17%, against about 0% for the rest (115 runs; shown only, not in the verdict).` });
    }
    const pct = this.heldPct(a);
    for (const pl of this.personalLines(a)) {
      // The time stop chip names your setting ("Time stop 30m"); how long it has been open is on the clock and in the text.
      const text = pl.badge === 'Your time stop' ? `Time stop ${stopText(this.settings.thresholds().personalStopMin / 60)}` : `${pl.badge} ${pct !== undefined ? pct.toFixed(1) + '%' : ''}`.trim();
      chips.push({ tone: pl.tone, text, title: `${pl.text}. ${pl.title}` });
    }
    const pk = this.peakLine(a);
    if (pk && pk.tone !== 'hold') chips.push({ tone: pk.tone, text: `Peak +${this.peaks().get(this.rowId(a))?.peak.toFixed(0)}% → ${pct !== undefined ? (pct >= 0 ? '+' : '') + pct.toFixed(0) + '%' : ''}`, title: `${pk.text}. ${pk.title}` });
    const idle = this.idleNote(a);
    if (idle) {
      const m = idle.match(/Idle (\d+[mh][^:]*):/);
      chips.push({ tone: 'outline', text: m ? `Idle ${m[1]}: all SOL` : 'Idle: all SOL', title: idle });
    }
    const rank = { close: 0, watch: 1, hold: 2, outline: 3 } as const;
    return chips.sort((x, y) => rank[x.tone] - rank[y.tone]);
  }

  facts(a: Assessment): string | undefined {
    const h = a.holding;
    const parts: string[] = [];
    const out = h.positionsOutOfRange.length;
    if (out && out === h.positions.length) {
      const since = this.settings.outOfRangeSince();
      const seen = h.positionsOutOfRange.map((p) => since[p]).filter((x): x is number => x !== undefined);
      parts.push(seen.length ? `out of range ${this.age(Math.min(...seen))}` : 'out of range');
    } else if (out) {
      parts.push(`${out}/${h.positions.length} out of range`);
    } else {
      parts.push('in range');
    }
    const signal = (name: string) => a.outlook?.signals.find((s) => s.name === name)?.value;
    const bs = signal('Buy/sell 1h');
    if (bs) parts.push(`buy/sell ${bs}`);
    const lows = signal('Lows');
    if (lows) parts.push(lows.replace(' (basing)', ''));
    return parts.length > 1 || out ? parts.join(' · ') : undefined;
  }

  /** The holders line under a card: 1h holder change and net buyers, from the outlook signals. */
  holderTrend(a: Assessment): string | undefined {
    const sig = (name: string) => a.outlook?.signals.find((s) => s.name.startsWith(name))?.value;
    const parts = [sig('Holders 1h') && `Holders ${sig('Holders 1h')} (1h)`, sig('Net buyers') && `net buyers ${sig('Net buyers')}`, a.outlook?.accumulation && 'accumulation'].filter(Boolean);
    return parts.length ? parts.join(' · ') : undefined;
  }

  /** The card's pool age (Meteora's pool creation time), refreshed with the clock. */
  poolAgeOf(a: Assessment): { min: number; isNew: boolean } | undefined {
    return poolAge(a.pool, this.clock());
  }

  /** The most important Close or Watch reason, shown under a collapsed position row. */
  headline(a: Assessment): string | undefined {
    return (a.reasons.find((r) => r.level === 'Close') ?? a.reasons.find((r) => r.level === 'Watch'))?.text;
  }

  /** The card's reason line: without "(first seen …)" when the facts line already shows the time out of range. */
  cardReason(a: Assessment): string | undefined {
    const line = this.headline(a);
    return line && /^out of range \d/.test(this.facts(a) ?? '') ? withoutFirstSeen(line) : line;
  }

  /** 20-minute TP per card (row id), worked out after each check. */
  readonly tpByRow = signal<Map<string, TpRow>>(new Map());

  /** Each held position's best result so far (fees in), kept across reloads (giveback.ts). */
  readonly peaks = signal<Map<string, PeakState>>(this.loadPeaks());

  private loadPeaks(): Map<string, PeakState> {
    try {
      // Peaks before 2 Nov 2026 could hold a mid-rebalance double count, or two of your positions in
      // one pool merged into one run (reopens up to 15 minutes apart): start them over once.
      if (!localStorage.getItem('lp-close-advisor-peaks-v3')) {
        localStorage.setItem('lp-close-advisor-peaks-v3', '1');
        localStorage.removeItem('lp-close-advisor-peaks');
        localStorage.removeItem('lp-close-advisor-run-accounts');
        localStorage.removeItem('lp-close-advisor-runs');
      }
      const m = new Map<string, PeakState>(JSON.parse(localStorage.getItem('lp-close-advisor-peaks') ?? '[]'));
      // Once: drop peaks a second position in the same pool inflated (MAMESUKE +101%, never above +5%):
      // a peak more than 50 points over the latest reading.
      // Once: a low set by a read in the middle of a HawkFi re-range (Other-SOL −17% while at +25%): a low
      // more than 30 points under a positive latest reading starts again from 0.
      // Once: a peak set by money added to the position counted as profit (AMD +65% at +10%): a peak
      // more than 40 points over the latest reading starts again from it.
      // Once: run starts are traced again with the 10 s rebalance rule (90 s chained your own reopens:
      // scamsem #1 counted two earlier closed positions). A card whose start moves later starts its peak
      // and low over (giveback.ts); the others keep theirs.
      if (!localStorage.getItem('lp-close-advisor-runs-v8')) {
        localStorage.setItem('lp-close-advisor-runs-v8', '1');
        localStorage.removeItem('lp-close-advisor-runs');
      }
      // Once: a low set when a closed position was read without its last remove (Diamond −43% at +35%,
      // peak +47%): a low under −30% on a card that has also been over +30% starts again from 0.
      if (!localStorage.getItem('lp-close-advisor-peaks-v7')) {
        localStorage.setItem('lp-close-advisor-peaks-v7', '1');
        for (const [k, s] of m) if (s.low !== undefined && s.low < -30 && s.peak > 30) m.set(k, { ...s, low: 0, last: undefined, alarmedAt: undefined });
      }
      if (!localStorage.getItem('lp-close-advisor-peaks-v6')) {
        localStorage.setItem('lp-close-advisor-peaks-v6', '1');
        for (const [k, s] of m) if (s.last !== undefined && s.peak - s.last > 40) m.set(k, { ...s, peak: Math.max(0, s.last), peakAt: Date.now(), alarmedAt: undefined });
      }
      if (!localStorage.getItem('lp-close-advisor-peaks-v5')) {
        localStorage.setItem('lp-close-advisor-peaks-v5', '1');
        for (const [k, s] of m) if (s.last !== undefined && s.last > 0 && s.low !== undefined && s.last - s.low > 30) m.set(k, { ...s, low: 0 });
      }
      // Once: rockstar's peak (+27%) came from one read that counted a 0.15 SOL withdrawal as profit
      // (16 Nov, 16:10 UTC); its real peak was about +1%. Peaks set in that minute start again from the
      // latest reading. Such reads now wait for a second refresh (pnl-guard.ts).
      if (!localStorage.getItem('lp-close-advisor-peaks-v9')) {
        localStorage.setItem('lp-close-advisor-peaks-v9', '1');
        const from = Date.parse('2026-11-16T16:10:00Z');
        for (const [k, s] of m) if (s.peakAt >= from && s.peakAt < from + 3 * 60_000 && s.last !== undefined && s.peak - s.last > 10) m.set(k, { ...s, peak: Math.max(0, s.last), peakAt: Date.now(), alarmedAt: undefined });
      }
      if (!localStorage.getItem('lp-close-advisor-peaks-v4')) {
        localStorage.setItem('lp-close-advisor-peaks-v4', '1');
        for (const [k, s] of m) if (s.peak - (s.last ?? s.peak) > 50) m.delete(k);
      }
      return m;
    } catch {
      return new Map();
    }
  }

  readonly solUsdNow = signal(0);

  /** Live stay-or-close call per card, from the fast volume check. */
  readonly liveByRow = signal<Map<string, LiveCall & { at: number }>>(new Map());

  /** Speed of the latest price drop vs each position's range (fastdrop.ts), from the same candles. */
  readonly liveDrop = signal<Map<string, FastDrop>>(new Map());

  /** Each card's band, drift and trend from the last live check. */
  readonly hzByRow = signal<Map<string, HorizonRead & { at: number }>>(new Map());

  readonly expanded = signal<Set<string>>(new Set());

  /** Ticks every 30 seconds so ages on the cards stay current between refreshes. */
  readonly clock = signal(Date.now());

  /** Pool check lines: your record on pools this old, and on opens at this time of day. */
  personalCheck(a: Assessment, at?: number): { tone: 'close' | 'hold' | 'outline'; text: string; title: string }[] {
    const { holdings: hs, poolCreated } = this.personal.all();
    const show = (b: Bucket | undefined) => {
      if (!b || b.holdings < this.recordMin) return [];
      const win = Math.round((b.winners / b.holdings) * 100);
      const tone: 'close' | 'hold' | 'outline' = b.netSol < 0 && win < 50 ? 'close' : b.netSol > 0 && win >= 55 ? 'hold' : 'outline';
      return [{ tone, text: `You, ${b.label}: ${win}% won · ${b.netSol >= 0 ? '+' : ''}${b.netSol.toFixed(1)} SOL`, title: `Your own closed holdings (${b.holdings}), fees in, before any HawkFi fee. Shown only, not in the call.` }];
    };
    // A saved check is judged at the time it was made.
    const now = at ?? this.clock();
    const created = a.pool?.createdAt;
    const ageH = created ? (now - created) / 3_600_000 : undefined;
    return [...(ageH !== undefined ? show(poolAgeBucket(hs, poolCreated, ageH)) : []), ...show(hourBucket(hs, new Date(now).getUTCHours()))];
  }

  /** The gamble view (fee tier with rug traits) for a pool: rug risk Elevated/High, or under a day old. */
  gamble(rug: RugRisk, createdAt: number | undefined): boolean {
    return gambleView(rug, createdAt ? (Date.now() - createdAt) / 3_600_000 : undefined);
  }
}
