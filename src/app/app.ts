import { mergeRunStart } from './run-start';
import { PoolSanity, poolSanity } from './pool-sanity';
import { RugRisk, feeTier, gambleView, rugRisk } from './rug-risk';
import { sellImpact } from './cluster';
import { ALARM_ICON, Alarm, SNOOZE_MS, alarmActive, inQuietHours, sirenDue } from './close-alarm';
import { TING_CHECK_TIMEOUT_MS, TingDedupe, TingResult, backfillIds, heldMatch, nextPoolLookup, withTimeout } from './ting-queue';
import { geckoJson } from './gecko';
import { RpcBudgetService } from './rpc-budget.service';
import { HlmSpinnerImports } from '@spartan-ng/helm/spinner';
import { HlmSkeletonImports } from '@spartan-ng/helm/skeleton';
import { HorizonService } from './horizon.service';
import { bandFor } from './horizon';
import { PRIORITY_HELD, PRIORITY_OPEN, PRIORITY_REST } from './rate-gate';
import { geckoGate } from './gecko';
import { RangeSuggestion, stayProb, suggestRange } from './range-suggest';
import { RangeBar, rangeBar } from './range-bar';
import { StService } from './st.service';
import { ST_PAUSE_SHARE, asOf } from './st-budget';
import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DecimalPipe, NgTemplateOutlet } from '@angular/common';
import { assess, momentum, poolAge, short, usd } from './advisor';
import { usdShort } from './poolcheck';
import { Tier, tierOf } from './tier';
import { AlertRow, AlertSource, addAlert, repeatsReason, sortAlerts, withoutFirstSeen } from './alerts';
import { AlertKind, HorizonRead, LiveCall, alertFor, horizonCall, liveCall, livePaceRatio, trendText, volumeTrend } from './monitor';
import { Assessment, PoolHolding, Thresholds, TokenRisk, TrackedWallet, VolumePace, Verdict } from './models';
import { CandlesService, LongHistory, meteoraOhlcv } from './candles.service';
import { RefLevel } from './fib';
import { MeteoraService } from './meteora.service';
import { SettingsService, isSolanaAddress, parseAddresses } from './settings.service';
import { TokenRiskService } from './token-risk.service';
import { ResolvedAddress, SolanaService } from './solana.service';
import { JournalService } from './journal.service';
import { TingAlert, TingService } from './ting.service';
import { TingStats, feeTagText, tingChips, tingLine, tingName } from './ting-fields';
import { SmartLpSummary, holdText, smartLine, smartSummary, usdText } from './smart-lp';
import { FeedFilter, TimelineItem, foldAlerts, groupByToken, keepRow, nowOrder, oneSkipPerToken, plainSkip, timeline, timelineSummary } from './pools-feed';
import { PersonalService, WalletHistory } from './personal.service';
import { PeakState, gaveBack, updatePeak } from './giveback';
import { Bar, volumePerMin, vsEntry } from './entry-volume';
import { coversPositions, positionSet, tpAdvice } from './personal';
import { cardKeys, holdingId, numberCards, runChains, splitHolding } from './cards';
import { Bucket, afterDip, hawkfiFee, hourBucket, losingAfter, poolAgeBucket, progressPct, sparkPoints, sparkZero, stopTest } from './personal';
import { checkPoolLink, gmgnUrl, meteoraUrl, poolLink, worthOpening } from './links';
import { SOUNDS, play, soundFor } from './sounds';
import { GMGN_HELD, GMGN_OPEN, GMGN_REST } from './gmgn';
import { GmgnService } from './gmgn.service';
import { FastDrop, entryDrops, fastDrop, plannedWidth, widthOf, tokenPriceCandles } from './fastdrop';
import { checkLog, compactResult, isOpenCall, outcomesOf, recentRows, savedResult, tingFor } from './check-log';
import { BACKTEST, RerangeCall, RerangeResult, firmAllowed, moveBins, rerangeCall, rerangeCompare } from './rerange';
import { RerangeService } from './rerange.service';
import { MIN_EXAMPLES, Outcome, PosModel, Prediction, posModel, predict, weightRanking } from './learn';
import { CheckPlan, HorizonCall, Mark, Replay, horizonCalls, markHold, markVerdict, replayCheck, replayLine } from './poolcheck';
import { CALL_LABEL, ChartLevels, EntryPlan, EntryVerdict, MIN_HISTORY_MIN, PoolSummary, chartLevels, entryPlan, fadeMinutes, historyMinutes, plannedHolding } from './poolcheck';
import { getJson, postJson, rpcGate, rpcStats } from './http';
import { RateGate } from './rate-gate';
import { UsageRow, usage } from './usage';
import { SCENARIOS, SCENARIO_LABEL, ShapeAdvice, ShapeName, ShapeResult, classifyShape, compareShapes, distancesOf, shapeAdvice, weightsByDistance, shapeNote } from './shapes';
import { RhythmService } from './rhythm.service';
import { HlmTabsImports } from '@spartan-ng/helm/tabs';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmBadge, BadgeVariants } from '@spartan-ng/helm/badge';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmTableImports } from '@spartan-ng/helm/table';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmLabel } from '@spartan-ng/helm/label';
import { HlmNativeSelectImports } from '@spartan-ng/helm/native-select';
import { HoldersService } from './holders.service';
import { SolPrice } from './sol-price';
import { GROUP_LABEL } from './exitwatch';
import { busyHourAhead, sessionName, withNormal } from './rhythm';
import { PeakTp, PositionBin, Shape, SidedPlan, WidthRow, bestWidth, binsStopRatio, describeShape, peakTp, shapeWeights, sidedBins, sidedPlan, suggestedSl, binsValue, widthSweep, winBackHours } from './sided';

/** Range widths the Pool check compares (bins), plus your own. */
const WIDTHS = [10, 20, 35, 50, 70, 100, 150, 200, 300];
const MAX_WIDTH = 300;
import { trendPctPerHour } from './recovery';
import { calmVolatilityPerMin, fitDecay, volatilityPerMin } from './tp';

interface WalletError {
  wallet: TrackedWallet;
  message: string;
}

@Component({
  selector: 'app-root',
  imports: [FormsModule, DecimalPipe, NgTemplateOutlet, HlmTabsImports, HlmButton, HlmBadge, HlmCardImports, HlmTableImports, HlmInput, HlmLabel, HlmNativeSelectImports, HlmSpinnerImports, HlmSkeletonImports],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './app.html',
})
export class App {
  protected readonly settings = inject(SettingsService);
  private readonly meteora = inject(MeteoraService);
  private readonly tokenRisk = inject(TokenRiskService);
  private readonly candles = inject(CandlesService);
  private readonly solana = inject(SolanaService);
  protected readonly journal = inject(JournalService);
  protected readonly ting = inject(TingService);
  private readonly gmgnService = inject(GmgnService);
  /** GMGN calls sent this session and their weight, for Settings. */
  protected readonly st = inject(StService);
  /** Held tokens already given their first Solana Tracker fetch. */
  private readonly stSeen = new Set<string>();
  protected readonly stAsOf = asOf;
  protected readonly stPauseShare = ST_PAUSE_SHARE;
  protected stPeriodStart(): string {
    return new Date(this.st.usage().periodStart).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }
  /** Last good candles and pool stats per pool, for refreshes that fail. */
  private readonly lastPaces = new Map<string, { pace: VolumePace; at: number }>();
  private readonly lastPools = new Map<string, { pool: NonNullable<Assessment['pool']>; at: number }>();
  /** "GeckoTerminal rate limited, retrying after 10:42:05 PM" while a shared gate is paused (refreshed by the clock). */
  protected limitNote(): string | undefined {
    const now = this.clock() && Date.now();
    const notes: string[] = [];
    if (geckoGate.pausedUntil > now) notes.push(`GeckoTerminal rate limited, retrying after ${new Date(geckoGate.pausedUntil).toLocaleTimeString()}`);
    if (rpcGate.pausedUntil > now) {
      // With a backup RPC under budget, the public RPC's pause just means the backup is answering.
      notes.push(this.rpcBudget.configured && this.rpcBudget.gate().ok ? `Public RPC rate limited, using ${this.rpcBudget.name()}` : `Solana RPC rate limited, retrying after ${new Date(rpcGate.pausedUntil).toLocaleTimeString()}`);
    }
    return notes.length ? notes.join(' · ') : undefined;
  }
  protected readonly rpcBudget = inject(RpcBudgetService);
  protected readonly rpcStats = rpcStats;
  protected rpcPeriodStart(): string {
    return new Date(this.rpcBudget.usage().periodStart).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }
  /** API usage by source (Settings), refreshed every 10 seconds while Settings is open. */
  protected readonly usageRows = signal<UsageRow[]>([]);
  protected readonly usageSpan = signal(1);
  /** The journal server's GeckoTerminal budget (every tab and copy of the app on this machine). */
  protected readonly gtServer = signal<{ sent: number; cached: number; limited: number; busy?: number } | undefined>(undefined);
  protected readonly usageOpen = signal<Set<string>>(new Set());
  protected toggleUsage(source: string): void {
    const n = new Set(this.usageOpen());
    if (n.has(source)) n.delete(source);
    else n.add(source);
    this.usageOpen.set(n);
  }
  private refreshUsage(): void {
    this.usageRows.set(usage.report());
    this.usageSpan.set(usage.hourSpanMin());
    fetch('/api/journal/gt-stats')
      .then((r) => (r.ok ? r.json() : undefined))
      .then((s) => this.gtServer.set(s && typeof s.sent === 'number' ? s : undefined))
      .catch(() => this.gtServer.set(undefined));
  }
  /** "12/h" scaled to an hour when less than an hour has been seen. */
  protected perHour(n: number): string {
    const span = this.usageSpan();
    return span >= 60 ? `${n}` : `${Math.round((n * 60) / span)}`;
  }
  /** No real fee edge at this size and range: the plan's expected result is ≤ 0, or its TP is under 0.5%. */
  protected readonly bestWidth = bestWidth;
  protected noFeeEdge(sd: SidedPlan, pt?: PeakTp): boolean {
    return sd.expectedPnlSol <= 0 || (pt !== undefined && pt.tpGainPct < 0.5);
  }

  protected gmgnUsage(): string {
    const c = this.gmgnService.client;
    const off = [...c.unavailable.values()];
    return `${c.sent} calls (weight ${c.sentWeight}) this session${off.length ? `; not on your plan: ${off.join(' ')}` : ''}`;
  }
  protected readonly rerange = inject(RerangeService);
  protected readonly rerangeBacktest = BACKTEST;
  protected readonly firmAllowed = firmAllowed;
  protected readonly rhythm = inject(RhythmService);
  private readonly holders = inject(HoldersService);
  private readonly solPrice = new SolPrice((url) => getJson(url));
  protected readonly minExamples = MIN_EXAMPLES;
  protected readonly topWeights = computed(() => {
    const m = this.journal.state().model;
    return m ? weightRanking(m).slice(0, 5) : [];
  });
  protected readonly confirmReset = signal(false);

  // ---- Pool check
  protected checkInput = '';
  protected checkDepositSol = 1;
  protected checkBins = 60;
  protected readonly checkBusy = signal(false);
  /** The shown check's verdict is up; holders, Solana Tracker and GMGN are still being filled in. */
  protected readonly checkFilling = signal(false);
  /** "holders, Solana Tracker and GMGN" for the fill-in line. */
  protected fillingText(f: { holders?: boolean; st?: boolean; gmgn?: boolean }): string {
    const parts = [f.holders && 'holders', f.st && 'Solana Tracker', f.gmgn && 'GMGN'].filter((x): x is string => !!x);
    return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : (parts[0] ?? 'the rest');
  }
  /** Bumped by each shown check, so an older check's late data doesn't overwrite a newer one. */
  private checkGen = 0;
  private checkTagShown?: string;
  protected readonly checkMessage = signal('');
  protected readonly checkChoices = signal<(PoolSummary & { tvl: number; volume24h: number })[]>([]);
  protected readonly checkResult = signal<CheckResult | undefined>(undefined);
  /** The result view's context, typed (a live result, or a saved copy from the check log). */
  protected readonly asResult = (x: unknown) => x as CheckResult;
  /** A card piece's context, typed. */
  protected readonly asAssessment = (x: unknown) => x as Assessment;
  /** 20-minute TP per card (row id), worked out after each check. */
  protected readonly tpByRow = signal<Map<string, TpRow>>(new Map());
  /** Each position's bins at the last refresh, journaled so outcomes can include fees. */
  private readonly posModels = new Map<string, PosModel>();
  protected checkShape: Shape = 'Spot';
  protected readonly shapes: Shape[] = ['Spot', 'Curve', 'Bid-Ask', 'Hybrid'];
  protected readonly scenarios = SCENARIOS;
  protected readonly scenarioLabel = SCENARIO_LABEL;
  private readonly shapeLogKey = 'lp-close-advisor-shape-log';
  /** Logged switch suggestions, scored 4h later on real candles. */
  protected readonly shapeLog = signal<ShapeLogEntry[]>(this.loadShapeLog());

  private loadShapeLog(): ShapeLogEntry[] {
    try {
      return JSON.parse(localStorage.getItem(this.shapeLogKey) ?? '[]');
    } catch {
      return [];
    }
  }

  private saveShapeLog(list: ShapeLogEntry[]): void {
    this.shapeLog.set(list);
    try {
      localStorage.setItem(this.shapeLogKey, JSON.stringify(list.slice(-300)));
    } catch {
      // Kept for this session only.
    }
  }

  /** Logs a switch suggestion (once per pool per hour) for scoring later. */
  private logShape(pool: string, pair: string, report: ShapeReport, x: Omit<ShapeLogEntry, 't' | 'pool' | 'pair' | 'current' | 'suggested'>, now: number): void {
    const a = report.advice;
    if (!a.switchTo || !a.current) return;
    if (this.shapeLog().some((e) => e.pool === pool && now - e.t < 3600_000)) return;
    this.saveShapeLog([...this.shapeLog(), { t: now, pool, pair, current: a.current, suggested: a.switchTo, ...x }]);
  }

  /** Scores logged suggestions 4h on: both shapes run along the pool's real 5m candles. */
  private async scoreShapes(): Promise<void> {
    const now = Date.now();
    let changed = false;
    const list = [...this.shapeLog()];
    for (const e of list) {
      if (e.result || now - e.t < 4 * 3600_000) continue;
      try {
        const t0 = Math.floor(e.t / 1000);
        const res = await meteoraOhlcv(e.pool, '5m', t0 - 300, t0 + 4 * 3600 + 300);
        const candles = (res.data ?? []).map((c: any) => ({ t: Number(c.timestamp), close: Number(c.close), volume: Number(c.volume) || 0 }));
        const net = (s: ShapeName) => replayShape(s, e, candles);
        const cur = net(e.current);
        const sug = net(e.suggested);
        if (cur !== undefined && sug !== undefined) {
          e.result = { currentPct: cur, suggestedPct: sug };
          changed = true;
        }
      } catch {
        // Try again later.
      }
    }
    if (changed) this.saveShapeLog(list);
  }

  protected readonly shapeRecord = computed(() => {
    const scored = this.shapeLog().filter((e) => e.result);
    return { scored: scored.length, right: scored.filter((e) => e.result!.suggestedPct > e.result!.currentPct).length, waiting: this.shapeLog().length - scored.length };
  });
  protected readonly callLabel = CALL_LABEL;
  protected readonly callName = (c: string) => (CALL_LABEL as Record<string, string>)[c] ?? c;
  /** A token's tier from its market cap and age (thresholds in Settings). */
  private tierFor(risks: (Assessment['risks'][number] | undefined)[], now: number): Tier {
    const t = this.settings.thresholds();
    const mcap = risks.map((r) => r?.mcapUsd).find((x) => x !== undefined);
    const created = risks.map((r) => r?.tokenCreatedAt).find((x) => x !== undefined);
    return tierOf(mcap, created, now, t.establishedMcapUsd, t.establishedAgeDays);
  }

  /** The non-SOL token of a pool, for links. */
  protected readonly tokenMint = (h: { tokenXMint: string; tokenYMint: string }) =>
    h.tokenYMint === 'So11111111111111111111111111111111111111112' ? h.tokenXMint : h.tokenXMint === 'So11111111111111111111111111111111111111112' ? h.tokenYMint : h.tokenXMint;
  /** Meteora-style pool label: "100 bin · 2% fee", with the current dynamic fee when it differs. */
  protected poolLabel(binStep: number, base?: number, dynamic?: number): string {
    const fee = base ? ` · ${+base.toFixed(2)}% fee` : '';
    const now = dynamic && base && Math.abs(dynamic - base) > 0.005 ? ` (${+dynamic.toFixed(2)}% now)` : '';
    return `${binStep} bin${fee}${now}`;
  }
  protected readonly gmgnUrl = gmgnUrl;
  protected readonly poolLink = poolLink;
  protected readonly meteoraUrl = meteoraUrl;
  /** If an icon image can't load, show its text label instead. */
  protected iconFailed(e: Event): void {
    const img = e.target as HTMLImageElement;
    img.hidden = true;
    const label = img.nextElementSibling as HTMLElement | null;
    if (label) label.hidden = false;
  }
  protected readonly labelOf = (v: string) => (CALL_LABEL as Record<string, string>)[v] ?? v;
  protected readonly usdShort = usdShort;
  protected readonly mcapOf = (a: Assessment) => a.risks.map((r) => r.mcapUsd).find((m) => m !== undefined);
  protected readonly pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '–');

  protected readonly short = short;
  protected readonly usd = usd;
  protected readonly momentum = momentum;
  protected readonly sparkMax = (s: number[]) => Math.max(1e-9, ...s);
  /** Where the time-of-day normal sits on a volume sparkline, % of its height (baseline pace × normal). */
  protected sparkNormal(p: VolumePace): number | undefined {
    if (!p.spark.length || !(p.basePerMin > 0)) return undefined;
    const perBar = (p.basePerMin * p.resolutionSec) / 60;
    const level = ((perBar * (p.normal ?? 1)) / this.sparkMax(p.spark)) * 100;
    return level > 0 && level <= 100 ? level : undefined;
  }
  /**
   * Places the range bar's parts as % of its width: the range, the price (0%) and the SL, on a
   * scale that fits all three with a little room at each end.
   */
  protected rangeBar(rg: { lowPct: number; highPct: number }, slPct?: number): RangeBar {
    return rangeBar(rg, slPct);
  }

  /**
   * The facts the recovery outlook is built from, in one line and without its label: time out of
   * range (or in range), 1h buy/sell and the lows. The move to re-enter or to the bottom edge is on
   * the range bar just above.
   */
  /** The range header: in or out (and for how long), the lows, and how many positions are in. */
  protected rangeLabel(a: Assessment): string {
    const h = a.holding;
    const out = h.positionsOutOfRange.length;
    const parts: string[] = [];
    if (out && out === h.positions.length) {
      const since = this.settings.outOfRangeSince();
      const seen = h.positionsOutOfRange.map((p) => since[p]).filter((x): x is number => x !== undefined);
      parts.push(seen.length ? `out ${this.age(Math.min(...seen))}` : 'out of range');
    } else parts.push(out ? `${out}/${h.positions.length} out` : 'in range');
    const lows = a.outlook?.signals.find((s) => s.name === 'Lows')?.value;
    if (lows) parts.push(lows.replace(' (basing)', ''));
    parts.push(`${h.positions.length - out}/${h.positions.length} in`);
    return parts.join(' · ');
  }

  /** The card's warning chips, red first, each with its full text on hover. */
  protected flagChips(a: Assessment): { tone: 'close' | 'watch' | 'hold' | 'outline'; text: string; title: string }[] {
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
      const text = pl.badge === 'Your time stop' ? `Time stop ${this.hoursText(this.heldMin(a) / 60)}` : `${pl.badge} ${pct !== undefined ? pct.toFixed(1) + '%' : ''}`.trim();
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

  protected facts(a: Assessment): string | undefined {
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

  protected readonly tingLine = tingLine;
  protected readonly tingName = tingName;
  protected readonly smartLine = smartLine;
  protected readonly holdText = holdText;
  protected readonly usdText = usdText;
  /** Icon, name and hover text for an alert in the sidebar. */
  protected alertName(al: TingAlert): { icon: string; name: string; title: string } {
    if (al.source === 'smartlp') {
      const n = al.smart?.walletCount;
      return { icon: '🧠', name: (al.smart?.name ?? 'Smart LP alert').replace(/ - (Wrapped SOL|USDC)$/, ''), title: `Smart LP alert${n ? `: ${n} proven wallet${n === 1 ? '' : 's'} LPing here` : ''}` };
    }
    const tn = tingName(al.text);
    return { icon: tn.icon, name: tn.name, title: tn.call ? 'LP Army call' : 'Ting volume alert' };
  }
  protected async toggleSmartLp(): Promise<void> {
    await this.ting.setSmartLp(this.ting.status().smartLp?.enabled === false);
  }
  protected readonly shapeNote = shapeNote;
  protected readonly feeTagText = feeTagText;

  /** The holders line under a card: 1h holder change and net buyers, from the outlook signals. */
  protected holderTrend(a: Assessment): string | undefined {
    const sig = (name: string) => a.outlook?.signals.find((s) => s.name.startsWith(name))?.value;
    const parts = [sig('Holders 1h') && `Holders ${sig('Holders 1h')} (1h)`, sig('Net buyers') && `net buyers ${sig('Net buyers')}`, a.outlook?.accumulation && 'accumulation'].filter(Boolean);
    return parts.length ? parts.join(' · ') : undefined;
  }
  protected readonly sol = (n: number) => `${n >= 0 ? '' : '−'}${Math.abs(n).toFixed(Math.abs(n) < 0.1 ? 4 : 3)} SOL`;
  protected readonly mins = (m: number) => (m < 90 ? `${Math.round(m)}m` : `${(m / 60).toFixed(1)}h`);

  protected pasteText = '';
  protected pasteLabel = '';
  protected pasteHawkfi = false;
  protected readonly pasteMessage = signal('');

  protected readonly loading = signal(false);
  protected readonly lastRun = signal<Date | null>(null);
  protected readonly assessments = signal<Assessment[]>([]);
  protected readonly walletErrors = signal<WalletError[]>([]);

  /** The wallet list and settings (never API keys) go to data/ for the daily backup, a few seconds after a change. */
  private readonly settingsExport = effect(() => {
    const payload = {
      wallets: this.settings.wallets().map((w) => ({ address: w.address, label: w.label, hawkfi: w.hawkfi, learn: w.learn })),
      watched: this.settings.watched(),
      thresholds: this.settings.thresholds(),
    };
    clearTimeout(this.exportTimer);
    this.exportTimer = setTimeout(() => void postJson(`${location.origin}/api/journal/settings-export`, payload).catch(() => undefined), 5000);
  });
  private exportTimer?: ReturnType<typeof setTimeout>;

  /** Whether the journal server answers (undefined until the first check). */
  protected readonly journalUp = signal<boolean | undefined>(undefined);
  private async pingJournal(): Promise<void> {
    try {
      // A route that answers 404 for an unknown id when the server is up; the dev proxy fails when it's down.
      const r = await fetch('/api/journal/personal/0000000000000000');
      this.journalUp.set(r.status === 200 || r.status === 404);
    } catch {
      this.journalUp.set(false);
    }
  }
  /** What's down or paused right now, in words, for the strip under the header. */
  protected readonly health = computed(() => {
    const now = this.clock();
    const lines: { tone: 'close' | 'watch'; text: string }[] = [];
    if (this.journalUp() === false) lines.push({ tone: 'close', text: 'Journal server not running: start npm start. TP, history, logs and checks are paused.' });
    const paused = new Map<string, number>();
    for (const g of RateGate.all) if (g.pausedUntil > now) paused.set(g.host, Math.max(paused.get(g.host) ?? 0, g.pausedUntil));
    for (const [host, until] of paused) lines.push({ tone: 'watch', text: `${host} is rate limiting the app: paused until ${new Date(until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}${/Gecko/.test(host) ? ' (candles and live volume wait)' : /Meteora/.test(host) ? ' (history waits)' : ''}.` });
    const ws = this.settings.wallets().length;
    if (ws && this.walletErrors().length >= ws) lines.push({ tone: 'close', text: 'No wallet could be read this refresh (Meteora or the network not answering): positions shown are the last good ones.' });
    return lines;
  });
  /** Open position count per wallet address from the last check; absent if the lookup failed. */
  protected readonly walletCounts = signal<Map<string, number>>(new Map());
  /** What each entered address turned out to be, when it isn't a plain wallet. */
  protected readonly resolved = signal<Map<string, ResolvedAddress>>(new Map());
  /** Entries whose owner is already covered by an earlier entry. */
  protected readonly duplicates = signal<Set<string>>(new Set());
  /** Address just copied to the clipboard (shows "Copied" for a moment). */
  protected readonly copied = signal<string | null>(null);

  async copyAddress(address: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(address);
    } catch {
      // Older or restricted clipboard: copy through a hidden text box instead.
      const box = document.createElement('textarea');
      box.value = address;
      box.style.position = 'fixed';
      box.style.opacity = '0';
      document.body.appendChild(box);
      box.select();
      document.execCommand('copy');
      box.remove();
    }
    this.copied.set(address);
    setTimeout(() => this.copied() === address && this.copied.set(null), 1500);
  }

  /** Wallet whose label is being edited inline. */
  protected readonly editingLabel = signal<string | null>(null);
  /** The edit in progress (label and HawkFi / Direct): kept only on Save. */
  protected readonly draftLabel = signal('');
  protected readonly draftHawkfi = signal(false);
  protected readonly draftLearn = signal(true);

  protected startLabel(w: TrackedWallet): void {
    this.draftLabel.set(w.label);
    this.draftHawkfi.set(w.hawkfi);
    this.draftLearn.set(this.personal.enabled(w));
    this.confirmRemove.set(null);
    this.editingLabel.set(w.address);
    setTimeout(() => document.getElementById('label-' + w.address)?.focus());
  }

  protected cancelLabel(_w: TrackedWallet): void {
    this.editingLabel.set(null);
  }

  /** Saves the label, and HawkFi / Direct if it changed (the history is then re-read that way). */
  protected saveEdit(w: TrackedWallet): void {
    this.settings.updateWallet(w.address, { label: this.draftLabel().trim() });
    if (this.draftHawkfi() !== w.hawkfi) void this.personal.setHawkfi(w, this.draftHawkfi());
    if (this.draftLearn() !== this.personal.enabled(w)) this.personal.setEnabled({ ...w, hawkfi: this.draftHawkfi() }, this.draftLearn());
    this.editingLabel.set(null);
  }

  /** Hover text for a wallet row: label, what the address is, and the empty/last-seen note. */
  // ---- Shell: theme, tabs and the alerts box

  private readonly themeKey = 'lp-close-advisor-theme';
  protected readonly themes = ['dark', 'light', 'system'] as const;
  protected readonly theme = signal<'dark' | 'light' | 'system'>(this.loadTheme());

  private loadTheme(): 'dark' | 'light' | 'system' {
    try {
      const t = localStorage.getItem(this.themeKey);
      return t === 'light' || t === 'system' ? t : 'dark';
    } catch {
      return 'dark';
    }
  }

  setTheme(t: 'dark' | 'light' | 'system'): void {
    this.theme.set(t);
    try {
      localStorage.setItem(this.themeKey, t);
    } catch {
      // Remembered for this session only.
    }
  }

  private readonly baseKey = 'lp-close-advisor-base';
  /** spartan's base colours: the neutral greys of the page, cards and borders. */
  protected readonly baseColors = ['stone', 'slate', 'zinc', 'neutral', 'gray'] as const;
  protected readonly baseColor = signal<BaseColor>(this.loadBaseColor());

  private loadBaseColor(): BaseColor {
    try {
      const b = localStorage.getItem(this.baseKey);
      return this.baseColors.find((c) => c === b) ?? 'stone';
    } catch {
      return 'stone';
    }
  }

  setBaseColor(b: string | null | undefined): void {
    const c = this.baseColors.find((x) => x === b) ?? 'stone';
    this.baseColor.set(c);
    try {
      localStorage.setItem(this.baseKey, c);
    } catch {
      // Remembered for this session only.
    }
  }

  // ---- Layout: the Pools column fold, and open / closed cards

  private readonly railKey = 'lp-close-advisor-rail';
  /** The Pools column folded into a rail (from 900px wide; below that it sits above the positions). */
  protected readonly railFolded = signal(this.readFlag(this.railKey));
  setRailFolded(v: boolean): void {
    this.railFolded.set(v);
    this.writeFlag(this.railKey, v);
  }

  private readonly cardsOpenKey = 'lp-close-advisor-cards-open';
  /** Expand all / Collapse all, remembered: new positions open or closed to match. */
  protected readonly cardsOpenDefault = signal(this.readFlag(this.cardsOpenKey));
  /** Rows already opened by the remembered default (so closing one by hand keeps it closed). */
  private readonly autoOpened = new Set<string>();
  protected readonly allCardsOpen = computed(() => {
    const open = this.expanded();
    const rows = this.assessments().map((a) => this.rowId(a));
    return rows.length > 0 && rows.every((id) => open.has(id));
  });
  setCardsOpen(open: boolean): void {
    const rows = this.assessments().map((a) => this.rowId(a));
    rows.forEach((id) => this.autoOpened.add(id));
    this.expanded.set(open ? new Set(rows) : new Set());
    this.cardsOpenDefault.set(open);
    this.writeFlag(this.cardsOpenKey, open);
  }
  /** Opens new positions when the remembered default is "all open". */
  private openNewCards(): void {
    if (!this.cardsOpenDefault()) return;
    const fresh = this.assessments().map((a) => this.rowId(a)).filter((id) => !this.autoOpened.has(id));
    if (!fresh.length) return;
    fresh.forEach((id) => this.autoOpened.add(id));
    this.expanded.update((s) => new Set([...s, ...fresh]));
  }

  /** Alert checks running, waiting or retrying (the folded rail's amber badge; never-checked alerts aren't counted). */
  protected readonly activeChecks = computed(() => this.nowLines().filter((l) => l.state === 'running' || l.state === 'waiting' || l.state === 'retrying').length);
  /** Open calls from Pool checks in the last 30 minutes (the folded rail's green badge). */
  protected readonly newOpens = computed(() => {
    const since = this.clock() - 30 * 60_000;
    return this.journal.checkRows().filter((p) => p.t >= since && isOpenCall(p)).length;
  });

  private readFlag(key: string): boolean {
    try {
      return localStorage.getItem(key) === '1';
    } catch {
      return false;
    }
  }
  private writeFlag(key: string, v: boolean): void {
    try {
      localStorage.setItem(key, v ? '1' : '0');
    } catch {
      // Remembered for this session only.
    }
  }

  /** How many tracked wallets are HawkFi ones (for the Positions tab's wallets line). */
  protected readonly hawkfiCount = computed(() => this.settings.wallets().filter((w) => w.hawkfi).length);

  /** Opens Settings at the Wallets section (optionally with the add form open). */
  manageWallets(add = false): void {
    this.setTab('settings');
    if (add) this.openAdd();
    setTimeout(() => document.getElementById('wallets-settings')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }

  /** Settings: show the data keys in clear (they're masked by default). */
  protected readonly showKeys = signal(false);

  private readonly tabKey = 'lp-close-advisor-tab';
  protected readonly tab = signal<string>(this.loadTab());

  private loadTab(): string {
    try {
      const t = localStorage.getItem(this.tabKey);
      return t && ['positions', 'check', 'record', 'settings'].includes(t) ? t : 'positions';
    } catch {
      return 'positions';
    }
  }

  setTab(t: string): void {
    this.tab.set(t);
    // Opening Track record re-scores past checks now (otherwise every 10 minutes).
    if (t === 'record') void this.refreshReplays(true);
    try {
      localStorage.setItem(this.tabKey, t);
    } catch {
      // Remembered for this session only.
    }
  }

  /**
   * Alerts raised this session (Close, sell-offs, Ting opportunities), newest first. Repeats of the
   * same alert within two minutes merge into one row (see addAlert).
   */
  protected readonly alerts = signal<AlertRow[]>([]);
  /** Rows whose earlier alerts are shown. */
  protected readonly alertsOpen = signal<ReadonlySet<number>>(new Set());
  /** Whether the alerts list is scrolled to its end (hides the fade). */
  protected readonly alertsAtEnd = signal(false);
  /** The newest alert per position (by row id), for the cards. */
  protected readonly alertByRow = computed(() => {
    const m = new Map<string, AlertRow>();
    for (const a of this.alerts()) if (!m.has(a.key)) m.set(a.key, a);
    return m;
  });
  private alertSeq = 0;
  /** Newest first (see sortAlerts). */
  protected readonly sortedAlerts = computed(() =>
    sortAlerts(this.alerts()),
  );
  protected readonly alertsCollapsed = signal(false);

  /** Adds an alert, merging repeats for the same position or token into one row with a count. */
  private pushAlert(key: string, t: number, kind: AlertKind, title: string, body: string, source?: AlertSource): void {
    this.alerts.update((list) => addAlert(list, ++this.alertSeq, key, { t, kind, title, body, source }));
    // Logged for the closed-position view: the pool (never the wallet), what and when.
    const pool = key.includes(':') ? key.split(':').pop() : undefined;
    void postJson(`${location.origin}/api/journal/alerts-log`, { id: `${t}:${this.alertSeq}`, t, kind, source, title, body, pool }).catch(() => undefined);
  }


  /** The chip for an alert: where it came from for sell-offs and Ting, otherwise what it means. */
  protected alertLabel(kind: AlertKind, source?: AlertSource): string {
    if (source === 'sell-off') return 'Sell-off';
    if (source === 'ting') return 'Ting';
    return kind === 'close' ? 'Close' : kind === 'close-soon' ? 'Close soon' : kind === 'returning' ? 'Opportunity' : kind === 'watch' ? 'Watch' : 'Fading';
  }

  /** Close is red, warnings amber, opportunities green. */
  protected alertTone(kind: AlertKind): 'close' | 'watch' | 'hold' {
    return kind === 'close' ? 'close' : kind === 'returning' ? 'hold' : 'watch';
  }

  /** A position's latest alert, if it is under an hour old. */
  protected cardAlert(rowId: string): AlertRow | undefined {
    const al = this.alertByRow().get(rowId);
    return al && this.clock() - al.t < 60 * 60_000 ? al : undefined;
  }

  toggleAlertHistory(id: number): void {
    this.alertsOpen.update((s) => {
      const next = new Set(s);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  onAlertsScroll(el: HTMLElement): void {
    this.alertsAtEnd.set(el.scrollTop + el.clientHeight >= el.scrollHeight - 4);
  }

  dismissAlert(id: number): void {
    this.alerts.update((list) => list.filter((a) => a.id !== id));
  }

  dismissAlerts(): void {
    this.alerts.set([]);
  }

  /** The tone of any verdict-like word: red for Close / Don't open, amber for Watch / Wait, green for Hold / Open. */
  protected tone(v: string | undefined): 'close' | 'watch' | 'hold' {
    return v === 'Close' || v === 'Skip' || v === "Don't open" ? 'close' : v === 'Watch' || v === 'Close soon' || v === 'Caution' || v === 'Wait' ? 'watch' : 'hold';
  }
  protected verdictBadge(v: string | undefined): BadgeVariants['variant'] {
    return this.tone(v);
  }

  /** The most important Close or Watch reason, shown under a collapsed position row. */
  protected headline(a: Assessment): string | undefined {
    return (a.reasons.find((r) => r.level === 'Close') ?? a.reasons.find((r) => r.level === 'Watch'))?.text;
  }

  /** The card's reason line: without "(first seen …)" when the facts line already shows the time out of range. */
  protected cardReason(a: Assessment): string | undefined {
    const line = this.headline(a);
    return line && /^out of range \d/.test(this.facts(a) ?? '') ? withoutFirstSeen(line) : line;
  }

  /** The card's latest alert, and whether it only repeats the reason line above it. */
  protected cardAlertFor(a: Assessment): { al: AlertRow; repeat: boolean } | undefined {
    const al = this.cardAlert(this.rowId(a));
    if (!al) return undefined;
    return { al, repeat: a.verdict !== 'Hold' && repeatsReason(al, this.headline(a), a.verdict) };
  }

  /** Privacy mode (on by default): wallet and position addresses show as •••• everywhere. */
  protected readonly privacy = signal(this.loadPrivacy());
  protected readonly walletText = (a: string) => (this.privacy() ? '••••' : short(a));

  private loadPrivacy(): boolean {
    try {
      return localStorage.getItem('lp-close-advisor-privacy') !== 'off';
    } catch {
      return true;
    }
  }

  togglePrivacy(): void {
    this.privacy.update((v) => !v);
    try {
      localStorage.setItem('lp-close-advisor-privacy', this.privacy() ? 'on' : 'off');
    } catch {
      // Storage unavailable: lasts for this session.
    }
  }

  protected walletTip(w: TrackedWallet): string {
    const r = this.resolved().get(w.address);
    const parts = [w.label || 'No label', this.privacy() ? this.walletText(w.address) : w.address];
    if (r?.kind === 'position') parts.push(`Position account, owned by ${r.hawkfi ? 'HawkFi wallet' : 'wallet'} ${this.walletText(r.owner)}`);
    else if (r?.kind === 'hawkfi') parts.push('HawkFi wallet (HFI)');
    const n = this.walletCounts().get(w.address);
    if (this.duplicates().has(w.address)) parts.push('Same owner as an entry above; its positions are listed there.');
    else if (n === 0) {
      const seen = this.lastSeenWithPositions().get(w.address);
      parts.push(`No open positions right now.${seen ? ` Last had one ${this.age(seen)} ago.` : ''}`);
    }
    return parts.join('\n');
  }

  protected walletError(address: string): string | undefined {
    return this.walletErrors().find((e) => e.wallet.address === address)?.message;
  }

  /** When each wallet last had an open position, from the journal. */
  protected readonly lastSeenWithPositions = computed(() => {
    const m = new Map<string, number>();
    for (const p of this.journal.predictions()) {
      if (p.kind === 'check') continue;
      const w = p.key.split(':')[0];
      m.set(w, Math.max(m.get(w) ?? 0, p.t));
    }
    return m;
  });
  protected readonly filter = signal<Verdict | 'All'>('All');
  protected readonly expanded = signal<Set<string>>(new Set());

  protected readonly counts = computed(() => {
    const c = { Close: 0, Watch: 0, Hold: 0 };
    for (const a of this.assessments()) c[a.verdict]++;
    return c;
  });
  protected readonly totalValue = computed(() =>
    this.assessments().reduce((s, a) => s + a.holding.balancesUsd, 0),
  );
  protected readonly visible = computed(() => {
    const f = this.filter();
    const order: Record<Verdict, number> = { Close: 0, Watch: 1, Hold: 2 };
    return this.assessments()
      .filter((a) => f === 'All' || a.verdict === f)
      .sort((a, b) => order[a.verdict] - order[b.verdict] || b.holding.balancesUsd - a.holding.balancesUsd);
  });

  protected readonly thresholdFields: { key: keyof Thresholds; label: string; unit: string }[] = [
    { key: 'outOfRangeHours', label: 'Close when out of range for', unit: 'hours' },
    { key: 'maxRecoveryDays', label: 'Close when fees need longer than this to recover a loss', unit: 'days' },
    { key: 'refreshSeconds', label: 'Refresh automatically every', unit: 'sec (0 = off)' },
    { key: 'liveVolumeSeconds', label: 'Fast volume check on open positions every', unit: 'sec (0 = off)' },
    { key: 'alertSound', label: 'Play a sound with alerts', unit: '1 = on, 0 = off' },
    { key: 'closeAlarm', label: 'Close alarm: siren every 30 s until acknowledged, sticky notification, flashing tab', unit: '1 = on, 0 = off' },
    { key: 'quietFromHour', label: 'Quiet hours for the Close alarm sound: from', unit: 'hour 0-23 (-1 = off)' },
    { key: 'quietToHour', label: '...to', unit: 'hour 0-23' },
    { key: 'personalStopPct', label: 'Your stop: a position this far down, fees in (shown on cards; the Pool check plans and simulates with it)', unit: '% (0 = off: the volatility SL)' },
    { key: 'personalStopHours', label: 'Your time stop (shown on cards only): still losing after', unit: 'hours (0 = off)' },
    { key: 'giveBackMinPct', label: 'Give-back alarm: once a position has been this far up (fees in)…', unit: '% (0 = off)' },
    { key: 'giveBackSharePct', label: '…alarm when it has given back this share of its peak', unit: '% of the peak (0 = off)' },
    { key: 'hawkfiFeePct', label: 'HawkFi fee on collected fees (estimate, for the wallet figures)', unit: '%' },
    { key: 'skipHeldAlerts', label: 'Alerts about a pool I hold don\u2019t start a Pool check (shown on the position card instead); the first alert about another pool of a token I hold still does', unit: '1 = on, 0 = check anyway' },
    { key: 'alertRecheckMin', label: 'A pool checked this recently isn\u2019t checked again for a new alert (it shares that check)', unit: 'minutes' },
    { key: 'feeRealized', label: 'Fee estimates use what the pool actually earned (fees ÷ volume, last hour), never below its base fee', unit: '1 = on, 0 = the higher of the base fee and Meteora current-fee field' },
    { key: 'horizonAlerts', label: 'Judge volume on a sliding horizon: live alerts and card verdicts (candles grow with time held, vs each pool’s own normal)', unit: '1 = on, 0 = old fixed windows' },
    { key: 'volumeFadeClosePct', label: 'Close when recent volume pace is below the 4h pace by', unit: '%' },
    { key: 'volumeFadeWatchPct', label: 'Watch when it is below by', unit: '%' },
    { key: 'volumeSpikeMultiple', label: 'Call it a spike when recent pace is at least', unit: '× the 4h pace' },
    { key: 'clusterWatchPct', label: 'A holder cluster alone is a Watch from', unit: '% of supply' },
    { key: 'clusterStrongWallets', label: 'A holder cluster counts as strong from', unit: 'wallets' },
    { key: 'clusterStrongPct', label: '...holding together at least', unit: '% of supply' },
    { key: 'exitCoordWallets', label: 'Cluster / sniper selling means Close from', unit: 'wallets in 10 min' },
    { key: 'exitCoordPct', label: '...or when they sell', unit: '% of their bag in 10 min' },
    { key: 'slBufferPct', label: 'Suggested SL sits under the range bottom by', unit: '%' },
    { key: 'plannedHoldHours', label: 'Planned hold (flag an SL fees can’t win back within it)', unit: 'hours' },
    { key: 'assumeSl', label: 'I set stop-losses in HawkFi (1 = yes, 0 = no)', unit: '' },
    { key: 'shapeSwitchCostPct', label: 'Switching a position’s shape costs about', unit: '% (close + reopen)' },
    { key: 'holdMinPProfit', label: 'Hold (1–4h) Open needs a chance of profit of', unit: '%' },
    { key: 'holdMaxAvgLossPct', label: '...and an average result no worse than minus', unit: '%' },
    { key: 'watchedSellBagPct', label: 'A watched wallet selling means Close from', unit: '% of its bag in 10 min' },
    { key: 'watchedSellSupplyPct', label: '...or', unit: '% of supply in 10 min' },
    { key: 'interestingVolumePerMin', label: 'Token volume (all DEXes) is interesting from', unit: 'USD/min' },
    { key: 'minFeeApr', label: 'Watch when the fee APR is under', unit: '%' },
    { key: 'minAlertAgeMin', label: 'No low-fee or volume-fading Watch on positions younger than', unit: 'minutes' },
    { key: 'rerangeMarginPct', label: 'Re-range or wait: call it only when one side wins by at least', unit: '% of the position' },
    { key: 'rugScoreClose', label: 'Close when RugCheck risk score is at least', unit: '/100' },
    { key: 'concentrationPct', label: 'Watch when holders, insiders, bundlers or snipers hold', unit: '% of supply' },
    { key: 'tpWindowMin', label: 'TP: best reasonable gain within', unit: 'minutes' },
    { key: 'tpPercentile', label: 'TP: percentile of simulated peaks (higher = more ambitious)', unit: 'th' },
    { key: 'tpHorizonHours', label: 'Pool check: look ahead (time in range, SL)', unit: 'hours' },
    { key: 'establishedMcapUsd', label: 'Judge on longer windows from a market cap of', unit: 'USD' },
    { key: 'establishedAgeDays', label: '...or a token age of', unit: 'days' },
    { key: 'recoveryLikelyScore', label: 'Recovery outlook is Likely from a score of', unit: '/100' },
    { key: 'recoveryUnlikelyScore', label: 'Recovery outlook is Unlikely at a score of', unit: '/100 or less' },
    { key: 'recoverPct', label: 'Track record counts a dip as recovered at a return of at least', unit: '%' },
  ];

  /** Settings sections; anything not listed lands under Advanced. */
  protected readonly thresholdGroups = (() => {
    const groups: { title: string; keys: string[]; open?: boolean }[] = [
      { title: 'Alerts and refresh', keys: ['refreshSeconds', 'liveVolumeSeconds', 'alertSound', 'closeAlarm', 'quietFromHour', 'quietToHour', 'horizonAlerts', 'interestingVolumePerMin', 'skipHeldAlerts', 'alertRecheckMin', 'hawkfiFeePct'], open: true },
      { title: 'Entry: Quick and Hold calls', keys: ['tpWindowMin', 'tpPercentile', 'tpHorizonHours', 'holdMinPProfit', 'holdMaxAvgLossPct', 'shapeSwitchCostPct', 'feeRealized'] },
      { title: 'Exit: SL and sell-offs', keys: ['personalStopPct', 'personalStopHours', 'giveBackMinPct', 'giveBackSharePct', 'slBufferPct', 'plannedHoldHours', 'assumeSl', 'exitCoordWallets', 'exitCoordPct', 'watchedSellBagPct', 'watchedSellSupplyPct', 'clusterWatchPct', 'clusterStrongWallets', 'clusterStrongPct'] },
      { title: 'Close rules for open positions', keys: ['outOfRangeHours', 'maxRecoveryDays', 'volumeFadeClosePct', 'volumeFadeWatchPct', 'volumeSpikeMultiple', 'minFeeApr', 'minAlertAgeMin', 'rerangeMarginPct', 'rugScoreClose', 'concentrationPct'] },
    ];
    const listed = new Set(groups.flatMap((g) => g.keys));
    const byKey = new Map(this.thresholdFields.map((f) => [f.key as string, f]));
    return [
      ...groups.map((g) => ({ title: g.title, open: !!g.open, fields: g.keys.map((k) => byKey.get(k)).filter((f) => !!f) })),
      { title: 'Advanced', open: false, fields: this.thresholdFields.filter((f) => !listed.has(f.key)) },
    ];
  })();

  private previousVerdicts = new Map<string, Verdict>();
  /** When each repeating job last ran, for the slower pace while the tab is hidden. */
  private readonly lastRunAt = new Map<string, number>();
  /**
   * Whether a repeating job should run now: always while the tab is visible; while it's hidden,
   * only every `hiddenMs` (fewer API calls when you're elsewhere; fast drops still checked).
   */
  private whenDue(job: string, hiddenMs: number): boolean {
    const now = Date.now();
    if (document.hidden && now - (this.lastRunAt.get(job) ?? 0) < hiddenMs) return false;
    this.lastRunAt.set(job, now);
    return true;
  }

  constructor() {
    const destroyRef = inject(DestroyRef);
    let timer: ReturnType<typeof setInterval> | undefined;
    effect(() => {
      const seconds = this.settings.thresholds().refreshSeconds;
      clearInterval(timer);
      if (seconds > 0) timer = setInterval(() => this.whenDue('analyze', HIDDEN_REFRESH_MS) && this.analyze(), Math.max(15, seconds) * 1000);
    });
    let liveTimer: ReturnType<typeof setInterval> | undefined;
    effect(() => {
      const seconds = this.settings.thresholds().liveVolumeSeconds;
      clearInterval(liveTimer);
      if (seconds > 0) liveTimer = setInterval(() => this.whenDue('live', HIDDEN_LIVE_MS) && this.liveTick(), Math.max(10, seconds) * 1000);
    });
    // Theme: spartan's components key off a `dark` class on <html> (index.html sets it before first paint).
    const darkQuery = matchMedia('(prefers-color-scheme: dark)');
    const applyTheme = () => {
      const t = this.theme();
      document.documentElement.classList.toggle('dark', t === 'dark' || (t === 'system' && darkQuery.matches));
    };
    effect(applyTheme);
    // Base colour: a data-base attribute on <html> picks the token set in styles.css (Stone has none).
    effect(() => {
      const b = this.baseColor();
      if (b === 'stone') document.documentElement.removeAttribute('data-base');
      else document.documentElement.setAttribute('data-base', b);
    });
    darkQuery.addEventListener('change', applyTheme);
    destroyRef.onDestroy(() => darkQuery.removeEventListener('change', applyTheme));
    void this.pingJournal();
    const clockTimer = setInterval(() => {
      this.clock.set(Date.now());
      void this.pingJournal();
    }, 30_000);
    const usageTimer = setInterval(() => this.tab() === 'settings' && !document.hidden && this.refreshUsage(), 10_000);
    destroyRef.onDestroy(() => clearInterval(usageTimer));
    // Every 10 minutes, the last 10 whole minutes of outside calls go to the journal (counts only).
    const usageLogTimer = setInterval(() => {
      const to = Math.floor(Date.now() / 60_000);
      const rows = usage.between(to - 10, to).filter((r) => !r.source.startsWith('Journal'));
      if (rows.length) void postJson(`${location.origin}/api/journal/api-usage`, rows.map((r) => ({ id: `${to}:${r.source}:${r.purpose}`, t: to * 60_000, minutes: 10, hidden: document.hidden || undefined, ...r }))).catch(() => undefined);
    }, 10 * 60_000);
    destroyRef.onDestroy(() => clearInterval(usageLogTimer));
    effect(() => this.tab() === 'settings' && untracked(() => this.refreshUsage()));
    // Ctrl+Shift+H toggles privacy mode.
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'h') {
        e.preventDefault();
        this.togglePrivacy();
      }
    };
    document.addEventListener('keydown', onKey);
    destroyRef.onDestroy(() => document.removeEventListener('keydown', onKey));
    // Market volume rhythm: rebuilt hourly (refresh is a no-op while the cached curve is fresh).
    this.rhythm.refresh().catch(() => undefined);
    const rhythmTimer = setInterval(() => this.rhythm.refresh().catch(() => undefined), 10 * 60_000);
    destroyRef.onDestroy(() => clearInterval(rhythmTimer));
    // Cluster / sniper sell-off watch: one pass every 15s (each token polled every 45s held, 2 min checked).
    // Close alarm: siren repeats, and the tab title and icon flash while one is unacknowledged.
    const alarmTimer = setInterval(() => this.alarmTick(), 5_000);
    destroyRef.onDestroy(() => clearInterval(alarmTimer));
    const baseTitle = document.title;
    const iconLink = document.querySelector<HTMLLinkElement>('link[rel~="icon"]');
    const baseIcon = iconLink?.href;
    let flashOn = false;
    const flashTimer = setInterval(() => {
      const now = Date.now();
      const active = [...this.closeAlarms().values()].filter((a) => alarmActive(a, now));
      if (!active.length) {
        if (document.title !== baseTitle) document.title = baseTitle;
        if (iconLink && baseIcon && iconLink.href !== baseIcon) iconLink.href = baseIcon;
        return;
      }
      flashOn = !flashOn;
      const first = active[0];
      document.title = flashOn ? `🔴 CLOSE ${first.pair}${active.length > 1 ? ` +${active.length - 1}` : ''}` : baseTitle;
      if (iconLink) iconLink.href = flashOn ? ALARM_ICON : (baseIcon ?? ALARM_ICON);
    }, 1_000);
    destroyRef.onDestroy(() => clearInterval(flashTimer));
    const exitTimer = setInterval(() => this.whenDue('exit', HIDDEN_LIVE_MS) && this.exitTick().catch(() => undefined), 15_000);
    destroyRef.onDestroy(() => clearInterval(exitTimer));
    // Back in view after a slower spell: refresh at once.
    const onVisible = () => {
      if (document.hidden || !this.settings.wallets().length) return;
      if (Date.now() - (this.lastRunAt.get('analyze') ?? 0) > 30_000) void this.analyze();
      if (Date.now() - (this.lastRunAt.get('live') ?? 0) > 15_000) void this.liveTick();
    };
    document.addEventListener('visibilitychange', onVisible);
    destroyRef.onDestroy(() => document.removeEventListener('visibilitychange', onVisible));
    // Re-range or wait: score logged suggestions once their 1h / 4h have passed.
    void this.rerange.score();
    const gmgnRetryTimer = setInterval(() => void this.gmgnRetryTick(), 30_000);
    destroyRef.onDestroy(() => clearInterval(gmgnRetryTimer));
    const rerangeTimer = setInterval(() => void this.rerange.score(), 5 * 60_000);
    destroyRef.onDestroy(() => clearInterval(rerangeTimer));
    const tingTimer = setInterval(() => this.tingTick().catch(() => undefined), 10_000);
    destroyRef.onDestroy(() => clearInterval(tingTimer));
    this.journal.load().then(() => this.tingTick()).catch(() => undefined);
    destroyRef.onDestroy(() => {
      clearInterval(timer);
      clearInterval(liveTimer);
      clearInterval(clockTimer);
    });
    this.journal.load();
    // Check straight away on page load (and after a dev-server reload) when wallets are saved.
    if (this.settings.wallets().length) setTimeout(() => this.analyze(), 0);
    this.journal.load().then(() => this.refreshReplays(true)).catch(() => undefined);
    // Past checks' marks: re-scored every 10 minutes (a check needs 10+ minutes of candles anyway).
    const replayTimer = setInterval(() => void this.refreshReplays(true), 10 * 60_000);
    destroyRef.onDestroy(() => clearInterval(replayTimer));
    this.scoreShapes().catch(() => undefined);
    const shapeTimer = setInterval(() => this.scoreShapes().catch(() => undefined), 10 * 60_000);
    destroyRef.onDestroy(() => clearInterval(shapeTimer));
    // Wallet rows: open every one on load when the last choice was Expand all.
    try {
      if (localStorage.getItem(this.walletsOpenKey) === '1') this.walletOpen.set(new Set(this.settings.wallets().map((w) => w.address)));
    } catch {}
    // New positions open or closed to match Expand all / Collapse all.
    effect(() => {
      this.assessments();
      untracked(() => this.openNewCards());
    });
    // Re-score open positions when the learned model changes (first activation, retrain, reset).
    effect(() => {
      this.journal.activeModel();
      this.journal.activeModel15();
      untracked(() => this.reassess());
    });
  }

  enableAlerts(): void {
    if ('Notification' in window) Notification.requestPermission();
  }

  protected readonly alertsOn = () => 'Notification' in window && Notification.permission === 'granted';

  // ---- Your trading history per wallet (personal.service.ts)

  protected readonly personal = inject(PersonalService);
  protected pasteLearn = true;
  protected readonly progressPct = progressPct;
  protected readonly sparkPoints = sparkPoints;
  protected readonly sparkZero = sparkZero;
  protected historyOf(w: TrackedWallet): WalletHistory | undefined {
    return this.personal.state().get(w.address);
  }
  /** Estimated HawkFi fee for a wallet (0 for direct wallets). */
  protected hawkfiFeeOf(w: TrackedWallet): number {
    return hawkfiFee(this.historyOf(w)?.summary?.feesSol ?? 0, w.hawkfi, this.settings.thresholds().hawkfiFeePct);
  }
  /** Wallet rows opened in Settings; Expand all / Collapse all is remembered. */
  private readonly walletsOpenKey = 'lp-close-advisor-wallets-open';
  protected readonly walletOpen = signal<Set<string>>(new Set());
  protected readonly allWalletsOpen = computed(() => {
    const ws = this.settings.wallets();
    return ws.length > 0 && ws.every((w) => this.walletOpen().has(w.address));
  });
  protected toggleWallet(address: string): void {
    this.walletOpen.update((s) => {
      const n = new Set(s);
      if (n.has(address)) n.delete(address);
      else n.add(address);
      return n;
    });
  }
  protected setWalletsOpen(open: boolean): void {
    this.walletOpen.set(open ? new Set(this.settings.wallets().map((w) => w.address)) : new Set());
    try {
      localStorage.setItem(this.walletsOpenKey, open ? '1' : '0');
    } catch {}
  }
  /** "7 Oct" for an epoch-seconds time. */
  protected dayText(s: number | undefined): string {
    return s ? new Date(s * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '–';
  }

  /** The add-wallet form: collapsed behind "+ Add", always open while there are no wallets. */
  private readonly addRequested = signal(false);
  protected readonly addOpen = computed(() => this.addRequested() || !this.settings.wallets().length);

  openAdd(): void {
    this.pasteMessage.set('');
    this.addRequested.set(true);
    setTimeout(() => document.getElementById('paste')?.focus(), 0);
  }

  closeAdd(): void {
    this.addRequested.set(false);
  }

  addPasted(): void {
    const { valid, invalid } = parseAddresses(this.pasteText);
    const before = new Set(this.settings.wallets().map((w) => w.address));
    const added = this.settings.addWallets(valid, this.pasteHawkfi, this.pasteLabel.trim(), this.pasteLearn);
    // New wallets with "Learn from this wallet's history" start their backfill in the background.
    if (this.pasteLearn) for (const w of this.settings.wallets().filter((x) => !before.has(x.address))) void this.personal.backfill(w);
    const parts = [`Added ${added} wallet${added === 1 ? '' : 's'}.`];
    if (valid.length > added) parts.push(`${valid.length - added} already in the list.`);
    if (invalid.length) parts.push(`Skipped ${invalid.length} entry that isn't a Solana address: ${invalid.slice(0, 3).join(', ')}.`);
    this.pasteMessage.set(parts.join(' '));
    if (added) {
      this.pasteText = '';
      this.pasteLabel = '';
      this.addRequested.set(false);
    }
  }

  setThreshold(key: keyof Thresholds, value: number): void {
    if (Number.isFinite(value)) this.settings.thresholds.update((t) => ({ ...t, [key]: value }));
    this.reassess();
  }

  setKey(key: 'jupiter' | 'solanaTracker' | 'solanaRpc' | 'gmgn', value: string): void {
    this.settings.keys.update((k) => ({ ...k, [key]: value.trim() }));
    this.tokenRisk.clearCache();
  }

  /**
   * 20-minute TP for each open position: its bins (range read on-chain, value spread evenly across
   * them), your share of each bin's liquidity, and the simulator in sided.ts.
   */
  private async updatePositionTps(
    holdings: Assessment['holding'][],
    paces: Map<string, VolumePace | undefined>,
    pools: Map<string, Assessment['pool'] | undefined>,
  ): Promise<void> {
    const SOL = 'So11111111111111111111111111111111111111112';
    const solUsd = await this.solPrice.get();
    if (solUsd) this.solUsdNow.set(solUsd);
    const t = this.settings.thresholds();
    const out = new Map<string, TpRow>();
    await Promise.all(
      holdings.map(async (h) => {
        const id = holdingId(h);
        const pace = paces.get(h.poolAddress);
        const pool = pools.get(h.poolAddress);
        const note = (n: string): void => void out.set(id, { note: n, solUsd });
        if (!solUsd) return note('No SOL price, so no TP.');
        if (h.tokenYMint !== SOL) return note('TP needs a TOKEN-SOL pool.');
        if (!pace || !pool) {
          // Keep the last good TP/SL (marked as old) when the candles didn't arrive this time.
          const prev = this.tpByRow().get(id);
          if (prev && (prev.tp || prev.sl)) return void out.set(id, { ...prev, stale: true, note: 'No candle data this refresh (rate limited?): showing the last good figures.' });
          return note('No candle data, so no TP.');
        }
        if (historyMinutes(pace) < MIN_HISTORY_MIN) return note(`Only ${Math.round(historyMinutes(pace))} minutes of price history, so no TP yet.`);
        try {
          const [liq, shapes] = await Promise.all([
            this.solana.binLiquidity(h.poolAddress),
            Promise.all(h.positions.map((p) => this.solana.positionShape(p).catch((e) => ({ error: String(e?.message ?? e) })))),
          ]);
          const step = 1 + h.binStep / 10000;
          const binValueSol = (b: number, raw: { x: bigint; y: bigint }) => (Number(raw.y) + Number(raw.x) * Math.pow(step, b)) / 1e9;
          // Your liquidity (SOL value) and fee share per bin, from each position's on-chain shares.
          const mine = new Map<number, { sol: number; share: number }>();
          const failed: string[] = [];
          for (const s of shapes) {
            if ('error' in s) {
              failed.push(s.error);
              continue;
            }
            s.shares.forEach((sh, i) => {
              const b = s.lower + i;
              const raw = liq.bins.get(b);
              if (!raw || !raw.supply || !sh) return;
              const frac = Number((sh * 1_000_000n) / raw.supply) / 1_000_000;
              const cur = mine.get(b) ?? { sol: 0, share: 0 };
              mine.set(b, { sol: cur.sol + frac * binValueSol(b, raw), share: Math.min(1, cur.share + frac) });
            });
          }
          let bins: PositionBin[];
          let assumedSpot: string | undefined;
          if (!failed.length && mine.size) {
            bins = [...mine.entries()].sort((a, b) => a[0] - b[0]).map(([b, m]) => ({ ratio: Math.pow(step, b - liq.activeId), liquiditySol: m.sol, share: m.share }));
          } else {
            // Shape unreadable: spread today's value evenly over the bin range instead (assumed Spot).
            assumedSpot = failed[0] ?? 'no liquidity found in the position';
            const ranges = await Promise.all(h.positions.map((p) => this.solana.positionRange(p).catch(() => undefined)));
            const ids = new Set<number>();
            for (const r of ranges) if (r) for (let b = r.lower; b <= r.upper; b++) ids.add(b);
            if (!ids.size) return note("Couldn't read the position's bin range, so no TP.");
            const ratios = [...ids].map((b) => Math.pow(step, b - liq.activeId));
            const unit = ratios.reduce((s, r) => s + (1 >= r ? 1 : 1 / r), 0);
            const per = h.balancesUsd / solUsd / unit;
            bins = [...ids].map((b, k) => {
              const raw = liq.bins.get(b);
              const total = raw ? binValueSol(b, raw) : 0;
              return { ratio: ratios[k], liquiditySol: per, share: total > 0 ? Math.min(1, per / total) : 1 };
            });
          }
          const shape = describeShape(bins.map((b) => b.liquiditySol), bins.map((b) => b.ratio));
          // HawkFi keeps re-centring its liquidity on the price; plain positions stay where they are.
          const follows = h.wallet.hawkfi || !h.pnlReliable;
          const lastHour = pace.candles.filter((c) => c.t > pace.candles[pace.candles.length - 1].t - 3600);
          const fit = fitDecay(pace.candles, pace.resolutionSec, pace.windows?.decayMin ?? 60);
          // SL under the bottom of the position's current range (HawkFi: wherever it has moved to).
          // Its noise floor uses the median hour of the last 6, so one spike hour doesn't widen it.
          const sigma = volatilityPerMin(lastHour, pace.resolutionSec) ?? 0;
          const calm = calmVolatilityPerMin(pace.candles, pace.resolutionSec, 6);
          const bottom = Math.min(...bins.map((b) => b.ratio)) / Math.sqrt(step);
          const slSug = suggestedSl(Math.min(1, bottom), calm?.sigma ?? sigma, t.slBufferPct, calm ? `the median hour's (last ${calm.hours}h)` : "an hour's");
          const v0 = binsValue(1, bins);
          // The simulations exit at your stop (Settings → Exit) when it's set, else at the volatility SL.
          const exitRatio = t.personalStopPct > 0 ? binsStopRatio(t.personalStopPct, bins) : slSug.ratio;
          const mcap = [h.tokenXMint, h.tokenYMint].map((m) => this.raw?.risks.get(m)?.mcapUsd).find((x) => x !== undefined);
          const positionPct = v0 > 0 ? ((binsValue(slSug.ratio, bins) - v0) / v0) * 100 : 0;
          // Fee rate now, as % of value per hour: this pool's fees at the current volume over its TVL.
          const feePctPerHour = pool.tvl > 0 ? (((fit?.nowPerMin ?? pace.recentPerMin) * 60 * pool.lpFeePct) / 100 / pool.tvl) * 100 : 0;
          const winBackH = winBackHours(positionPct, feePctPerHour);
          const sl = {
            pricePct: (slSug.ratio - 1) * 100,
            positionPct,
            mcap: mcap !== undefined ? mcap * slSug.ratio : undefined,
            basis: slSug.basis,
            rule: slSug.rule,
            bufferPct: (slSug.bufferRatio - 1) * 100,
            noisePct: (slSug.noiseRatio - 1) * 100,
            winBackH,
            tooVolatile: winBackH === undefined || winBackH > t.plannedHoldHours,
          };
          // Shape: what it is now, and how each shape would do over this range and value.
          const cls = classifyShape(bins.map((b) => b.liquiditySol), bins.map((b) => b.ratio), h.binStep);
          const shapeIn = {
            ratios: bins.map((b) => b.ratio),
            binStep: h.binStep,
            othersSol: bins.map((b) => (b.share > 0 ? b.liquiditySol * (1 / b.share - 1) : 0)),
            valueSol: v0,
            volumeSolPerMin: (fit?.nowPerMin ?? pace.recentPerMin) / solUsd,
            halfLifeMin: fit?.halfLifeMin,
            lpFeePct: pool.lpFeePct,
            sigmaPerMin: sigma,
            trendPerMin: trendPerMin(pace),
            horizonMin: 240,
            slRatio: t.assumeSl > 0 ? exitRatio : undefined,
            follow: follows ? { triggerBins: HAWKFI_RESHAPE_BINS, costPct: HAWKFI_REBALANCE_COST_PCT } : undefined,
          };
          const compared = assumedSpot ? undefined : compareShapes(shapeIn);
          const shapeReport: ShapeReport | undefined = compared
            ? { current: cls.shape, matchPct: cls.matchPct, results: compared, advice: shapeAdvice(compared, cls.matchPct >= 60 ? cls.shape : undefined, t.shapeSwitchCostPct), follows }
            : undefined;
          if (shapeReport) this.logShape(h.poolAddress, `${h.tokenX}-${h.tokenY}`, shapeReport, { ratios: shapeIn.ratios, othersSol: shapeIn.othersSol, valueSol: v0, binStep: h.binStep, lpFeePct: pool.lpFeePct, solUsd }, Date.now());
          const tp = peakTp({
            slRatio: t.assumeSl > 0 ? exitRatio : undefined,
            bins,
            binStep: h.binStep,
            volumeSolPerMin: (fit?.nowPerMin ?? pace.recentPerMin) / solUsd,
            halfLifeMin: fit?.halfLifeMin,
            lpFeePct: pool.lpFeePct,
            sigmaPerMin: volatilityPerMin(lastHour, pace.resolutionSec) ?? 0,
            trendPerMin: trendPerMin(pace),
            windowMin: t.tpWindowMin,
            percentile: t.tpPercentile,
            follow: follows ? { triggerBins: HAWKFI_RESHAPE_BINS, costPct: HAWKFI_REBALANCE_COST_PCT } : undefined,
          });
          const half = Math.sqrt(step);
          const range = { lowPct: (Math.min(...bins.map((b) => b.ratio)) / half - 1) * 100, highPct: (Math.max(...bins.map((b) => b.ratio)) * half - 1) * 100 };
          // The position's value at the pool's price now, from its on-chain bins (not when the shape was assumed).
          const valueSol = assumedSpot ? undefined : v0;
          const valueAt = Date.now();
          const valueFor = positionSet(h.positions);
          out.set(id, tp ? { tp, solUsd, shape, assumedSpot, follows, sl, shapeReport, range, at: Date.now(), valueSol, valueAt, valueFor } : { note: "Price hasn't moved recently, so no TP.", solUsd, shape, assumedSpot, sl, shapeReport, range, valueSol, valueAt, valueFor });
          this.posModels.set(id, posModel(bins, h.binStep, pool.lpFeePct, solUsd, follows ? HAWKFI_RESHAPE_BINS : undefined));
          // Fully out of range: compare staying with moving next to the price (logged and scored).
          const allOut = h.positions.length > 0 && h.positionsOutOfRange.length === h.positions.length;
          const oneSide = bins.every((b) => b.ratio > 1) || bins.every((b) => b.ratio < 1);
          if (allOut && oneSide && !assumedSpot) {
            const othersSol = (offset: number) => {
              const raw = liq.bins.get(liq.activeId + offset);
              return raw ? binValueSol(liq.activeId + offset, raw) : 0;
            };
            const move = moveBins(bins, h.binStep, follows ? HAWKFI_REBALANCE_COST_PCT : t.shapeSwitchCostPct, othersSol);
            const slRatio = t.assumeSl > 0 ? exitRatio : undefined;
            const res = rerangeCompare({ stay: bins, move, binStep: h.binStep, volumeSolPerMin: (fit?.nowPerMin ?? pace.recentPerMin) / solUsd, halfLifeMin: fit?.halfLifeMin, lpFeePct: pool.lpFeePct, sigmaPerMin: sigma, trendPerMin: trendPerMin(pace), slRatio, paths: 1500 });
            if (res) {
              const calls = res.at.map((a) => ({ horizonMin: a.horizonMin, call: rerangeCall(a, res.valueSol, t.rerangeMarginPct) }));
              const pacePct = pace.basePerMin > 0 ? (pace.recentPerMin / pace.basePerMin) * 100 : undefined;
              const row = out.get(id);
              if (row) row.rerange = { res, calls, pacePct };
              const now = Date.now();
              void this.rerange.log({
                id: `${id}:${now}`,
                t: now,
                key: id,
                pool: h.poolAddress,
                symbol: `${h.tokenX}-${h.tokenY}`,
                stay: posModel(bins, h.binStep, pool.lpFeePct, solUsd),
                move: posModel(move, h.binStep, pool.lpFeePct, solUsd),
                calls: res.at.map((a, k) => ({ horizonMin: a.horizonMin, call: calls[k].call, lean: a.diffSol > 0 ? 'Move' : 'Stay', diffSol: a.diffSol, pMoveWins: a.pMoveWins, stayNetSol: a.stay.netSol, moveNetSol: a.move.netSol, pReenter: a.stay.pReenter })),
                valueSol: res.valueSol,
                reenterPct: res.reenterPct,
                moveFeesPerHourSol: res.moveFeesPerHourSol,
                pacePct,
                slRatio,
              });
            }
          }
        } catch (e: any) {
          // Keep the last good TP/SL/shape (marked as old) rather than blanking it on a failed refresh.
          const prev = this.tpByRow().get(id);
          if (prev?.tp) out.set(id, { ...prev, stale: true, note: `Last refresh failed: ${e?.message ?? e}` });
          else note(`Couldn't work out the TP: ${e?.message ?? e}`);
        }
        // Show each position as soon as it's done, so one slow pool doesn't hold back the rest.
        this.tpByRow.update((m) => new Map(m).set(id, out.get(id)!));
      }),
    );
    this.tpByRow.set(out);
  }

  /** Pool check: a pool address runs straight away; a token address lists its pools to pick from. */
  async poolCheck(): Promise<void> {
    const input = this.checkInput.trim();
    this.checkMessage.set('');
    this.checkChoices.set([]);
    this.checkResult.set(undefined);
    if (!isSolanaAddress(input)) {
      this.checkMessage.set("That isn't a Solana address. Paste a Meteora DLMM pool address or a token address.");
      return;
    }
    this.checkBusy.set(true);
    this.checkingName.set('');
    try {
      const detail = await this.meteora.poolDetail(input);
      if (detail) {
        await this.userCheck(detail.summary);
        return;
      }
      const pools = await this.meteora.poolsForToken(input);
      if (!pools.length) this.checkMessage.set('No Meteora DLMM pool found for that address.');
      else if (pools.length === 1) await this.userCheck(pools[0]);
      else this.checkChoices.set(pools);
    } catch (e: any) {
      this.checkMessage.set(e?.message ?? String(e));
    } finally {
      this.checkBusy.set(false);
    }
  }

  async pickPool(p: PoolSummary): Promise<void> {
    this.checkChoices.set([]);
    this.checkBusy.set(true);
    try {
      await this.userCheck(p);
    } catch (e: any) {
      this.checkMessage.set(e?.message ?? String(e));
    } finally {
      this.checkBusy.set(false);
    }
  }

  /** Checks you start (typed, pasted, picked or re-checked) running now, start to finish. */
  protected readonly userChecks = signal(0);
  /** The pool your running check is for, shown while it runs. */
  protected readonly checkingName = signal('');

  /**
   * A check you started: shown in the Pool check panel, ahead of background (Ting / Smart LP) checks
   * in the API queues, and background checks wait for it. An alert about the same pool that comes in
   * meanwhile (or is waiting) shares this result instead of checking again.
   */
  private async userCheck(p: PoolSummary): Promise<EntryVerdict> {
    this.userChecks.update((n) => n + 1);
    this.checkingName.set(`${p.tokenX}-${p.tokenY}`);
    this.checkingPool.set(p.address);
    try {
      const mint = this.tokenMint(p);
      const held = this.heldMint(mint);
      let verdict: Promise<EntryVerdict> | undefined;
      const shared = this.tingDedupe.run([p.address, ...(mint ? [mint] : [])], Date.now(), () => {
        verdict = this.runCheck(p);
        return verdict.then((v) => ({ pool: p.address, symbol: `${p.tokenX}-${p.tokenY}`, call: v.call, held }));
      });
      shared.result.catch(() => undefined);
      // A background check of this pool is already running: yours runs anyway and shows here (cached data).
      return await (verdict ?? this.runCheck(p));
    } finally {
      this.userChecks.update((n) => n - 1);
      if (!this.userChecks()) this.checkingPool.set('');
    }
  }
  /** The pool your running check is for (its rows in the Pools card show "checking…"). */
  protected readonly checkingPool = signal('');

  private async runCheck(p: PoolSummary, opts: { silent?: boolean; source?: 'ting' | 'smartlp'; ting?: TingStats; smart?: SmartLpSummary; heldTokenNewPool?: boolean; gmgnRetry?: boolean } = {}): Promise<EntryVerdict> {
    const now = Date.now();
    const depositSol = this.checkDepositSol > 0 ? this.checkDepositSol : 1;
    const mints = [p.tokenXMint, p.tokenYMint].filter((m) => m && this.tokenRisk.shouldCheck(m));
    const SOL = 'So11111111111111111111111111111111111111112';
    const solUsd = await this.solPrice.get();
    if (!solUsd) throw new Error('Could not get the SOL price (Jupiter and CoinGecko), so the SOL amounts cannot be worked out. Try again.');
    const deposit = depositSol * solUsd;
    // Holder clusters: ~20 RPC calls, so started now and cached per token for 10 minutes.
    // GMGN calls for this check share a tag, so they can be dropped if the check comes out Skip.
    const checkTag = `check:${p.address}:${now}`;
    // Rate-limited APIs: a check you opened goes ahead of background (Ting) checks, behind held positions.
    const checkPriority = opts.silent ? PRIORITY_REST : PRIORITY_OPEN;
    // On the Free GMGN plan the funding call (top holders, weight 5) is left to held tokens.
    const clusterP = mints[0] ? this.holders.cluster(mints[0], now, undefined, { priority: GMGN_REST, tag: checkTag, skip: this.settings.thresholds().gmgnPlan < 20 }) : Promise.resolve(null);
    // The pool's bins (RPC) are read alongside the rest; the SOL-sided plan below needs them.
    const liqP = this.solana.binLiquidity(p.address);
    liqP.catch(() => undefined);
    // The token's market price (Jupiter, else GeckoTerminal), to compare with the pool's own price.
    const marketP = mints[0] ? this.marketPrice(mints[0]) : Promise.resolve(undefined);
    const [pool, shortPace, risks] = await Promise.all([
      this.meteora.pool(p.address).catch(() => undefined),
      this.candles.pace(p.address, now, checkPriority),
      // Launch time first, so the holder check can tell snipers (early buyers) apart.
      // GMGN comes second, below: only if the cheap checks don't already say Skip.
      Promise.all(mints.map((m) => this.tokenRisk.get(m, { gmgn: 'skip' }))).then((r) => {
        if (mints[0]) this.holders.setLaunch(mints[0], r[0]?.tokenCreatedAt);
        return r;
      }),
    ]);
    // Established tokens are judged on longer windows (1h/6h volume, 3h/12h trend on 5m candles).
    // Their longer candles and the token's long history don't depend on each other: fetched together.
    const established = this.tierFor(risks, now) === 'established';
    const [estPace, long] = await Promise.all([
      established ? this.candles.establishedPace(p.address, now, checkPriority).catch(() => undefined) : Promise.resolve(undefined),
      mints.length ? this.candles.longHistory(mints[0], p.address, checkPriority) : Promise.resolve(undefined),
    ]);
    let pace = estPace ?? shortPace;
    // A brand-new pool of an older token: borrow price history from the token's main pool.
    if (historyMinutes(pace) < MIN_HISTORY_MIN && mints[0]) {
      const borrowed = await this.candles.tokenMainPace(mints[0], pool?.tvl, now, established, checkPriority).catch(() => undefined);
      if (borrowed && historyMinutes(borrowed) >= MIN_HISTORY_MIN) pace = borrowed;
    }
    // Holder cluster, snipers and watched wallets are filled in after the first verdict (below).
    if (risks[0]) risks[0] = { ...risks[0], holderCluster: this.holders.peek(mints[0]) ?? undefined, groupExits: this.holders.exits(mints[0], now), watchedFlows: this.holders.flows(mints[0], now), freshKols: this.holders.freshKols(mints[0], now) };
    pace = withNormal(pace, this.rhythm.rhythm(), now);
    // Entries use the hand-set score (plus the entry model once it has learned), not the models
    // trained on held positions' dips, which answer a different question.
    // The entry models are scored per horizon below (show-only until they beat the hand-set score).
    const assessWith = (rs: TokenRisk[]) => assess(plannedHolding(p, deposit), pool, rs, this.settings.thresholds(), undefined, now, pace, undefined, long, undefined, undefined, this.rhythm.rhythm()?.nowVsNormal);
    let a = assessWith(risks);
    const levels = pace ? chartLevels(pace.candles, pace.resolutionSec) : undefined;
    // The chart-based plan is only a fallback for non-SOL pools, and needs enough history to mean anything.
    const plan = a.tp && historyMinutes(pace) >= MIN_HISTORY_MIN ? entryPlan(a.tp, levels, depositSol, solUsd) : undefined;
    // How Corey opens: SOL only, spread over N bins just below the price.
    let sided: SidedPlan | undefined;
    let sidedNote: string | undefined;
    // Calmer, gap-scaled noise (median hour of the last 6) for the SL floor and the range suggestion.
    const calm = pace ? calmVolatilityPerMin(pace.candles, pace.resolutionSec, 6) : undefined;
    let peak: PeakTp | undefined;
    let planShares: number[] | undefined;
    let planWeights: number[] | undefined;
    let widths: CheckResult['widths'];
    if (p.tokenYMint !== SOL) sidedNote = 'The SOL-sided plan needs a TOKEN-SOL pool.';
    else if (!pace || !pool) sidedNote = 'No candle data, so the SOL-sided plan can\'t be estimated.';
    else if (historyMinutes(pace) < MIN_HISTORY_MIN) {
      sidedNote = `Only ${Math.round(historyMinutes(pace))} minutes of price history for this pool, so volatility, time in range, TP and SL can't be estimated yet. Check again once it has traded for ${MIN_HISTORY_MIN}+ minutes.`;
    } else {
      try {
        const bins = Math.max(1, Math.min(300, Math.round(this.checkBins || 60)));
        const liq = await liqP;
        const step = 1 + p.binStep / 10000;
        // Existing liquidity in the bins below the price (up to the widest width compared), valued in SOL at each bin's price.
        const liquidity = Array.from({ length: Math.max(bins, MAX_WIDTH) }, (_, k) => {
          const id = liq.activeId - 1 - k;
          const b = liq.bins.get(id);
          return b ? (Number(b.y) + Number(b.x) * Math.pow(step, id)) / 1e9 : 0;
        });
        const binLiquiditySol = liquidity.slice(0, bins);
        const lastHour = pace.candles.filter((c) => c.t > pace.candles[pace.candles.length - 1].t - 3600);
        const fit = fitDecay(pace.candles, pace.resolutionSec, pace.windows?.decayMin ?? 60);
        const weights = shapeWeights(this.checkShape, bins);
        planWeights = weights;
        planShares = sidedBins(depositSol, bins, p.binStep, binLiquiditySol, weights).map((b) => Math.round(b.share * 1e5) / 1e5);
        // Volume trend: a rising pace stretches the hold and the volume used for the TP, a fading one shortens them.
        const paceRatio = momentum(pool, pace)?.ratio;
        const paceBoost = Math.sqrt(Math.min(2, Math.max(0.5, paceRatio ?? 1)));
        const simIn = {
          fadeMin: fadeMinutes(fit?.halfLifeMin, paceRatio),
          depositSol,
          binStep: p.binStep,
          volumeSolPerMin: (fit?.nowPerMin ?? pace.recentPerMin) / solUsd,
          halfLifeMin: fit?.halfLifeMin,
          lpFeePct: pool.lpFeePct,
          sigmaPerMin: volatilityPerMin(lastHour, pace.resolutionSec) ?? 0,
          horizonMin: this.settings.thresholds().tpHorizonHours * 60,
          slBufferPct: this.settings.thresholds().slBufferPct,
          // The SL's noise floor: the median hour of the last 6, gaps scaled (as on the cards).
          ...(calm ? { slSigmaPerMin: calm.sigma, slNoiseWindow: `the median hour's (last ${calm.hours}h)` } : {}),
          slExit: this.settings.thresholds().assumeSl > 0,
          stopPct: this.settings.thresholds().personalStopPct,
          // SL support: the nearer of the chart's swing-low support and the nearest Fib/ATH level below.
          ...nearerSupport(levels, a.outlook?.refs?.below),
        };
        sided = sidedPlan({ ...simIn, weights, bins, binLiquiditySol });
        // Widths compared on the same paths: the Hold horizon and the Quick 20 minutes (display only).
        if (sided) {
          const weightsFor = (b: number) => shapeWeights(this.checkShape, b);
          widths = {
            holdMin: simIn.horizonMin,
            hold: widthSweep(simIn, liquidity, weightsFor, WIDTHS, bins),
            quick: widthSweep({ ...simIn, horizonMin: 20 }, liquidity, weightsFor, WIDTHS, bins),
          };
        }
        if (!sided) sidedNote = "Price hasn't moved in the recent candles, so volatility, time in range, TP and SL can't be estimated.";
        const t = this.settings.thresholds();
        peak = peakTp({
          bins: sidedBins(depositSol, bins, p.binStep, binLiquiditySol, weights),
          binStep: p.binStep,
          volumeSolPerMin: ((fit?.nowPerMin ?? pace.recentPerMin) / solUsd) * paceBoost,
          halfLifeMin: fit?.halfLifeMin,
          lpFeePct: pool.lpFeePct,
          sigmaPerMin: volatilityPerMin(lastHour, pace.resolutionSec) ?? 0,
          trendPerMin: trendPerMin(pace),
          windowMin: t.tpWindowMin,
          percentile: t.tpPercentile,
          slRatio: t.assumeSl > 0 ? sided?.slPriceRatio : undefined,
        });
      } catch (e: any) {
        sidedNote = `Could not read the pool's bins: ${e?.message ?? e}`;
      }
    }
    // Shapes over the planned range: same deposit and bins, each shape on the same price paths.
    let checkShapes: ShapeReport | undefined;
    if (sided && pool && pace && planShares && planWeights) {
      const ratios = planWeights.map((_, k) => Math.pow(1 + p.binStep / 10000, -(k + 1)));
      const others = planWeights.map((w, k) => {
        const mine = depositSol * w;
        const sh = planShares![k] ?? 0;
        return sh > 0 ? mine * (1 / sh - 1) : 0;
      });
      const lastHour = pace.candles.filter((c) => c.t > pace!.candles[pace!.candles.length - 1].t - 3600);
      const fit = fitDecay(pace.candles, pace.resolutionSec, pace.windows?.decayMin ?? 60);
      const compared = compareShapes({
        ratios,
        binStep: p.binStep,
        othersSol: others,
        valueSol: depositSol,
        volumeSolPerMin: (fit?.nowPerMin ?? pace.recentPerMin) / solUsd,
        halfLifeMin: fit?.halfLifeMin,
        lpFeePct: pool.lpFeePct,
        sigmaPerMin: volatilityPerMin(lastHour, pace.resolutionSec) ?? 0,
        trendPerMin: trendPerMin(pace),
        horizonMin: 240,
        slRatio: this.settings.thresholds().assumeSl > 0 ? sided.slPriceRatio : undefined,
      });
      // Not open yet, so no switching cost: just the best for today's hold.
      if (compared) checkShapes = { current: this.checkShape as ShapeName, results: compared, advice: shapeAdvice(compared, undefined, 0) };
    }
    // Quick (20 min) and Hold (1-4h) calls, each with its own gain and entry model.
    const th = this.settings.thresholds();
    const em = this.journal.entryModels();
    const callsFor = (aa: Assessment) => {
      const feats = aa.outlook?.features;
      return horizonCalls(aa, {
      likely: th.recoveryLikelyScore,
      unlikely: th.recoveryUnlikelyScore,
      quickTpPct: peak?.tpGainPct,
      tpWindowMin: th.tpWindowMin,
      holdPnlPct: sided ? (sided.expectedPnlSol / depositSol) * 100 : undefined,
      holdPProfit: sided?.pProfit,
      holdMin: sided ? (sided.holdP25 + sided.holdP75) / 2 : undefined,
      holdMinPProfit: th.holdMinPProfit,
      holdMaxAvgLossPct: th.holdMaxAvgLossPct,
      quickEntry: feats ? { score: Math.round(predict(em.quick.model, feats) * 100), active: em.quick.active } : undefined,
      holdEntry: feats ? { score: Math.round(predict(em.hold.model, feats) * 100), active: em.hold.active } : undefined,
      });
    };
    let calls = callsFor(a);
    const holdMin = this.settings.thresholds().plannedHoldHours * 60;
    // Suggested range width for the Quick window and the planned hold (display and log only).
    const ranges = calm
      ? { quick: suggestRange(calm.sigma, p.binStep, 20), hold: suggestRange(calm.sigma, p.binStep, holdMin), planStay: sided ? stayProb(sided.rangeDropPct, calm.sigma, holdMin) : undefined, holdMin }
      : undefined;
    // Fast drops vs the planned range over the last hour: shown, not part of the call yet.
    const drops = pace ? entryDrops(pace.candles, plannedWidth(Math.max(1, Math.round(this.checkBins || 60)), p.binStep)) : undefined;
    const mcap = risks.map((r) => r.mcapUsd).find((m) => m !== undefined);
    // Pool sanity (show and log only): SOL side, TVL and the pool's price vs the market.
    const market = await marketP;
    const sanity = poolSanity({
      solSide: p.tokenYMint === SOL ? pool?.yAmount : p.tokenXMint === SOL ? pool?.xAmount : undefined,
      tvlUsd: pool?.tvl,
      poolPriceSol: p.tokenYMint === SOL ? pool?.currentPrice : undefined,
      marketPriceUsd: market?.usd,
      marketSource: market?.source,
      solUsd,
    });
    // Rug risk and linked holders (show and log only): filled in with the holder data below.
    let rug = rugRisk(risks[0]);
    let linked: { wallets: number; pct: number; how: string[]; impact?: { dropPct: number; exhausted: boolean } } | undefined;
    const resultOf = (gmgn: CheckResult['gmgn'], filling?: CheckResult['filling'], updatedFrom?: string): CheckResult => ({
      a, v: calls.best, calls, shapes: checkShapes, name: `${p.tokenX}-${p.tokenY}`, plan, levels, sided, sidedNote, solUsd, peak, mcap, source: opts.source, ting: opts.ting, smart: opts.smart, drops, gmgn, gmgnRetry: opts.gmgnRetry, ranges, widths, filling, updatedFrom, rug, linked, sanity,
    });
    // Progressive: show this first verdict now, then fill in holders, Solana Tracker and GMGN.
    const callText = () => `${calls.quick.call} / ${calls.hold.call}`;
    const firstCall = callText();
    const notSkip = () => !(calls.quick.call === 'Skip' && calls.hold.call === 'Skip');
    const gen = opts.silent ? this.checkGen : ++this.checkGen;
    if (!opts.silent) {
      // A newer check drops the older one's queued GMGN calls; its other lookups finish into the caches.
      if (this.checkTagShown && this.checkTagShown !== checkTag) this.tokenRisk.cancelGmgn(this.checkTagShown);
      this.checkTagShown = checkTag;
      this.checkResult.set(resultOf({ state: this.gmgnService.enabled ? 'skipped' : 'off' }, { holders: !!mints[0], st: this.st.enabled && !!mints[0] && notSkip(), gmgn: this.gmgnService.enabled && !!mints[0] && notSkip() }));
      this.showLog(p.address, this.tokenMint(p));
      this.checkBusy.set(false);
      this.checkFilling.set(true);
    }
    const current = () => !opts.silent && gen === this.checkGen;
    // Holder cluster (RPC, cached 30 min per token): snipers, clusters, watched wallets.
    const cluster = await clusterP.catch(() => null);
    if (risks[0]) {
      risks[0] = { ...risks[0], holderCluster: cluster, groupExits: this.holders.exits(mints[0], now), watchedFlows: this.holders.flows(mints[0], now), freshKols: this.holders.freshKols(mints[0], now) };
      // Linked top holders (same buy, same distributor) and what their selling would do through this pool's bins.
      const lh = this.holders.linked(mints[0]);
      const soldPct = Math.max(lh?.pct ?? 0, cluster?.pct ?? 0);
      const lastUsd = pace?.candles.at(-1)?.close;
      let impact: { dropPct: number; exhausted: boolean } | undefined;
      if (soldPct > 0 && lastUsd && mcap && p.tokenYMint === SOL) {
        const liq = await liqP.catch(() => undefined);
        if (liq) {
          const below = Array.from({ length: 300 }, (_, k) => {
            const b = liq.bins.get(liq.activeId - 1 - k);
            return b ? Number(b.y) / 1e9 : 0;
          });
          impact = sellImpact(below, p.binStep, lastUsd / solUsd, ((soldPct / 100) * mcap) / lastUsd);
        }
      }
      if (lh || cluster) linked = { wallets: Math.max(lh?.wallets ?? 0, cluster?.wallets ?? 0), pct: soldPct, how: [...new Set([...(lh?.groups.map((g) => g.how) ?? []), ...(cluster ? ['look-alike cluster'] : [])])], impact };
      rug = rugRisk(risks[0], lh?.pct);
      a = assessWith(risks);
      calls = callsFor(a);
      if (current()) this.checkResult.set(resultOf({ state: this.gmgnService.enabled ? 'skipped' : 'off' }, { st: this.st.enabled && !!mints[0] && notSkip(), gmgn: this.gmgnService.enabled && !!mints[0] && notSkip() }, callText() !== firstCall ? firstCall : undefined));
    }
    // Solana Tracker holder data (credits): only when the check isn't Skip on both calls, reused for 30 min.
    if (this.st.enabled && mints[0] && risks[0] && !(calls.quick.call === 'Skip' && calls.hold.call === 'Skip')) {
      risks[0] = this.tokenRisk.withSt(risks[0], await this.tokenRisk.stFor(mints[0], 'check', !opts.silent));
      a = assessWith(risks);
      calls = callsFor(a);
    }
    // GMGN second: skipped when both calls are already Skip, otherwise fetched (queued ahead of other
    // checks) and the token judged again with it. Missing GMGN is shown, and the check is redone once
    // GMGN answers again.
    let gmgn: { state: 'ok' | 'missing' | 'skipped' | 'off'; message?: string } = { state: this.gmgnService.enabled ? 'skipped' : 'off' };
    if (this.gmgnService.enabled && mints[0] && risks[0]) {
      if (calls.quick.call === 'Skip' && calls.hold.call === 'Skip') {
        this.tokenRisk.cancelGmgn(checkTag);
      } else {
        // Your checks ahead of background ones in GMGN's queue (held positions stay first).
        const gmgnPriority = opts.silent ? GMGN_REST : GMGN_OPEN;
        const g = await this.tokenRisk.gmgnFor(mints[0], { priority: gmgnPriority, tag: checkTag });
        // With GMGN: watch the creator wallet (free, RPC) and look up KOL holders (one top-holders call).
        if (g.ok) await Promise.all([this.holders.watchDev(mints[0], g.stats.creator, now), this.holders.loadKols(mints[0], { priority: gmgnPriority, tag: checkTag })]);
        risks[0] = { ...this.tokenRisk.withGmgn(risks[0], g), groupExits: this.holders.exits(mints[0], now), freshKols: this.holders.freshKols(mints[0], now) };
        gmgn = g.ok ? { state: 'ok', message: g.errors.length ? g.errors.join(' · ') : undefined } : { state: 'missing', message: g.message };
        a = assessWith(risks);
        calls = callsFor(a);
        if (!g.ok) this.queueGmgnRetry(p, opts, now);
      }
    }
    const v = calls.best;
    const result = resultOf(gmgn, undefined, callText() !== firstCall ? firstCall : undefined);
    if (current()) {
      this.checkResult.set(result);
      this.checkFilling.set(false);
    }
    const checkPlan: CheckPlan | undefined = sided
      ? {
          depositSol,
          bins: sided.bins,
          shape: this.checkShape,
          binStep: p.binStep,
          baseFeePct: p.baseFeePct ?? pool?.baseFeePct,
          lpFeePct: pool?.lpFeePct,
          shares: planShares,
          weights: planWeights,
          solUsd,
          tpPct: peak?.tpGainPct,
          slPct: sided.slPct,
          slPriceRatio: sided.slPriceRatio,
          mcap,
          source: opts.source,
          ting: opts.ting,
          smart: opts.smart,
          heldTokenNewPool: opts.heldTokenNewPool || undefined,
          suggestedRange: ranges?.hold,
          sanity: { solSide: sanity.solSide, tvlUsd: sanity.tvlUsd, gapPct: sanity.gapPct, level: sanity.level },
        }
      : { depositSol, bins: this.checkBins, shape: this.checkShape, binStep: p.binStep, baseFeePct: p.baseFeePct ?? pool?.baseFeePct, lpFeePct: pool?.lpFeePct, solUsd, mcap, source: opts.source, ting: opts.ting, smart: opts.smart, heldTokenNewPool: opts.heldTokenNewPool || undefined, suggestedRange: ranges?.hold, sanity: { solSide: sanity.solSide, tvlUsd: sanity.tvlUsd, gapPct: sanity.gapPct, level: sanity.level } };
    const checkPos =
      checkPlan?.shares && checkPlan.weights && pool
        ? posModel(
            checkPlan.weights.map((w, k) => ({ ratio: Math.pow(1 + p.binStep / 10000, -(k + 1)), liquiditySol: depositSol * w, share: checkPlan.shares![k] ?? 0 })),
            p.binStep,
            pool.lpFeePct,
            solUsd,
          )
        : undefined;
    this.journal
      .recordPredictions([a], now, { call: v.call, calls: { quick: calls.quick.call, hold: calls.hold.call }, reasons: [...calls.quick.reasons, ...calls.hold.reasons].filter((r, i, all) => all.indexOf(r) === i), plan: checkPlan, pos: checkPos, snapshot: compactResult(result), gmgn: gmgn.state, feeRule: 'base-floor' })
      .catch(() => undefined);
    return v;
  }

  // ---- GMGN retries

  /** Checks made without GMGN (rate limited or unreachable), redone once GMGN answers. */
  private readonly gmgnRetries = new Map<string, { p: PoolSummary; opts: { source?: 'ting' | 'smartlp'; ting?: TingStats; smart?: SmartLpSummary; heldTokenNewPool?: boolean }; at: number; tries: number }>();

  private queueGmgnRetry(p: PoolSummary, opts: { source?: 'ting' | 'smartlp'; ting?: TingStats; smart?: SmartLpSummary; heldTokenNewPool?: boolean; gmgnRetry?: boolean }, at: number): void {
    const prev = this.gmgnRetries.get(p.address);
    if (prev && prev.tries >= 3) return;
    this.gmgnRetries.set(p.address, { p, opts: { source: opts.source, ting: opts.ting, smart: opts.smart, heldTokenNewPool: opts.heldTokenNewPool }, at: prev?.at ?? at, tries: prev?.tries ?? 0 });
  }

  /** Every 30s: once GMGN isn't paused, redo the waiting checks (shown if it's the open one, logged either way). */
  private gmgnRetryBusy = false;

  private async gmgnRetryTick(): Promise<void> {
    const now = Date.now();
    if (!this.gmgnRetries.size || now < this.gmgnService.client.coolingDownUntil || this.checkBusy() || this.userChecks() > 0 || this.gmgnRetryBusy) return;
    for (const [pool, r] of [...this.gmgnRetries]) {
      this.gmgnRetries.delete(pool);
      if (now - r.at > 30 * 60_000) continue;
      const shown = this.checkResult()?.a.holding.poolAddress === pool;
      try {
        this.gmgnRetryBusy = true;
        await this.runCheck(r.p, { ...r.opts, silent: !shown, gmgnRetry: true });
      } catch {
        // Next round.
      } finally {
        this.gmgnRetryBusy = false;
      }
      const again = this.gmgnRetries.get(pool);
      if (again) again.tries = r.tries + 1;
      break; // one per round, so a backlog doesn't burst GMGN
    }
  }

  // ---- Ting alerts (@tiiding_bot)

  private readonly tingSeenKey = 'lp-close-advisor-ting-seen';
  private tingBusy = false;
  /** What each processed alert turned into, for the sidebar. */
  protected readonly tingResults = signal<Map<number, TingResult>>(this.loadTingResults());

  protected tingState(): string {
    const s = this.ting.status();
    if (s.state === 'unavailable') return 'journal server not running';
    if (!s.enabled) return 'off';
    return s.state === 'connected' ? 'connected' : s.state === 'not-signed-in' ? 'not signed in' : s.state === 'error' ? 'error' : 'stopped';
  }

  async toggleTing(): Promise<void> {
    await this.ting.setEnabled(!this.ting.status().enabled);
  }

  /** The token mint of an alert target, if we know it, to flag tokens you already hold. */
  private heldMint(mint: string | undefined): boolean {
    return !!mint && this.assessments().some((a) => a.holding.tokenXMint === mint || a.holding.tokenYMint === mint);
  }

  /**
   * Polls the Ting reader and turns each new alert into a Pool check (your last-used size, bins and
   * shape), tagged "Ting". The first time, existing alerts are only marked as seen, so a backlog
   * isn't checked all at once. Repeats of the same token/pool within 15 minutes are skipped.
   */
  private async tingTick(): Promise<void> {
    if (this.tingBusy) return;
    this.tingBusy = true;
    try {
      const s = await this.ting.refresh();
      await this.newAlerts(s.alerts, this.tingSeenKey);
      // Smart LP topic alerts: the same auto-check, tagged Smart LP (their ids are kept apart).
      if (s.smartLp?.enabled !== false) await this.newAlerts(s.smartLp?.alerts ?? [], this.smartSeenKey);
      this.bgRetrying.set(this.tingRetries.size + this.gmgnRetries.size);
      // Alerts whose token had no Meteora pool yet: look again when due (one per tick).
      const now = Date.now();
      const due = [...this.tingRetries.values()].filter((r) => r.at <= now).sort((a, b) => a.at - b.at)[0];
      if (due) {
        this.tingRetries.delete(due.alert.id);
        await this.handleTingAlert(due.alert, due.tries);
      }
    } finally {
      this.tingBusy = false;
    }
  }

  private readonly smartSeenKey = 'lp-close-advisor-smartlp-seen';
  /** Sources whose missed alerts (last hour) were already checked after this page load. */
  private readonly backfilled = new Set<string>();

  /**
   * Checks a source's new alerts (after the last one seen in this browser), and once per page load
   * the ones from the last hour that came in while the app was closed or reloading.
   */
  private async newAlerts(alerts: TingAlert[], seenKey: string): Promise<void> {
    if (!alerts.length) return;
    let seen = -1;
    try {
      seen = Number(localStorage.getItem(seenKey) ?? -1);
    } catch {}
    const newest = Math.max(...alerts.map((a) => a.id));
    if (seen < 0) {
      try {
        localStorage.setItem(seenKey, String(newest));
      } catch {}
      return;
    }
    if (!this.backfilled.has(seenKey)) {
      this.backfilled.add(seenKey);
      const ids = new Set(backfillIds(alerts.filter((a) => a.id <= seen), this.tingResults(), Date.now()));
      const missed = alerts.filter((a) => ids.has(a.id)).sort((a, b) => b.id - a.id);
      this.queueAlerts(missed);
      for (const alert of missed) {
        this.unqueueAlert(alert.id);
        await this.handleTingAlert(alert);
      }
    }
    const fresh = alerts.filter((a) => a.id > seen).sort((a, b) => a.id - b.id);
    this.queueAlerts(fresh);
    for (const alert of fresh) {
      this.unqueueAlert(alert.id);
      await this.handleTingAlert(alert);
      try {
        localStorage.setItem(seenKey, String(alert.id));
      } catch {}
    }
  }

  /** Background checks: alerts waiting their turn (ids), and alerts or checks waiting to retry. */
  protected readonly bgQueued = signal<Set<number>>(new Set());
  protected readonly bgRetrying = signal(0);
  private queueAlerts(alerts: TingAlert[]): void {
    this.bgQueued.update((s) => new Set([...s, ...alerts.map((a) => a.id)]));
  }
  private unqueueAlert(id: number): void {
    this.bgQueued.update((s) => {
      const n = new Set(s);
      n.delete(id);
      return n;
    });
  }

  // ---- Pools card: one row per check, alerts folded in, pending alerts in the Now strip (pools-feed.ts)

  /** Every alert as the Pools card sees it (Ting, LP Army calls, Smart LP). */
  private readonly feedAlerts = computed(() => {
    const s = this.ting.status();
    return [...s.alerts, ...(s.smartLp?.alerts ?? [])].map((al) => {
      const tn = this.alertName(al);
      return { id: al.id, t: al.t, source: al.source === 'smartlp' ? ('smartlp' as const) : tingName(al.text).call ? ('call' as const) : ('ting' as const), name: tn.name, raw: al };
    });
  });
  private readonly feed = computed(() =>
    foldAlerts(
      this.recentChecks().map((r) => ({ id: r.latest.id, t: r.latest.t, pool: r.latest.pool, mint: r.latest.mint })),
      this.feedAlerts(),
      this.tingResults(),
      this.tingPending(),
      this.bgQueued(),
    ),
  );
  /** Alerts folded into each check row (they started it, or reused its result). */
  protected readonly foldedOf = (checkId: string) => this.feed().byCheck.get(checkId) ?? [];
  /** The Now strip: your running check first, then alerts without a check yet. */
  protected readonly nowLines = computed(() => nowOrder(this.feed().pending));
  protected readonly nowOpen = signal(false);
  protected readonly feedFilter = signal<FeedFilter>('all');
  protected readonly feedFilters: { id: FeedFilter; label: string }[] = [
    { id: 'all', label: 'All' },
    { id: 'alerts', label: 'Alerts' },
    { id: 'opens', label: 'Opens' },
    { id: 'mine', label: 'Mine' },
  ];
  /** Rows for the filter, plus (under All) the plain skips taken out of the list, for the "N skipped" row. */
  private readonly feedSplit = computed(() => {
    const f = this.feedFilter();
    const held = this.heldList();
    const heldPools = new Set(held.map((h) => h.pool));
    const heldMints = new Set(held.map((h) => h.mint).filter((m) => !!m));
    // Newest first, pinned or not: pinning shows a filled star and the row stays where it is.
    const rows = [...this.recentChecks()].sort((a, b) => b.latest.t - a.latest.t).map((r) => {
      const p = r.latest;
      const folded = this.foldedOf(p.id);
      // Warnings that keep a skip in view: rug risk and sell-offs (price-data notes don't).
      const rug = p.snapshot?.r?.rug?.level;
      const warning = this.exitsOf(p.mint).some((x) => x.level === 'close' || x.level === 'watch') || rug === 'High' || rug === 'Elevated';
      const skip = plainSkip({ calls: p.calls, verdict: p.verdict, smartLp: p.plan?.source === 'smartlp' || folded.some((a) => a.source === 'smartlp'), pinned: r.pinned, held: heldPools.has(p.pool) || (!!p.mint && heldMints.has(p.mint)), warning });
      return { r, keep: { source: p.plan?.source, folded: folded.length, open: isOpenCall(p), pinned: r.pinned, skip } };
    });
    // Repeat Skip/Skip checks of a token that never got another call: one row (the newest, with its count).
    const tokenOf = (p: { mint?: string; pool: string }) => p.mint ?? p.pool;
    const bothSkip = (p: { calls?: { quick: string; hold: string }; verdict: string }) => (p.calls ? p.calls.quick === 'Skip' && p.calls.hold === 'Skip' : p.verdict === 'Skip');
    const otherCall = new Set(this.recentChecks().filter((r) => !bothSkip(r.latest)).map((r) => tokenOf(r.latest)));
    const once = (xs: typeof rows) => oneSkipPerToken(xs, (x) => tokenOf(x.r.latest), (x) => bothSkip(x.r.latest), (k) => !otherCall.has(k));
    void once;
    // One row per token: the newest check leads, an earlier Open is kept (never hidden by a later call).
    const kept = rows.filter((x) => keepRow(x.keep, f));
    const groups = groupByToken(kept, (x) => tokenOf(x.r.latest), (x) => x.keep.open).map((g) => ({
      ...g.row.r,
      n: g.all.length,
      openP: g.open?.r.latest,
      skip: g.all.every((x) => x.keep.skip),
    }));
    if (f !== 'all') return { rows: groups, skipped: [] as typeof groups };
    return { rows: groups.filter((g) => !g.skip), skipped: groups.filter((g) => g.skip) };
  });
  protected readonly feedRows = computed(() => this.feedSplit().rows);
  protected readonly skippedRows = computed(() => this.feedSplit().skipped);

  /** Open calls you haven't looked at (last 24h, one per token), cleared when you open them. */
  protected readonly seenOpens = signal<Set<string>>(this.loadSeenOpens());
  private loadSeenOpens(): Set<string> {
    try {
      return new Set(JSON.parse(localStorage.getItem('lp-close-advisor-seen-opens') ?? '[]'));
    } catch {
      return new Set();
    }
  }
  protected markOpensSeen(ids: string[]): void {
    const next = new Set(this.seenOpens());
    for (const id of ids) next.add(id);
    this.seenOpens.set(next);
    try {
      localStorage.setItem('lp-close-advisor-seen-opens', JSON.stringify([...next].slice(-500)));
    } catch {}
  }
  protected readonly missedOpens = computed(() => {
    const since = this.clock() - 24 * 3600_000;
    const seen = this.seenOpens();
    const opens = this.recentChecks().map((r) => r.latest).filter((p) => p.t >= since && isOpenCall(p) && !seen.has(p.id)).sort((a, b) => b.t - a.t);
    const byToken = new Map<string, typeof opens>();
    for (const p of opens) byToken.set(p.mint ?? p.pool, [...(byToken.get(p.mint ?? p.pool) ?? []), p]);
    return [...byToken.values()].map((ps) => ({ p: ps[0], ids: ps.map((x) => x.id) }));
  });
  /** Alerts waiting for a check, in one line: running, waiting, and not checked (with a Check). */
  protected readonly pendingSummary = computed(() => {
    const nl = this.nowLines();
    const by = (s: string) => nl.filter((l) => l.state === s);
    const unchecked = nl.filter((l) => l.state === 'unchecked' || l.state === 'failed');
    return { running: by('running')[0]?.alert.name, waiting: by('waiting').length, retrying: by('retrying').length, unchecked: unchecked.length, firstUnchecked: unchecked[0]?.alert.id };
  });

  /** Serious warnings for a check, in words (one ⚠ on the row, the list on hover). */
  protected checkWarnings(p: any): string[] {
    const out: string[] = [];
    for (const x of this.exitsOf(p.mint)) if (x.level === 'close' || x.level === 'watch') out.push(`${this.groupLabel[x.kind]} ${this.groupWord(x.level)}`);
    const rug = p.snapshot?.r?.rug?.level;
    if (rug === 'High' || rug === 'Elevated') out.push(`Rug risk ${rug}`);
    const sn = p.plan?.sanity;
    if (sn?.solSide !== undefined && sn.solSide < 0.5) out.push(`${sn.solSide.toFixed(2)} SOL side (arb risk)`);
    if (sn?.gapPct !== undefined && Math.abs(sn.gapPct) > 15) out.push(`Pool price ${sn.gapPct > 0 ? '+' : ''}${sn.gapPct.toFixed(0)}% vs market`);
    if (p.gmgn === 'missing') out.push('Made without GMGN data');
    return out;
  }
  /** The row's call: one word when Quick and Hold agree, "Open · Wait" when they differ. */
  protected callText(p: any): { text: string; tone: 'hold' | 'watch' | 'muted' } {
    const q = p.calls ? this.shortCall(p.calls.quick) : this.shortCall(p.verdict);
    const h = p.calls ? this.shortCall(p.calls.hold) : q;
    const tone = isOpenCall(p) ? 'hold' : q === 'Skip' && h === 'Skip' ? 'muted' : 'watch';
    return { text: q === h ? q : `${q} · ${h}`, tone };
  }
  protected markWord(m: string): string {
    return m === '✓' ? 'right' : m === '✗' ? 'wrong' : 'pending';
  }

  /** Re-checks asked for while a check runs wait their turn instead of being refused. */
  private readonly recheckQueue: { latest: any }[] = [];
  protected queuedRecheck = signal(0);
  private readonly recheckDrain = effect(() => {
    if (this.checkBusy() || !this.queuedRecheck()) return;
    const next = this.recheckQueue.shift();
    this.queuedRecheck.set(this.recheckQueue.length);
    if (next) untracked(() => void this.recheck(next));
  });
  /** The "N skipped" row under All, opened to list them. */
  protected readonly skipsOpen = signal(false);
  protected readonly sourceIcon: Record<string, string> = { ting: '🔥', call: '📣', smartlp: '🧠' };
  protected readonly sourceName: Record<string, string> = { ting: 'Ting volume alert', call: 'LP Army call', smartlp: 'Smart LP alert' };
  /** Distinct alert sources folded into a row, for its icons. */
  protected foldedSources(checkId: string): string[] {
    return [...new Set(this.foldedOf(checkId).map((a) => a.source))];
  }
  /** Rows whose timeline is open. */
  protected readonly timelineOpen = signal<Set<string>>(new Set());
  protected toggleTimeline(id: string): void {
    this.timelineOpen.update((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }
  /** Every alert and check about a row's pool or token, newest first. */
  protected timelineOf(p: { pool: string; mint?: string }): TimelineItem[] {
    const checks = this.journal.checkRows().map((c) => ({ id: c.id, t: c.t, pool: c.pool, mint: c.mint }));
    const tokens = new Map(this.feedAlerts().map((a) => [a.id, a.raw.addresses.map((x) => x.address)] as const));
    return timeline(p.pool, p.mint, checks, this.feedAlerts(), this.tingResults(), tokens);
  }
  protected timelineText(items: TimelineItem[]): string {
    const byId = new Map(this.journal.checkRows().map((c) => [c.id, c] as const));
    return timelineSummary(items, (id) => {
      const c = byId.get(id);
      return c ? this.shortCall(c.calls?.hold ?? c.verdict) : undefined;
    });
  }
  protected sharedCount(fa: { shared: boolean }[]): number {
    return fa.filter((a) => a.shared).length;
  }
  protected checkById(id: string) {
    return this.journal.checkRows().find((c) => c.id === id);
  }
  /** An alert without a check (failed, or came in while the app was closed): check it now, as your own check. */
  protected checkAlertNow(alertId: number): void {
    const al = this.feedAlerts().find((a) => a.id === alertId)?.raw;
    const address = this.tingResults().get(alertId)?.pool ?? al?.addresses[0]?.address;
    if (!address) return;
    this.setTab('check');
    this.checkInput = address;
    void this.poolCheck();
  }

  /** Your holdings, for matching alerts to them. */
  private heldList() {
    return this.assessments().map((a) => ({ pool: a.holding.poolAddress, mint: this.tokenMint(a.holding), a }));
  }

  /** An alert about the pool you hold: on the position card, no check, not scored. */
  private skipHeld(alert: TingAlert, a: Assessment): TingResult {
    this.attachHeldAlert(alert, a);
    return { heldSkip: true, held: true, pool: a.holding.poolAddress, symbol: `${a.holding.tokenX}-${a.holding.tokenY}`, note: 'You hold this pool: no Pool check; see the position card.' };
  }

  /** Smart LP wallet counts last seen per pool or token (a change re-checks within the cooldown). */
  private readonly smartCount = new Map<string, number>();
  /** Smart LP info for pools you hold, from alerts that didn't start a check (shown on the card). */
  protected readonly heldSmart = signal<Map<string, { summary: SmartLpSummary; t: number }>>(new Map());

  /** An alert about a held pool or token: on the card's latest-alert line (and its Smart LP info). */
  private attachHeldAlert(alert: TingAlert, a: Assessment): void {
    const pair = `${a.holding.tokenX}-${a.holding.tokenY}`;
    const smart = alert.source === 'smartlp' ? smartSummary(alert.smart) : undefined;
    if (smart) this.heldSmart.update((m) => new Map(m).set(a.holding.poolAddress, { summary: smart, t: alert.t }));
    const from = alert.source === 'smartlp' ? 'Smart LP alert' : tingName(alert.text).call ? 'LP Army call' : 'Ting alert';
    const body = smart ? smartLine(smart) : alert.fields ? tingLine(alert.fields) : (alert.text.split('\n')[0] ?? '');
    this.pushAlert(this.rowId(a), alert.t, 'returning', `${from} on ${pair} (you hold it)`, body, 'ting');
  }

  /** One Pool check per pool or token at a time; later alerts share its result (ting-queue.ts). */
  private readonly tingDedupe = new TingDedupe();
  /** Alerts whose check is running now (only these show "checking…"). */
  protected readonly tingPending = signal<Set<number>>(new Set());

  /** Alerts waiting to look for their token's Meteora pool again (it often appears minutes later). */
  private readonly tingRetries = new Map<number, { alert: TingAlert; tries: number; at: number }>();

  private async handleTingAlert(alert: TingAlert, tries = 0): Promise<void> {
    const set = (r: TingResult) => {
      if (r.noPool) {
        // No pool yet: say when it looks again, or that it stopped looking.
        const retryAt = nextPoolLookup(alert.t, tries);
        if (retryAt) this.tingRetries.set(alert.id, { alert, tries: tries + 1, at: retryAt });
        r = { ...r, noPool: { tries: tries + 1, retryAt }, note: retryAt ? `No Meteora DLMM pool for this token yet; looking again at ${new Date(retryAt).toLocaleTimeString()}.` : 'No Meteora DLMM pool for this token (looked for 20 minutes).' };
      }
      this.setTingResult(alert.id, r);
    };
    const keys = alert.addresses.map((a) => a.address);
    if (!keys.length) return set({ note: 'No token or pool address in this alert.' });
    const th = this.settings.thresholds();
    // A pool or token you hold: no "should I open" check (the position is monitored already). The
    // alert goes on the position card instead, and isn't scored as a check.
    // Another pool of a token you hold: its first alert is checked (checkForTing skips it if that turns
    // out to be the pool you hold, e.g. a token-only alert whose busiest pool is yours).
    if (th.skipHeldAlerts) {
      const hit = heldMatch(alert.addresses, this.heldList());
      if (hit?.samePool) return set(this.skipHeld(alert, hit.holding.a));
    }
    // A pool checked within the last few minutes shares that check, unless a Smart LP alert's wallet
    // count changed (something new to look at).
    this.tingDedupe.reuseMs = Math.max(0, th.alertRecheckMin) * 60_000;
    if (alert.source === 'smartlp' && alert.smart?.walletCount !== undefined) {
      const before = keys.map((k) => this.smartCount.get(k)).find((n) => n !== undefined);
      if (before !== undefined && before !== alert.smart.walletCount) this.tingDedupe.forget(keys);
      keys.forEach((k) => this.smartCount.set(k, alert.smart!.walletCount!));
    }
    this.tingPending.update((p) => new Set(p).add(alert.id));
    try {
      const { result } = this.tingDedupe.run(keys, Date.now(), () => this.checkForTing(alert));
      // A slow check (rate limits) stops holding up the next alert after 90 s and fills in later.
      const r = await withTimeout(result, TING_CHECK_TIMEOUT_MS, () => set({ pending: true, note: 'Still checking (slow APIs); the result shows here when it lands.' }));
      if (r) set(r);
      else result.then(set, (e) => set({ note: `Couldn't check this alert: ${e?.message ?? e}` }));
    } catch (e: any) {
      set({ note: `Couldn't check this alert: ${e?.message ?? e}` });
    } finally {
      this.tingPending.update((p) => {
        const n = new Set(p);
        n.delete(alert.id);
        return n;
      });
    }
  }

  /** The Pool check for a Ting alert's pool (its token's busiest Meteora pool), shown in the Pool check panel. */
  private async checkForTing(alert: TingAlert): Promise<TingResult> {
    let target: PoolSummary | undefined;
    for (const a of alert.addresses) {
      if (a.kind !== 'token') {
        const d = await this.meteora.poolDetail(a.address);
        if (d) {
          target = d.summary;
          break;
        }
      }
      if (a.kind !== 'pool') {
        // Token: its busiest Meteora DLMM pool.
        const pools = await this.meteora.poolsForToken(a.address);
        const best = [...pools].sort((x, y) => y.volume24h - x.volume24h)[0];
        if (best) {
          target = best;
          break;
        }
      }
    }
    // Meteora's search can lag behind a new pool: GeckoTerminal's list of the token's pools as backup.
    if (!target) target = await this.dlmmPoolViaGecko(alert.addresses.filter((a) => a.kind !== 'pool').map((a) => a.address));
    if (!target) return { note: 'No Meteora DLMM pool for this token yet.', noPool: { tries: 0 } };
    let heldTokenNewPool = false;
    if (this.settings.thresholds().skipHeldAlerts) {
      const hit = heldMatch([{ address: target.address }, ...alert.addresses], this.heldList());
      if (hit?.samePool && hit.holding.pool === target.address) return this.skipHeld(alert, hit.holding.a);
      heldTokenNewPool = !!hit && !hit.samePool;
    }
    const key = target.address;
    const mint = this.tokenMint(target);
    const held = this.heldMint(mint);
    // A background check: it waits while a check you started is running, never touches the Pool
    // check panel (it shows in Recent checks and the alerts list), and queues behind your checks.
    while (this.userChecks() > 0 || this.checkBusy()) await new Promise((r) => setTimeout(r, 500));
    const v =
      alert.source === 'smartlp'
        ? await this.runCheck(target, { silent: true, source: 'smartlp', smart: smartSummary(alert.smart), heldTokenNewPool })
        : await this.runCheck(target, { silent: true, source: 'ting', ting: alert.fields ? { fields: alert.fields, fee: alert.fee, call: tingName(alert.text).call } : undefined, heldTokenNewPool });
    if (v.call === 'Go') {
      const from = alert.source === 'smartlp' ? 'Smart LP' : 'Ting';
      this.notify(`ting:${key}`, 'returning', `${from}: ${target.tokenX}-${target.tokenY} looks like an Open`, `${v.reasons[0] ?? ''}${held ? ' (you already hold this token)' : ''}`, 'ting');
    }
    return { pool: target.address, symbol: `${target.tokenX}-${target.tokenY}`, call: v.call, held };
  }

  /** The token's busiest Meteora DLMM pool from GeckoTerminal's list of its pools (dex "meteora"). */
  private async dlmmPoolViaGecko(mints: string[]): Promise<PoolSummary | undefined> {
    for (const m of mints) {
      try {
        const res = await geckoJson<any>(`https://api.geckoterminal.com/api/v2/networks/solana/tokens/${m}/pools?page=1`);
        const dlmm = (res.data ?? [])
          .filter((p: any) => p.relationships?.dex?.data?.id === 'meteora')
          .sort((a: any, b: any) => Number(b.attributes?.reserve_in_usd ?? 0) - Number(a.attributes?.reserve_in_usd ?? 0))[0];
        const d = dlmm ? await this.meteora.poolDetail(String(dlmm.attributes.address)) : undefined;
        if (d) return d.summary;
      } catch {
        // Next token, or none.
      }
    }
    return undefined;
  }

  /** A token's market price in USD: Jupiter, else GeckoTerminal. */
  private async marketPrice(mint: string): Promise<{ usd: number; source: 'Jupiter' | 'GeckoTerminal' } | undefined> {
    try {
      const j = await getJson<any>(`https://lite-api.jup.ag/price/v3?ids=${mint}`);
      const usd = Number(j?.[mint]?.usdPrice);
      if (usd > 0) return { usd, source: 'Jupiter' };
    } catch {}
    try {
      const g = await geckoJson<any>(`https://api.geckoterminal.com/api/v2/networks/solana/tokens/${mint}`);
      const usd = Number(g?.data?.attributes?.price_usd);
      if (usd > 0) return { usd, source: 'GeckoTerminal' };
    } catch {}
    return undefined;
  }

  /** Results by alert id, kept in this browser so a reload doesn't lose them (last 50). */
  private readonly tingResultsKey = 'lp-close-advisor-ting-results';
  private loadTingResults(): Map<number, TingResult> {
    try {
      return new Map(JSON.parse(localStorage.getItem(this.tingResultsKey) ?? '[]'));
    } catch {
      return new Map();
    }
  }
  private setTingResult(id: number, r: TingResult): void {
    this.tingResults.update((m) => new Map(m).set(id, r));
    try {
      localStorage.setItem(this.tingResultsKey, JSON.stringify([...this.tingResults()].filter(([, x]) => !x.pending).slice(-50)));
    } catch {}
  }

  /** Runs a Pool check for a Ting alert's target, shown in the Pool check panel. */
  async checkTingAlert(pool: string): Promise<void> {
    this.setTab('check');
    this.checkInput = pool;
    await this.poolCheck();
  }

  protected readonly tingAccuracy = computed(() => this.sourceAccuracy('ting'));
  /** Smart LP checks on their own, to compare with the volume-based Ting alerts. */
  protected readonly smartAccuracy = computed(() => this.sourceAccuracy('smartlp'));

  private sourceAccuracy(source: 'ting' | 'smartlp'): Record<string, { right: number; total: number }> {
    const out: Record<string, { right: number; total: number }> = { Go: { right: 0, total: 0 }, Caution: { right: 0, total: 0 }, Skip: { right: 0, total: 0 } };
    for (const p of this.journal.checkRows()) {
      if (p.plan?.source !== source) continue;
      const m = this.bestMark(p);
      if (m === '~' || !out[p.verdict]) continue;
      out[p.verdict].total++;
      if (m === '✓') out[p.verdict].right++;
    }
    return out;
  }

  // ---- Recent pool checks

  private readonly prefsKey = 'lp-close-advisor-checks';
  protected readonly checkPrefs = signal<CheckPrefs>(this.loadPrefs());
  /** Replays of past checks against real candles, by prediction id. */
  protected readonly replays = signal<Map<string, Replay>>(new Map());
  protected readonly markOf = (call: string, id: string, depositSol?: number, atMin?: number): Mark =>
    markVerdict(call as any, this.replays().get(id), depositSol ?? 1, atMin);
  /** Quick calls judged at 20 minutes (TP/SL exits count), Hold calls at 4h on the net result. */
  protected readonly quickMark = (p: { id: string; calls?: { quick: string }; plan?: CheckPlan }): Mark =>
    p.calls ? markVerdict(p.calls.quick as any, this.replays().get(p.id), p.plan?.depositSol ?? 1, 20) : '~';
  protected readonly holdMark = (p: { id: string; calls?: { hold: string }; plan?: CheckPlan }): Mark =>
    p.calls ? markHold(p.calls.hold as any, this.replays().get(p.id), p.plan?.depositSol ?? 1, 240, this.settings.thresholds().assumeSl > 0) : '~';

  /** Hit rate per horizon and call, over checks that have both calls and have reached that horizon. */
  protected readonly horizonAccuracy = computed(() => {
    const blank = () => ({ Go: { right: 0, total: 0 }, Caution: { right: 0, total: 0 }, Skip: { right: 0, total: 0 } }) as Record<string, { right: number; total: number }>;
    const out = { quick: blank(), hold: blank(), checks: 0 };
    for (const p of this.journal.checkRows() as any[]) {
      if (!p.calls) continue;
      out.checks++;
      for (const [k, m] of [['quick', this.quickMark(p)], ['hold', this.holdMark(p)]] as const) {
        const call = p.calls[k];
        if (m === '~' || !out[k][call]) continue;
        out[k][call].total++;
        if (m === '✓') out[k][call].right++;
      }
    }
    return out;
  });

  /** A check's verdict judged at 24h once reached, else at 4h. */
  private bestMark(p: { id: string; verdict: string; plan?: CheckPlan }): Mark {
    const m24 = this.markOf(p.verdict, p.id, p.plan?.depositSol, 1440);
    return m24 !== '~' ? m24 : this.markOf(p.verdict, p.id, p.plan?.depositSol, 240);
  }
  private readonly replayFetchedAt = new Map<string, number>();
  protected readonly replayText = (id: string) => replayLine(this.replays().get(id));

  /** One row per pool: its latest check, the verdict before that, pinned rows first, capped at 50. */
  /** Every check its own row, newest first (see recentRows). */
  protected readonly recentChecks = computed(() => recentRows(this.journal.checkRows(), this.checkPrefs()));
  protected readonly isOpenCall = isOpenCall;
  /** A watched group's state in a word, for chips. */
  protected groupWord(level: string): string {
    return level === 'adding' ? 'adding' : level === 'out' ? 'mostly out' : 'selling';
  }
  /** Alert sounds, for the Settings list and its previews. */
  protected readonly sounds = SOUNDS;
  protected readonly playSound = play;
  protected readonly checkPoolLink = checkPoolLink;
  /** A checked pool's page (HawkFi or Meteora), when its calls are worth opening (Open or Wait). */
  protected checkLink(pool: string, calls: (string | undefined)[]): ReturnType<typeof poolLink> | undefined {
    return worthOpening(calls) ? checkPoolLink(pool, this.settings.wallets()) : undefined;
  }
  /** A Recent checks row's Ting stats: its own, or for a check run by hand the token's earlier ones. */
  protected rowTing(p: Prediction): { stats: TingStats; earlier: boolean } | undefined {
    return tingFor(p, this.journal.checkRows(), this.ting.status().byAddress);
  }
  /** A call as a short badge label: Open, Wait or Skip. */
  protected shortCall(c: string): string {
    return c === 'Go' ? 'Open' : c === 'Caution' ? 'Wait' : c === 'Skip' ? 'Skip' : c;
  }
  protected readonly tingChips = tingChips;

  /** Verdict accuracy so far, per call, from replays with at least 15 minutes of data. */
  /** The pool and token whose check log is shown under the Pool check. */
  protected readonly logFor = signal<{ pool: string; mint?: string } | undefined>(undefined);
  /** Log rows opened to their details. */
  protected readonly logOpen = signal<ReadonlySet<string>>(new Set());
  protected readonly checkLogRows = computed(() => {
    const f = this.logFor();
    return f ? checkLog(this.journal.checkRows(), f.pool, f.mint) : [];
  });
  protected readonly savedResult = savedResult;
  protected readonly when = (t: number) => new Date(t).toLocaleString();
  /** "40m", "19h", "3d": one short word, so it never wraps in narrow rows (the full age is in its title). */
  protected shortAge(ms: number): string {
    const m = Math.max(0, Math.floor((this.clock() - ms) / 60_000));
    return m < 60 ? `${m}m` : m < 2880 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`;
  }
  protected readonly clockTime = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  /** The card's pool age (Meteora's pool creation time), refreshed with the clock. */
  protected poolAgeOf(a: Assessment): { min: number; isNew: boolean } | undefined {
    return poolAge(a.pool, this.clock());
  }

  private showLog(pool: string, mint: string | undefined): void {
    if (this.logFor()?.pool !== pool) this.logOpen.set(new Set());
    this.logFor.set({ pool, mint });
    void this.refreshReplays();
  }

  toggleLogRow(id: string): void {
    this.logOpen.update((s) => {
      const next = new Set(s);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  /** A check's scored outcomes, by checkpoint. */
  protected logOutcomes(id: string): Outcome[] {
    return outcomesOf(id, this.journal.outcomes());
  }

  /**
   * A log row's marks from its replay: Quick at 20 minutes, Hold at 4h, the call at 24h, each with
   * the replayed net result (% of the deposit) where reached.
   */
  protected logMarks(p: Prediction): { k: string; mark: string; netPct?: number }[] {
    const r = this.replays().get(p.id);
    const dep = p.plan?.depositSol ?? 1;
    const net = (h: number) => {
      if (!r) return undefined;
      const sol = h >= 1440 ? (r.minutes >= 1440 ? r.pnlSol : undefined) : r.at.find((x) => x.h === h)?.pnlSol;
      return sol === undefined ? undefined : (sol / dep) * 100;
    };
    const out = [
      { k: '20m', mark: p.calls ? this.quickMark(p) : this.markOf(p.verdict, p.id, dep, 20), netPct: undefined as number | undefined },
      { k: '4h', mark: p.calls ? this.holdMark(p) : this.markOf(p.verdict, p.id, dep, 240), netPct: net(240) },
      { k: '24h', mark: this.markOf(p.verdict, p.id, dep, 1440), netPct: net(1440) },
    ];
    return out.filter((m) => m.mark !== '~' || m.netPct !== undefined);
  }

  protected readonly checkAccuracy = computed(() => {
    const out: Record<string, { right: number; total: number }> = { Go: { right: 0, total: 0 }, Caution: { right: 0, total: 0 }, Skip: { right: 0, total: 0 } };
    for (const p of this.journal.checkRows()) {
      const m = this.bestMark(p);
      if (m === '~' || !out[p.verdict]) continue;
      out[p.verdict].total++;
      if (m === '✓') out[p.verdict].right++;
    }
    return out;
  });

  private loadPrefs(): CheckPrefs {
    try {
      const v = JSON.parse(localStorage.getItem(this.prefsKey) ?? '{}');
      return { pinned: v.pinned ?? [], hidden: v.hidden ?? {}, hiddenIds: v.hiddenIds ?? [] };
    } catch {
      return { pinned: [], hidden: {}, hiddenIds: [] };
    }
  }

  private savePrefs(p: CheckPrefs): void {
    this.checkPrefs.set(p);
    try {
      localStorage.setItem(this.prefsKey, JSON.stringify(p));
    } catch {
      // Storage unavailable: the change lasts for this session.
    }
  }

  togglePin(pool: string): void {
    const p = this.checkPrefs();
    this.savePrefs({ ...p, pinned: p.pinned.includes(pool) ? p.pinned.filter((x) => x !== pool) : [...p.pinned, pool] });
  }

  /** Hides a pool's checks up to now; a new check of it brings the row back. */
  /** Hides a token's row: every pool it was checked in. */
  removeChecks(pools: string[]): void {
    for (const pool of pools) this.removeCheck(pool);
  }
  /** Whether the Recent checks list is scrolled to its end (hides the fade). */
  protected readonly checksAtEnd = signal(false);

  removeCheck(pool: string): void {
    const p = this.checkPrefs();
    this.savePrefs({ ...p, pinned: p.pinned.filter((x) => x !== pool), hidden: { ...p.hidden, [pool]: Date.now() } });
  }

  /** The row just removed, offered back for a few seconds. */
  protected readonly removedRow = signal<{ id: string; symbol: string } | null>(null);
  private removedTimer?: ReturnType<typeof setTimeout>;

  /** Removes one check's row (the pool's other checks stay), with Undo for 8 seconds. */
  protected removeRow(p: { id: string; symbol: string }): void {
    const prefs = this.checkPrefs();
    this.savePrefs({ ...prefs, hiddenIds: [...(prefs.hiddenIds ?? []), p.id].slice(-500) });
    this.removedRow.set({ id: p.id, symbol: p.symbol });
    clearTimeout(this.removedTimer);
    this.removedTimer = setTimeout(() => this.removedRow.set(null), 8000);
  }

  protected undoRemoveRow(): void {
    const r = this.removedRow();
    if (!r) return;
    const prefs = this.checkPrefs();
    this.savePrefs({ ...prefs, hiddenIds: (prefs.hiddenIds ?? []).filter((x) => x !== r.id) });
    this.removedRow.set(null);
  }

  /**
   * Opens a check from the Pools card: the Pool check tab with that check's saved result open in
   * the log, scrolled into view and briefly highlighted (the card can be far from it on a narrow
   * window).
   */
  protected openCheck(p: { id: string; pool: string; mint?: string; plan?: unknown }): void {
    // Opening a check counts as seeing its token's Open calls.
    const tok = p.mint ?? p.pool;
    this.markOpensSeen(this.recentChecks().map((r) => r.latest).filter((x) => (x.mint ?? x.pool) === tok && isOpenCall(x)).map((x) => x.id));
    this.loadCheck({ latest: p });
    this.logOpen.update((s) => new Set(s).add(p.id));
    this.reveal(`log-${p.id}`);
  }

  /** Re-check from the Pools card: your own check, so the Pool check panel opens and comes into view. */
  protected recheckRow(r: { latest: any }): void {
    if (this.checkBusy()) {
      this.recheckQueue.push(r);
      this.queuedRecheck.set(this.recheckQueue.length);
      return;
    }
    void this.recheck(r);
    this.reveal('check-panel');
  }

  /** The element briefly highlighted after an action, so it's obvious where the result is. */
  protected readonly revealed = signal('');
  private reveal(id: string): void {
    this.revealed.set(id);
    setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
    setTimeout(() => this.revealed() === id && this.revealed.set(''), 2500);
  }

  /** Hover text for a Recent checks row: the calls, the plan, and how it turned out. */
  protected recentTip(r: { latest: any; previous?: any; count: number }): string {
    const p = r.latest;
    const pl: CheckPlan | undefined = p.plan;
    const lines = [
      `${p.symbol}: ${p.calls ? `Quick ${this.callName(p.calls.quick)}, Hold ${this.callName(p.calls.hold)}` : this.labelOf(p.verdict)}`,
      `${this.age(p.t)} ago${r.count > 1 ? ` · ${r.count} checks` : ''}${r.previous && r.previous.verdict !== p.verdict ? ` · was ${this.labelOf(r.previous.verdict)}` : ''}`,
    ];
    if (pl) {
      const rp = this.replays().get(p.id);
      const mc = pl.mcap ? ` · MC then ${usdShort(pl.mcap)}${rp ? ` → ${usdShort(pl.mcap * (1 + rp.pricePct / 100))}` : ''}` : '';
      lines.push(`${this.poolLabel(pl.binStep, pl.baseFeePct)} · ${pl.depositSol} SOL · ${pl.bins} bins · ${pl.shape}${pl.tpPct !== undefined ? ` · TP +${pl.tpPct.toFixed(1)}%` : ''}${mc}`);
    }
    const mark = this.markOf(p.verdict, p.id, p.plan?.depositSol, 240);
    lines.push(mark === '~' && !this.replays().get(p.id) ? 'Too early to tell.' : this.replayText(p.id));
    return lines.join('\n');
  }

  /** Puts a past check's inputs back into the form. */
  loadCheck(row: { latest: any }): void {
    this.setTab('check');
    // Shows the token's check log without running a new check; the live result stays only if it's
    // for the same pool.
    if (this.checkResult()?.a.holding.poolAddress !== row.latest.pool) this.checkResult.set(undefined);
    this.showLog(row.latest.pool, row.latest.mint);
    this.checkInput = row.latest.pool;
    const plan: CheckPlan | undefined = row.latest.plan;
    if (plan) {
      this.checkDepositSol = plan.depositSol;
      this.checkBins = plan.bins;
      this.checkShape = plan.shape;
    }
  }

  async recheck(row: { latest: any }): Promise<void> {
    this.loadCheck(row);
    await this.poolCheck();
  }

  async recheckPinned(): Promise<void> {
    for (const row of this.recentChecks().filter((r) => r.pinned)) await this.recheck(row);
  }

  /**
   * Replays the listed checks against Meteora candles since each check (up to 24h): 5m candles for
   * the first 6h, 30m after that. At most 12 checks per call, each re-fetched at most every 10
   * minutes, and checks older than 24h are only fetched once.
   */
  private lastReplayRun = 0;
  /**
   * Scores past checks from their candles (Meteora 5m/30m, up to 12 checks a run). Runs on load,
   * every 10 minutes and when Track record opens (`force`); other callers only if 10 minutes passed.
   */
  private async refreshReplays(force = false): Promise<void> {
    const t = Date.now();
    if (!force && t - this.lastReplayRun < 10 * 60_000) return;
    this.lastReplayRun = t;
    const next = new Map(this.replays());
    // The latest check per pool, then the rest of the open check log.
    const seen = new Set<string>();
    const rows = [...this.recentChecks().map((r) => r.latest), ...this.checkLogRows()].filter((p) => !seen.has(p.id) && !!seen.add(p.id));
    const now = Date.now();
    let fetches = 0;
    for (const p of rows) {
      const done = next.get(p.id);
      if (done && done.minutes >= 1440) continue;
      if (done && now - (this.replayFetchedAt.get(p.id) ?? 0) < 10 * 60_000) continue;
      if (now - p.t < 10 * 60_000 || fetches >= 12) continue;
      fetches++;
      const t0 = Math.floor(p.t / 1000);
      const end = Math.min(Math.floor(now / 1000), t0 + 24 * 3600 + 1800);
      const sixH = t0 + 6 * 3600;
      try {
        const get = async (tf: string, from: number, to: number) =>
          ((await meteoraOhlcv(p.pool, tf, from, to)).data ?? []).map((c: any) => ({
            t: Number(c.timestamp), close: Number(c.close), high: Number(c.high), low: Number(c.low), volume: Number(c.volume) || 0,
          }));
        const early = await get('5m', t0 - 300, Math.min(end, sixH));
        const late = end > sixH ? (await get('30m', sixH, end)).filter((c: { t: number }) => c.t >= sixH) : [];
        const candles = [...early, ...late];
        this.replayFetchedAt.set(p.id, now);
        const plan: CheckPlan = p.plan ?? { depositSol: 1, bins: 60, shape: 'Spot', binStep: 100 };
        const r = replayCheck(plan, t0, candles);
        if (r) next.set(p.id, r);
      } catch {
        // Try again on the next refresh.
      }
    }
    this.replays.set(next);
  }

  async resetLearning(): Promise<void> {
    if (!this.confirmReset()) {
      this.confirmReset.set(true);
      return;
    }
    this.confirmReset.set(false);
    await this.journal.resetLearning(Date.now());
  }

  exportJournal(): void {
    const url = URL.createObjectURL(new Blob([this.journal.exportJson()], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `lp-advisor-journal-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  toggle(id: string): void {
    // Opening a card with a Close alarm acknowledges it.
    this.acknowledge(id);
    this.expanded.update((s) => {
      const n = new Set(s);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
  }

  rowId(a: Assessment): string {
    return holdingId(a.holding);
  }

  async analyze(): Promise<void> {
    const wallets = this.settings.wallets();
    if (!wallets.length || this.loading()) return;
    this.loading.set(true);
    this.walletErrors.set([]);
    const now = Date.now();
    try {
      // A pasted position address (e.g. a HawkFi position) is looked up by its owner instead.
      // If the RPC is unreachable, fall back to asking Meteora about the address as entered.
      const resolved = await Promise.all(
        wallets.map(async (w): Promise<ResolvedAddress> => {
          const r = await this.solana
            .resolve(w.address)
            .catch((): ResolvedAddress => ({ owner: w.address, kind: 'wallet', hawkfi: false }));
          // A position address whose account is gone (closed by a rebalance): use the owner seen before.
          if (r.kind === 'wallet' && w.owner) return { owner: w.owner, kind: 'position', hawkfi: w.hawkfi };
          return r;
        }),
      );
      wallets.forEach((w, i) => {
        if (resolved[i].kind === 'position' && w.owner !== resolved[i].owner) this.settings.updateWallet(w.address, { owner: resolved[i].owner });
      });
      this.resolved.set(new Map(wallets.map((w, i) => [w.address, resolved[i]] as const)));
      const ownerFirstSeen = new Map<string, number>();
      resolved.forEach((r, i) => ownerFirstSeen.has(r.owner) || ownerFirstSeen.set(r.owner, i));
      this.duplicates.set(new Set(wallets.filter((_, i) => ownerFirstSeen.get(resolved[i].owner) !== i).map((w) => w.address)));
      wallets.forEach((w, i) => {
        if (resolved[i].hawkfi && !w.hawkfi) this.settings.updateWallet(w.address, { hawkfi: true });
      });
      const perWallet = await Promise.allSettled(
        wallets.map((w, i) =>
          // Two entries with the same owner would list the same positions twice.
          ownerFirstSeen.get(resolved[i].owner) === i
            ? this.meteora.openHoldings(w, resolved[i].owner)
            : Promise.resolve([]),
        ),
      );
      this.walletCounts.set(
        new Map(
          perWallet.flatMap((r, i) =>
            r.status === 'fulfilled' && ownerFirstSeen.get(resolved[i].owner) === i
              ? [[wallets[i].address, r.value.reduce((n, h) => n + h.positions.length, 0)] as const]
              : [],
          ),
        ),
      );
      const fetched = perWallet.flatMap((r, i) => {
        if (r.status === 'fulfilled') {
          const hawkfi = resolved[i].hawkfi || wallets[i].hawkfi;
          return hawkfi ? r.value.map((h) => ({ ...h, pnlReliable: false })) : r.value;
        }
        this.walletErrors.update((e) => [...e, { wallet: wallets[i], message: r.reason?.message ?? String(r.reason) }]);
        return [];
      });

      // One card per position: a pool with two of your positions is split (cards.ts).
      const ownerOf = (h: PoolHolding): string => resolved[wallets.findIndex((w) => w.address === h.wallet.address)]?.owner ?? h.wallet.address;
      const cards = (await Promise.all(fetched.map((h) => this.splitCards(h, ownerOf(h))))).flat();
      this.saveCardKeys(cards, now);

      // Which side of the range fully out-of-range holdings are on (read-only RPC lookups).
      const aged = await Promise.all(
        cards.map(async (h) => {
          const opened = (await Promise.all(h.positions.map((p) => this.meteora.positionOpened(p)))).map((o) => o.openedAt).filter((x): x is number => !!x);
          const hawk = h.wallet.hawkfi || !h.pnlReliable;
          const changes = hawk ? (await Promise.all(h.positions.map((p) => this.meteora.lastLiquidityChange(p)))).filter((x): x is number => !!x) : [];
          const withAge = {
            ...h,
            openedAt: opened.length ? Math.min(...opened) : undefined,
            runStart: this.runStarts.get(holdingId(h)),
            lastRebalance: changes.length ? Math.max(...changes) : undefined,
          };
          const allOut = h.positions.length > 0 && h.positionsOutOfRange.length === h.positions.length;
          if (!allOut) return withAge;
          const side = await this.solana.rangeSide(h.positions[0], h.poolAddress).catch(() => undefined);
          return { ...withAge, rangeSide: side };
        }),
      );
      const holdings = numberCards(aged);
      // HawkFi runs: walk back through rebalances in the background (cached), then re-assess.
      this.updateRuns(holdings, resolved, wallets).catch(() => undefined);

      this.settings.trackOutOfRange(
        holdings.flatMap((h) => h.positionsOutOfRange),
        holdings.flatMap((h) => h.positions),
        now,
      );

      const poolAddrs = [...new Set(holdings.map((h) => h.poolAddress))];
      const pools = new Map(
        await Promise.all(
          poolAddrs.map(async (a) => [a, await this.meteora.pool(a).catch(() => undefined)] as const),
        ),
      );
      const paces = new Map<string, VolumePace | undefined>();
      await Promise.all(
        poolAddrs.map(async (a) => {
          paces.set(a, await this.candles.pace(a, now, PRIORITY_HELD));
        }),
      );
      // A refresh that failed (usually a rate limit) keeps the last good pool stats and candles for
      // up to 30 minutes, marked with their time, instead of blanking the card.
      for (const a of poolAddrs) {
        const pc = paces.get(a);
        const lp = this.lastPaces.get(a);
        if (pc) this.lastPaces.set(a, { pace: pc, at: now });
        else if (lp && now - lp.at < 30 * 60_000) paces.set(a, { ...lp.pace, staleSec: lp.pace.staleSec + Math.round((now - lp.at) / 1000), fromCacheAt: lp.pace.fromCacheAt ?? lp.at });
        const pl = pools.get(a);
        const lpl = this.lastPools.get(a);
        if (pl) this.lastPools.set(a, { pool: pl, at: now });
        else if (lpl && now - lpl.at < 30 * 60_000) pools.set(a, lpl.pool);
      }
      const mints = [...new Set(holdings.flatMap((h) => [h.tokenXMint, h.tokenYMint]))].filter((m) =>
        this.tokenRisk.shouldCheck(m),
      );
      const [risks, longs] = await Promise.all([
        Promise.all(
          mints.map(async (m) => {
            // Solana Tracker: on first sight of a held token, then hourly (events refresh it sooner).
            const st = this.stSeen.has(m) ? 'held' : 'new';
            this.stSeen.add(m);
            const r = await this.tokenRisk.get(m, { priority: GMGN_HELD, st });
            // Held tokens: watch the creator wallet once GMGN has named it.
            void this.holders.watchDev(m, r.gmgn?.creator);
            return [m, r] as const;
          }),
        ).then((e) => new Map(e)),
        Promise.all(
          mints.map(async (m) => [m, await this.candles.longHistory(m, holdings.find((h) => h.tokenXMint === m || h.tokenYMint === m)?.poolAddress, PRIORITY_HELD)] as const),
        ).then((e) => new Map(e)),
      ]);

      // Established tokens (big or old) are judged on longer windows: swap in their 12h 5m pace.
      // A brand-new pool of an older token borrows price history from the token's main pool.
      await Promise.all(
        poolAddrs.map(async (addr) => {
          const h = holdings.find((x) => x.poolAddress === addr)!;
          const established = this.tierFor([h.tokenXMint, h.tokenYMint].map((m) => risks.get(m)), now) === 'established';
          if (established) {
            const est = await this.candles.establishedPace(addr, now, PRIORITY_HELD).catch(() => undefined);
            if (est) paces.set(addr, est);
          }
          const mint = this.tokenMint(h);
          if (historyMinutes(paces.get(addr)) < MIN_HISTORY_MIN && mint) {
            const borrowed = await this.candles.tokenMainPace(mint, pools.get(addr)?.tvl, now, established, PRIORITY_HELD).catch(() => undefined);
            if (borrowed && historyMinutes(borrowed) >= MIN_HISTORY_MIN) paces.set(addr, borrowed);
          }
        }),
      );

      this.raw = { holdings, pools, risks, paces, longs };
      this.reassess(now);
      this.lastRun.set(new Date(now));
      const tpPass = this.updatePositionTps(holdings, paces, pools).catch(() => undefined);
      this.liveTick().catch(() => undefined);
      // Journal the outlooks and score earlier ones in the background; never blocks the check.
      const snapshot = this.assessments();
      tpPass
        .then(() => this.journal.recordPredictions(snapshot, now, undefined, this.posModels))
        .then(() => this.journal.scoreDue(snapshot, now, this.settings.thresholds().recoverPct))
        .catch(() => undefined);
    } finally {
      this.loading.set(false);
    }
  }

  private raw?: {
    holdings: Assessment['holding'][];
    pools: Map<string, Assessment['pool']>;
    risks: Map<string, Assessment['risks'][number]>;
    paces: Map<string, VolumePace | undefined>;
    longs: Map<string, LongHistory | undefined>;
  };

  /** Re-applies criteria to the last fetched data, e.g. after a threshold change. */
  private reassess(now = Date.now()): void {
    if (!this.raw) return;
    const { holdings, pools, risks, paces, longs } = this.raw;
    const since = this.settings.outOfRangeSince();
    const t = this.settings.thresholds();
    this.assessments.set(
      holdings.map((h) => {
        const firstSeen = h.positionsOutOfRange.map((p) => since[p]).filter((x) => x !== undefined);
        const oldest = firstSeen.length ? Math.min(...firstSeen) : undefined;
        // Holder clusters only from the cache (Pool checks fill it): too many RPC calls for every refresh.
        const tokenRisks = [h.tokenXMint, h.tokenYMint]
          .map((m) => risks.get(m))
          .filter((r) => !!r)
          .map((r) => ({ ...r, holderCluster: this.holders.peek(r.mint) ?? r.holderCluster, groupExits: this.holders.exits(r.mint, now), watchedFlows: this.holders.flows(r.mint, now), freshKols: this.holders.freshKols(r.mint, now) }));
        const long = [h.tokenXMint, h.tokenYMint].map((m) => longs.get(m)).find((x) => x);
        const pace = withNormal(paces.get(h.poolAddress), this.rhythm.rhythm(), now);
        // Sliding horizon (Settings): the card's volume reasons use the live check's band read when there is one.
        const hz = t.horizonAlerts ? this.hzByRow().get(holdingId(h)) : undefined;
        return assess(h, pools.get(h.poolAddress), tokenRisks, t, oldest, now, pace, this.journal.activeModel(), long, this.journal.activeModel15(), undefined, this.rhythm.rhythm()?.nowVsNormal, hz);
      }),
    );
    this.notifyNewCloses();
  }

  /** Bumped when the sell-off watch has new samples, so the sidebar re-reads them. */
  protected readonly exitVersion = signal(0);
  private readonly exitLevels = new Map<string, string>();
  protected readonly groupLabel = GROUP_LABEL;

  // ---- Watched wallets (KOLs, market makers...): stored in this browser, shown by name only.
  protected readonly watchAddOpen = signal(false);
  protected watchAddress = '';
  protected watchName = '';
  protected readonly watchMessage = signal('');

  addWatched(): void {
    const address = this.watchAddress.trim();
    const name = this.watchName.trim();
    if (!isSolanaAddress(address)) return this.watchMessage.set("That isn't a Solana wallet address.");
    if (!name) return this.watchMessage.set('Give it a name or tag, e.g. KOL or MM.');
    if (this.settings.watched().some((w) => w.address === address)) return this.watchMessage.set('Already watched.');
    this.settings.watched.update((ws) => [...ws, { address, name }]);
    this.watchAddress = '';
    this.watchName = '';
    this.watchMessage.set(`Watching ${name}.`);
    this.watchAddOpen.set(false);
  }

  removeWatched(address: string): void {
    this.settings.watched.update((ws) => ws.filter((w) => w.address !== address));
  }

  protected readonly exitsOf = (mint: string | undefined) => {
    this.exitVersion();
    return this.holders.exits(mint).filter((x) => x.level === 'close' || x.level === 'watch' || x.level === 'adding' || x.level === 'out');
  };

  /** Polls watched cluster / sniper groups; alerts on held positions when a group starts selling. */
  private async exitTick(): Promise<void> {
    const held = new Map<string, number | undefined>();
    for (const h of this.raw?.holdings ?? []) {
      const mint = this.tokenMint(h);
      if (mint) held.set(mint, this.raw?.risks.get(mint)?.tokenCreatedAt);
    }
    const polled = await this.holders.tick(held);
    if (!polled.length) return;
    this.exitVersion.update((v) => v + 1);
    for (const a of this.assessments()) {
      const mint = this.tokenMint(a.holding);
      if (!mint || !polled.includes(mint)) continue;
      for (const x of this.holders.exits(mint)) {
        const key = `${this.rowId(a)}|${x.kind}`;
        if (x.level === this.exitLevels.get(key)) continue;
        this.exitLevels.set(key, x.level);
        const pair = `${a.holding.tokenX}-${a.holding.tokenY}`;
        if (x.level === 'close') this.notify(key, 'close', `${GROUP_LABEL[x.kind]} selling: ${pair}`, x.text, 'sell-off');
        else if (x.level === 'watch') this.notify(key, 'close-soon', x.kind === 'dev' ? `Dev's first sell: ${pair}` : `${GROUP_LABEL[x.kind]} starting to sell: ${pair}`, x.text, 'sell-off');
        if (x.level === 'close' || x.level === 'watch') this.stEvent(a);
      }
    }
    this.reassess();
  }

  /** Browser notification when a position newly turns Close. */
  private notifyNewCloses(): void {
    const next = new Map(this.assessments().map((a) => [this.rowId(a), a.verdict] as const));
    for (const a of this.assessments()) {
      const before = this.previousVerdicts.get(this.rowId(a));
      if (a.verdict === 'Close' && before && before !== 'Close') {
        this.notify(this.rowId(a), 'close', `Close ${a.holding.tokenX}-${a.holding.tokenY}`, a.reasons.find((r) => r.level === 'Close')?.text ?? '');
      }
      if (before && before !== a.verdict && (a.verdict === 'Close' || a.verdict === 'Watch')) this.stEvent(a);
    }
    this.previousVerdicts = next;
  }

  // ---- Wallet removal: confirm in place, then Undo

  protected readonly confirmRemove = signal<string | null>(null);
  protected readonly undo = signal<{ wallet: TrackedWallet; index: number } | null>(null);
  private confirmTimer?: ReturnType<typeof setTimeout>;
  private undoTimer?: ReturnType<typeof setTimeout>;

  /** First click asks "Remove? Yes / No" in the row (cancels itself after 5s). */
  askRemove(address: string): void {
    this.confirmRemove.set(address);
    clearTimeout(this.confirmTimer);
    this.confirmTimer = setTimeout(() => this.confirmRemove.set(null), 5000);
  }

  /** Removes the wallet and offers Undo for 10 seconds. */
  doRemove(address: string): void {
    const index = this.settings.wallets().findIndex((w) => w.address === address);
    const wallet = this.settings.wallets()[index];
    this.confirmRemove.set(null);
    if (!wallet) return;
    this.settings.removeWallet(address);
    this.undo.set({ wallet, index });
    clearTimeout(this.undoTimer);
    this.undoTimer = setTimeout(() => this.undo.set(null), 10_000);
  }

  undoRemove(): void {
    const u = this.undo();
    if (!u) return;
    this.settings.restoreWallet(u.wallet, u.index);
    this.undo.set(null);
    this.analyze();
  }

  // ---- Position age

  /** Ticks every 30 seconds so ages on the cards stay current between refreshes. */
  protected readonly clock = signal(Date.now());
  /** Header market clock: session, and market volume vs normal for the hour. */
  protected readonly marketClock = computed(() => {
    const now = new Date(this.clock());
    const r = this.rhythm.rhythm();
    const level = r?.hours[now.getUTCHours()];
    return {
      session: sessionName(now.getUTCHours(), now.getUTCDay()),
      usual: level === undefined ? undefined : level >= 1.2 ? 'usually busy' : level <= 0.8 ? 'usually quiet' : 'usually average',
      level,
      nowVsNormal: r?.nowVsNormal,
      busyAhead: r ? busyHourAhead(r, this.clock()) : undefined,
    };
  });
  /**
   * Run starts and the holdings seen on the last refresh (a run continues while it's still held),
   * kept in this browser so a reload within 15 minutes doesn't lose them.
   */
  private readonly runsKey = 'lp-close-advisor-runs';
  private readonly runStarts = new Map<string, number>(this.loadRuns().starts);
  private heldLast = new Set<string>(this.loadRuns().held);
  private loadRuns(): { starts: [string, number][]; held: string[] } {
    try {
      // Peaks before 2 Nov 2026 could hold a mid-rebalance double count, or two of your positions in
      // one pool merged into one run (reopens up to 15 minutes apart): start them over once.
      if (!localStorage.getItem('lp-close-advisor-peaks-v3')) {
        localStorage.setItem('lp-close-advisor-peaks-v3', '1');
        localStorage.removeItem('lp-close-advisor-peaks');
        localStorage.removeItem('lp-close-advisor-run-accounts');
        localStorage.removeItem('lp-close-advisor-runs');
      }
      const r = JSON.parse(localStorage.getItem(this.runsKey) ?? 'null');
      if (r && Date.now() - r.at < 15 * 60_000) return { starts: r.starts ?? [], held: r.held ?? [] };
    } catch {}
    return { starts: [], held: [] };
  }
  private saveRuns(): void {
    try {
      localStorage.setItem(this.runsKey, JSON.stringify({ at: Date.now(), starts: [...this.runStarts], held: [...this.heldLast] }));
    } catch {}
  }

  /**
   * Which card each open position is on (cards.ts cardKeys), kept in this browser so a card's peak, age
   * and logs carry on across refreshes, rebalances and reloads; positions unseen for 3 days are dropped.
   */
  private readonly cardKeyOf = new Map<string, { k: string; at: number }>(this.loadCardKeys());
  /** The card keys each pool had on the last refresh. */
  private lastCards = new Map<string, string[]>();
  private loadCardKeys(): [string, { k: string; at: number }][] {
    try {
      return JSON.parse(localStorage.getItem('lp-close-advisor-card-keys') ?? '[]');
    } catch {
      return [];
    }
  }
  private saveCardKeys(cards: PoolHolding[], now: number): void {
    this.lastCards = new Map();
    for (const h of cards) {
      const pk = `${h.wallet.address}:${h.poolAddress}`;
      this.lastCards.set(pk, [...(this.lastCards.get(pk) ?? []), h.card ?? '']);
      for (const p of h.positions) this.cardKeyOf.set(p, { k: h.card ?? '', at: now });
    }
    for (const [p, v] of this.cardKeyOf) if (now - v.at > 3 * 86_400_000) this.cardKeyOf.delete(p);
    try {
      localStorage.setItem('lp-close-advisor-card-keys', JSON.stringify([...this.cardKeyOf]));
    } catch {}
  }
  /** A pool's holding as one card per open position, each knowing which card it is. */
  private async splitCards(h: PoolHolding, owner: string): Promise<PoolHolding[]> {
    let parts = [h];
    let chains = new Map<string, string[]>();
    let order = h.positions;
    if (h.positions.length > 1) {
      // Without the pool's position list (a failed read), the pool's figures are shared out evenly.
      const ps = await this.meteora.poolPositions(h.poolAddress, owner).catch(() => []);
      parts = splitHolding(h, ps);
      chains = new Map([...runChains(ps)].map(([k, c]) => [k, c.map((p) => p.address)]));
      // Oldest run first, so the pool's existing card (its peak, age and logs) stays with the position
      // it was tracking before the second one opened.
      const created = new Map(ps.map((p) => [p.address, p.created]));
      const start = (a: string): number => Math.min(Infinity, ...(chains.get(a) ?? [a]).map((x) => created.get(x) ?? Infinity));
      order = [...h.positions].sort((a, b) => start(a) - start(b));
    }
    const known = new Map([...this.cardKeyOf].map(([p, v]) => [p, v.k]));
    const keys = cardKeys(order, known, chains, this.lastCards.get(`${h.wallet.address}:${h.poolAddress}`) ?? []);
    return parts.map((p) => ({ ...p, card: (p.positions.length === 1 ? keys.get(p.positions[0]) : undefined) || undefined }));
  }

  /** "40m", "3h", "2d" for a duration in hours. */
  // ---- Your record (from your own closed positions; display only) ---------------------------

  private readonly solUsdNow = signal(0);

  /** Each held position's best result so far (fees in), kept across reloads (giveback.ts). */
  protected readonly peaks = signal<Map<string, PeakState>>(this.loadPeaks());
  private loadPeaks(): Map<string, PeakState> {
    try {
      const m = new Map<string, PeakState>(JSON.parse(localStorage.getItem('lp-close-advisor-peaks') ?? '[]'));
      // Once: drop peaks a second position in the same pool inflated (MAMESUKE +101%, never above +5%):
      // a peak more than 50 points over the latest reading.
      if (!localStorage.getItem('lp-close-advisor-peaks-v4')) {
        localStorage.setItem('lp-close-advisor-peaks-v4', '1');
        for (const [k, s] of m) if (s.peak - (s.last ?? s.peak) > 50) m.delete(k);
      }
      return m;
    } catch {
      return new Map();
    }
  }
  /** On every refresh: new peaks, and the give-back alarm once a peak has been given back. */
  private readonly peakWatch = effect(() => {
    const as = this.assessments();
    const t = this.settings.thresholds();
    const now = Date.now();
    untracked(() => {
      const prev = this.peaks();
      // Positions not in this refresh keep their peak (the list is empty while the app starts); a position
      // not seen for 3 days is dropped.
      const next = new Map<string, PeakState>([...prev].filter(([, s]) => now - (s.seenAt ?? s.peakAt) < 3 * 86_400_000));
      for (const a of as) {
        const id = this.rowId(a);
        const pct = this.heldPct(a);
        if (pct === undefined) continue;
        const since = a.holding.runStart ?? a.holding.openedAt ?? 0;
        const old = prev.get(id);
        let s = updatePeak(old, since, pct, now);
        const pair = `${a.holding.tokenX}-${a.holding.tokenY}`;
        const log = (kind: 'peak' | 'giveback') => void postJson(`${location.origin}/api/journal/peaks`, { id: `${a.holding.poolAddress}:${a.holding.card ? a.holding.card + ':' : ''}${now}:${kind}`, t: now, kind, pool: a.holding.poolAddress, card: a.holding.card, symbol: pair, peak: s.peak, pct, since, hawkfi: a.holding.wallet.hawkfi || undefined }).catch(() => undefined);
        // A new high of at least 5 points over the last one logged.
        if (s.peak >= 5 && s.peak >= (old && old.since === since ? old.peak : 0) + 5) log('peak');
        if (!s.alarmedAt && gaveBack(s, pct, t.giveBackMinPct, t.giveBackSharePct)) {
          s = { ...s, alarmedAt: now };
          log('giveback');
          this.notify(id, 'close', `Give-back: ${pair}`, `Peak +${s.peak.toFixed(0)}%, now ${pct >= 0 ? '+' : ''}${pct.toFixed(0)}%: ${pct <= 0 ? 'all of the peak given back' : Math.round((1 - pct / s.peak) * 100) + '% of the peak given back'} (fees in).`);
        }
        next.set(id, { ...s, seenAt: now });
        this.logPosition(a, id, pct, s, now);
      }
      this.peaks.set(next);
      try {
        localStorage.setItem('lp-close-advisor-peaks', JSON.stringify([...next]));
      } catch {}
    });
  });
  /** Price above a TOKEN-SOL range: all SOL, no fees (advisor.ts), as a neutral line on the card. */
  protected idleNote(a: Assessment): string | undefined {
    return a.reasons.find((r) => r.criterion === 'Range' && r.text.startsWith('Idle'))?.text;
  }

  /** The card's main figure: PnL now in SOL and %, fees in (HawkFi: the run on your own deposits), and its low and peak. */
  protected cardPnl(a: Assessment): { sol: number; pct: number; low?: number; peak?: number; title: string } | undefined {
    const h = a.holding;
    const s = this.peaks().get(this.rowId(a));
    const range = s ? { low: s.low, peak: s.peak } : {};
    if (h.pnlReliable && !h.wallet.hawkfi) {
      const sol = this.solUsdNow();
      if (!sol || h.totalDepositUsd <= 0) return undefined;
      return { sol: h.pnlUsd / sol, pct: h.pnlPct, ...range, title: "Meteora's PnL for this position, fees in." };
    }
    const rr = this.runResult(a);
    if (!rr) return undefined;
    return { sol: rr.sol, pct: rr.pct, ...range, title: `HawkFi run after HawkFi's ${this.settings.thresholds().hawkfiFeePct}% fee cut, fees in, on ${rr.freshSol.toFixed(3)} SOL of your own deposits (re-ranges and compounding inside the run aren’t deposits). Before the cut: ${rr.grossSol >= 0 ? '+' : ''}${rr.grossSol.toFixed(3)} SOL (${rr.grossPct >= 0 ? '+' : ''}${rr.grossPct.toFixed(1)}%).` };
  }

  /** Last logged snapshot per position: log again on a change or every 5 minutes. */
  private readonly loggedAt = new Map<string, { t: number; sig: string }>();
  private logPosition(a: Assessment, id: string, pct: number, s: PeakState, now: number): void {
    const pn = this.cardPnl(a);
    const live = this.liveByRow().get(id)?.level;
    const tp = this.tpByRow().get(id)?.tp?.tpGainPct;
    const sig = [Math.round(pct * 2) / 2, a.verdict, live].join('|');
    const prev = this.loggedAt.get(id);
    if (prev && prev.sig === sig && now - prev.t < 5 * 60_000) return;
    this.loggedAt.set(id, { t: now, sig });
    const h = a.holding;
    const row = {
      id: `${h.poolAddress}:${h.card ? h.card + ':' : ''}${now}`,
      t: now,
      pool: h.poolAddress,
      card: h.card,
      symbol: `${h.tokenX}-${h.tokenY}`,
      hawkfi: h.wallet.hawkfi || undefined,
      pnlSol: pn ? Math.round(pn.sol * 1e4) / 1e4 : undefined,
      pnlPct: Math.round(pct * 100) / 100,
      valueUsd: Math.round(h.balancesUsd * 100) / 100,
      verdict: a.verdict,
      live,
      tpPct: tp !== undefined ? Math.round(tp * 100) / 100 : undefined,
      low: s.low !== undefined ? Math.round(s.low * 100) / 100 : undefined,
      peak: Math.round(s.peak * 100) / 100,
      since: s.since || undefined,
    };
    void postJson(`${location.origin}/api/journal/position-log`, row).catch(() => undefined);
  }

  /** Walk-away TP from your HawkFi runs, from where this position is now (from the open below +5%). */
  protected walkTp(a: Assessment) {
    return tpAdvice(this.personal.allRuns(), this.heldPct(a) ?? 0);
  }
  protected tpTitle(a: Assessment, wt: ReturnType<typeof tpAdvice>, row: TpRow | undefined): string {
    const fc = row?.tp ? ` Next ${this.settings.thresholds().tpWindowMin} min forecast: +${row.tp.tpGainPct.toFixed(1)}%.` : '';
    if (!wt) return 'Learning your HawkFi runs (needs 15 or more).' + fc;
    const where = (this.heldPct(a) ?? 0) >= 5 ? 'that reached where this one is now' : 'from the open';
    const direct = a.holding.wallet.hawkfi ? '' : ' This is a direct position: the figures come from your HawkFi history.';
    const ladder = wt.ladder.map((l) => `+${l.tp}%: ${Math.round(l.p * 100)}%`).join(', ');
    return `From your ${wt.runs} HawkFi runs ${where}, how often they reached ${ladder}. A TP at +${wt.tp}% would have made ${wt.solAtTp.toFixed(1)} SOL vs ${wt.solActual.toFixed(1)} SOL without one (levels within 1 SOL count as a tie; the lowest is shown). Measured at rebalances, so real hit rates are a bit higher.${direct}${fc}`;
  }
  /** The same from the open, for the Pool check. */
  protected readonly openTp = computed(() => tpAdvice(this.personal.allRuns(), 0));

  /** The card's peak line: shown once a position has been up 5% or more. */
  protected peakLine(a: Assessment): { tone: 'close' | 'watch' | 'hold'; text: string; title: string } | undefined {
    const s = this.peaks().get(this.rowId(a));
    const pct = this.heldPct(a);
    if (!s || pct === undefined || s.peak < 5) return undefined;
    const t = this.settings.thresholds();
    const back = s.peak > 0 ? Math.max(0, (1 - pct / s.peak) * 100) : 0;
    const tone = gaveBack(s, pct, t.giveBackMinPct, t.giveBackSharePct) ? 'close' : back >= 25 ? 'watch' : 'hold';
    return { tone, text: `peak +${s.peak.toFixed(1)}% ${this.age(s.peakAt)} ago, now ${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%${back >= 100 ? ' (all of it given back)' : back >= 1 ? ` (${back.toFixed(0)}% given back)` : ''}`, title: `Best result of this position so far, fees in${a.holding.wallet.hawkfi ? ' (HawkFi: the run’s closed positions plus the open one)' : ''}. The give-back alarm goes off once it has been +${t.giveBackMinPct}% and gives back ${t.giveBackSharePct}% (Settings → Exit).` };
  }
  /** Stops replayed on your closed holdings, to tune "Your stop" (Settings → Exit) as history grows. */
  protected readonly stopRows = computed(() => {
    const hs = this.personal.all().holdings;
    return hs.length ? { holdings: hs.length, rows: stopTest(hs, [3, 5, 8, 10, 15]) } : undefined;
  });
  /** Fewer holdings than this in a group and the line isn't shown. */
  private readonly recordMin = 10;

  /**
   * A held position's result so far, % of the money in it, fees in. Direct wallets: Meteora's PnL.
   * HawkFi: the run's closed positions (stored history) plus the open one, over the most deployed.
   */
  protected heldPct(a: Assessment): number | undefined {
    const h = a.holding;
    if (h.pnlReliable && !h.wallet.hawkfi) return h.totalDepositUsd > 0 ? h.pnlPct : undefined;
    return this.runResult(a)?.pct;
  }

  /**
   * A HawkFi run's result: the position's value now plus what left the run, minus the fresh SOL that
   * came in (personal.ts runAccount). Undefined until the run's events are read (then the card says
   * "see HawkFi" as before).
   */
  protected runResult(a: Assessment): { sol: number; pct: number; grossSol: number; grossPct: number; freshSol: number } | undefined {
    const h = a.holding;
    // The run of each open position on the card (one, unless the pool couldn't be split): a position
    // whose run isn't read yet (just opened, or a rebalance) leaves the card waiting, so the value and
    // the deposits cover the same positions (MAMESUKE read +101% when a second position's value met
    // the first one's deposits).
    const rs = h.positions.map((p) => this.personal.runs().get(p));
    const sol = this.solUsdNow();
    if (!rs.length || rs.some((x) => !x)) return undefined;
    const r = rs.reduce((s, x) => ({ freshSol: s.freshSol + x!.freshSol, leftSol: s.leftSol + x!.leftSol, leftTokens: s.leftTokens + x!.leftTokens * x!.tokenPriceSol, claimsSol: s.claimsSol + x!.claimsSol, tokenPriceSol: 1 }), { freshSol: 0, leftSol: 0, leftTokens: 0, claimsSol: 0, tokenPriceSol: 1 });
    if (!sol || !(r.freshSol > 0)) return undefined;
    // Value now: from the on-chain bins at the pool's price when fresh (Meteora's balance can price the
    // token side well above the pool in a dump: CAPY read 0.64 SOL minutes before it withdrew 0.36).
    const row = this.tpByRow().get(this.rowId(a));
    const live = row?.valueSol !== undefined && row.valueAt && Date.now() - row.valueAt < 3 * 60_000 && coversPositions(row.valueFor, h.positions) ? row.valueSol : undefined;
    const value = (live ?? h.balancesUsd / sol) + h.unclaimedFeesUsd / sol;
    // What left the run includes HawkFi's cut of each claim (it isn't yours): take it off once.
    const gross = value + r.leftSol + r.leftTokens * r.tokenPriceSol - r.freshSol;
    const fee = (r.claimsSol * this.settings.thresholds().hawkfiFeePct) / 100;
    const res = gross - fee;
    return { sol: res, pct: (res / r.freshSol) * 100, grossSol: gross, grossPct: (gross / r.freshSol) * 100, freshSol: r.freshSol };
  }

  /** Card lines: your stop, your time stop, and your record once a position is 3% down. */
  protected personalLines(a: Assessment): { tone: 'close' | 'watch'; badge: string; text: string; title: string }[] {
    const t = this.settings.thresholds();
    const pct = this.heldPct(a);
    if (pct === undefined || pct >= 0) return [];
    const hs = this.personal.all().holdings;
    const out: { tone: 'close' | 'watch'; badge: string; text: string; title: string }[] = [];
    const how = a.holding.wallet.hawkfi ? 'HawkFi run: closed positions so far plus the open one, fees in (HawkFi fee not taken off).' : "Meteora's PnL for this position, fees in.";
    const dipAt = t.personalStopPct > 0 ? t.personalStopPct : 5;
    const dip = afterDip(hs, dipAt);
    const record = dip.n >= this.recordMin ? `${dip.back} of ${dip.n} of yours got back from −${dipAt}%` : '';
    const recordLong = dip.n >= this.recordMin ? ` Once ${dipAt}% down (realised), ${dip.back} of your ${dip.n} holdings got back to even.` : '';
    const p = `${pct.toFixed(1)}%`;
    if (t.personalStopPct > 0 && pct <= -t.personalStopPct) {
      out.push({ tone: 'close', badge: 'Your stop', text: `${p}, past your −${t.personalStopPct}%${record ? ' · ' + record : ''}`, title: `${how}${recordLong} Your stop is a Setting (display only; the verdict and alerts don't use it).` });
    } else if (pct <= -3 && record) {
      out.push({ tone: 'watch', badge: 'Your record', text: `${p} · ${record}`, title: `${how}${recordLong} From your own closed positions (Settings → Wallets).` });
    }
    const since = a.holding.runStart ?? a.holding.openedAt;
    const heldH = since ? (this.clock() - since) / 3_600_000 : 0;
    if (t.personalStopHours > 0 && heldH >= t.personalStopHours) {
      const la = losingAfter(hs, t.personalStopHours);
      const tail = la.n >= this.recordMin ? ` · ${la.endedLower} of ${la.n} of yours ended lower` : '';
      out.push({ tone: 'close', badge: 'Your time stop', text: `still losing after ${this.hoursText(heldH)}${tail}`, title: `${how} Of your holdings still losing ${t.personalStopHours}h in, ${la.endedLower} of ${la.n} closed lower than they were then. Your time stop is a Setting (display only; the verdict and alerts don't use it).` });
    }
    return out;
  }

  /** Pool check lines: your record on pools this old, and on opens at this time of day. */
  protected personalCheck(a: Assessment, at?: number): { tone: 'close' | 'hold' | 'outline'; text: string; title: string }[] {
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

  protected hoursText(h: number): string {
    return h < 1 ? `${Math.max(1, Math.round(h * 60))}m` : h < 48 ? `${Math.round(h)}h` : h <= 30 * 24 ? `${Math.round(h / 24)}d` : 'over a month';
  }
  protected age(ms: number | undefined): string {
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
  protected readonly entryVol = signal<Map<string, { since: number; entry?: number; now?: number; at: number }>>(this.loadEntryVol());
  private loadEntryVol(): Map<string, { since: number; entry?: number; now?: number; at: number }> {
    try {
      return new Map(JSON.parse(localStorage.getItem('lp-close-advisor-entry-volume') ?? '[]'));
    } catch {
      return new Map();
    }
  }
  /** Meteora 5-minute bars: entry once per run, now at most every 5 minutes per pool. */
  private async updateEntryVolumes(holdings: Assessment['holding'][]): Promise<void> {
    const next = new Map(this.entryVol());
    const now = Date.now();
    for (const h of holdings) {
      const id = holdingId(h);
      const since = h.runStart ?? h.openedAt;
      if (!since) continue;
      const prev = next.get(id);
      const sameRun = prev && prev.since === since;
      if (sameRun && now - prev.at < 5 * 60_000) continue;
      const s0 = Math.floor(since / 1000);
      const t1 = Math.floor(now / 1000);
      try {
        const bars = async (from: number, to: number): Promise<Bar[]> =>
          ((await meteoraOhlcv(h.poolAddress, '5m', from, to)).data ?? []).map((c: any) => [Number(c.timestamp ?? c.time ?? c.t), Number(c.volume ?? c.v ?? 0)] as Bar);
        const entry = sameRun ? prev.entry : volumePerMin(await bars(s0 - 1200, s0 + 60), s0);
        const nowVol = volumePerMin(await bars(t1 - 1200, t1), t1);
        next.set(id, { since, entry, now: nowVol, at: now });
      } catch {
        // Next refresh.
      }
    }
    // Positions no longer held for a day are dropped.
    for (const [k, v] of next) if (now - v.at > 86_400_000) next.delete(k);
    this.entryVol.set(next);
    try {
      localStorage.setItem('lp-close-advisor-entry-volume', JSON.stringify([...next]));
    } catch {}
  }
  /** Volume now vs entry, for the card. */
  protected volVsEntry(a: Assessment): { ratio: number; entry: number; now: number } | undefined {
    const e = this.entryVol().get(this.rowId(a));
    const r = vsEntry(e?.entry, e?.now);
    return r !== undefined ? { ratio: r, entry: e!.entry!, now: e!.now! } : undefined;
  }

  private async updateRuns(holdings: Assessment['holding'][], resolved: ResolvedAddress[], wallets: TrackedWallet[]): Promise<void> {
    void this.updateEntryVolumes(holdings);
    // Keep the realised part of HawkFi runs current for the "your stop" line.
    const byPool = new Map<string, { wallet: TrackedWallet; pool: string; positions: string[] }>();
    for (const h of holdings.filter((h) => h.wallet.hawkfi || !h.pnlReliable)) {
      const g = byPool.get(`${h.wallet.address}:${h.poolAddress}`) ?? { wallet: h.wallet, pool: h.poolAddress, positions: [] };
      g.positions.push(...h.positions);
      byPool.set(`${h.wallet.address}:${h.poolAddress}`, g);
    }
    void this.personal.refreshHeld([...byPool.values()]);
    let changed = false;
    for (const h of holdings) {
      if (!(h.wallet.hawkfi || !h.pnlReliable) || !h.positions.length) continue;
      const owner = resolved[wallets.findIndex((w) => w.address === h.wallet.address)]?.owner ?? h.wallet.address;
      let pos = h.positions[0];
      let opened = (await this.meteora.positionOpened(pos)).openedAt;
      let start = opened;
      // The run's earlier positions from the pool's position list (one Meteora read, shared with the
      // card split and the run reader). Only when the chain runs off the end of that list (100 newest
      // positions) is the rest walked back through the RPC.
      const ps = await this.meteora.poolPositions(h.poolAddress, owner).catch(() => undefined);
      const chain = ps && runChains(ps).get(pos);
      if (chain) {
        const oldest = chain.at(-1)!;
        start = Math.min(start ?? Infinity, oldest.created * 1000);
        const offEnd = ps.length >= 100 && oldest.created <= Math.min(...ps.map((p) => p.created));
        if (!offEnd) opened = undefined;
        else {
          pos = oldest.address;
          opened = oldest.created * 1000;
        }
      }
      for (let step = 0; step < 40 && opened; step++) {
        const prev = await this.solana.previousPosition(owner, h.poolAddress, pos, opened, async (a) => (await this.meteora.positionOpened(a)).pool);
        // undefined: the lookup failed (tried again next refresh); null: no earlier position.
        if (!prev) break;
        const prevOpened = (await this.meteora.positionOpened(prev)).openedAt;
        if (!prevOpened) break;
        pos = prev;
        opened = prevOpened;
        start = prevOpened;
      }
      const key = holdingId(h);
      // A holding that was here last refresh keeps the earliest start found so far: after a rebalance
      // the chain may come up short (failed lookup), which mustn't reset the age to 0m.
      const merged = mergeRunStart(this.runStarts.get(key), start, this.heldLast.has(key));
      if (merged && this.runStarts.get(key) !== merged) {
        this.runStarts.set(key, merged);
        changed = true;
      }
    }
    this.heldLast = new Set(holdings.map((h) => holdingId(h)));
    this.saveRuns();
    if (changed && this.raw) {
      this.raw.holdings = numberCards(this.raw.holdings.map((h) => ({ ...h, runStart: this.runStarts.get(holdingId(h)) })));
      this.reassess();
    }
  }

  // ---- Fast volume monitoring ---------------------------------------------------------------

  /** Live stay-or-close call per card, from the fast volume check. */
  protected readonly liveByRow = signal<Map<string, LiveCall & { at: number }>>(new Map());
  /** Speed of the latest price drop vs each position's range (fastdrop.ts), from the same candles. */
  protected readonly liveDrop = signal<Map<string, FastDrop>>(new Map());
  /** Fast-drop alerts sent, with the price each drop started from (to say when it's been won back). */
  private readonly dropAlerts = new Map<string, { fromPrice: number; t: number }>();
  private liveBusy = false;
  private readonly lastAlert = new Map<string, number>();
  protected readonly secondsAgo = (at: number) => Math.max(0, Math.round((Date.now() - at) / 1000));

  /**
   * Refreshes volume for each open position (one pool at a time, cached for 10s), updates the live
   * call and raises alerts when it changes. Uses only candle data; the full check keeps its own pace.
   */
  private async liveTick(): Promise<void> {
    if (this.liveBusy || !this.assessments().length) return;
    this.liveBusy = true;
    try {
      const t = this.settings.thresholds();
      const next = new Map(this.liveByRow());
      for (const a of this.assessments()) {
        const id = this.rowId(a);
        const pace = await this.candles.quickPace(a.holding.poolAddress, Date.now(), PRIORITY_HELD);
        const ratio = livePaceRatio(pace);
        const fixed = liveCall(a, ratio, volumeTrend(pace), t);
        // Sliding horizon: read every refresh (shown on the card and logged), used for alerts when on.
        const waiting = this.waitingRows().has(id);
        const band = bandFor(this.heldMin(a), this.outOfRangeMin(a), waiting);
        const hr = await this.horizon.read(a.holding.poolAddress, band, pace, this.hzState.get(id), waiting);
        this.hzState.set(id, { streak: hr.quietStreak, barT: hr.barT });
        this.hzByRow.update((m) => new Map(m).set(id, { ...hr, at: Date.now() }));
        const sliding = horizonCall(a, hr);
        this.logLive(a, id, fixed, sliding, hr);
        const call = t.horizonAlerts ? sliding : fixed;
        const alert = alertFor(`${a.holding.tokenX}-${a.holding.tokenY}`, next.get(id), call);
        if (alert) {
          this.notify(id, alert.kind, alert.title, alert.body);
          this.stEvent(a);
        }
        next.set(id, { ...call, at: Date.now() });
        this.liveByRow.set(new Map(next));
        // Fast drop vs the range: shown and alerted (Close / Close soon), not part of the verdict yet.
        const solIsX = a.holding.tokenXMint === 'So11111111111111111111111111111111111111112';
        const fd = pace && !pace.fromCacheAt ? fastDrop(tokenPriceCandles(pace.candles, solIsX), widthOf(this.tpByRow().get(id)?.range), Date.now() / 1000) : undefined;
        // An earlier fast-drop alert: once price is back above where that drop started, say so.
        const alerted = this.dropAlerts.get(id);
        if (alerted && fd?.nowPrice !== undefined && fd.nowPrice >= alerted.fromPrice) {
          this.dropAlerts.delete(id);
          this.pushAlert(id, Date.now(), 'returning', `Price recovered: ${a.holding.tokenX}-${a.holding.tokenY}`, `Back above where the fast drop ${this.age(alerted.t)} ago started; that warning no longer applies.`);
        } else if (alerted && Date.now() - alerted.t > 60 * 60_000) this.dropAlerts.delete(id);
        this.liveDrop.update((m) => {
          const n = new Map(m);
          if (fd && fd.level !== 'none') n.set(id, fd);
          else n.delete(id);
          return n;
        });
        if (fd && (fd.level === 'close' || fd.level === 'close-soon')) {
          if (fd.fromPrice) this.dropAlerts.set(id, { fromPrice: fd.fromPrice, t: Date.now() });
          this.notify(`${id}|fastdrop`, fd.level, `Fast drop: ${a.holding.tokenX}-${a.holding.tokenY}`, `${fd.text}.`);
          this.stEvent(a);
        }
        // Stagger pools so GeckoTerminal isn't hit in a burst.
        await new Promise((r) => setTimeout(r, 400));
      }
      // The card verdicts read the fresh horizon data too.
      if (t.horizonAlerts) this.reassess();
    } finally {
      this.liveBusy = false;
    }
  }

  /**
   * Something happened on a held token (a drop, a sell alert, volume, the card going Watch or
   * Close): refresh its Solana Tracker holder data, at most every 10 minutes per token.
   */
  private stEvent(a: Assessment): void {
    const mint = this.tokenMint(a.holding);
    if (mint && this.st.enabled) void this.st.fetch(mint, 'event');
  }

  // ---- Sliding horizon (horizon.ts, drift.ts, indicators.ts) --------------------------------

  private readonly horizon = inject(HorizonService);
  /** Each card's band, drift and trend from the last live check. */
  protected readonly hzByRow = signal<Map<string, HorizonRead & { at: number }>>(new Map());
  private readonly hzState = new Map<string, { streak: number; barT?: number }>();
  /** Positions marked "Waiting for recovery": judged on the longest band, only crash alerts. */
  private readonly waitingKey = 'lp-close-advisor-waiting';
  protected readonly waitingRows = signal<Set<string>>(this.loadWaiting());
  private loadWaiting(): Set<string> {
    try {
      return new Set(JSON.parse(localStorage.getItem(this.waitingKey) ?? '[]'));
    } catch {
      return new Set();
    }
  }
  protected toggleWaiting(id: string): void {
    const n = new Set(this.waitingRows());
    if (n.has(id)) n.delete(id);
    else n.add(id);
    this.waitingRows.set(n);
    this.hzState.delete(id);
    try {
      localStorage.setItem(this.waitingKey, JSON.stringify([...n]));
    } catch {}
  }
  /** Minutes held: from the start of the run in this pool (HawkFi rebalances don't reset it). */
  private heldMin(a: Assessment): number {
    const since = a.holding.runStart ?? a.holding.openedAt;
    return since ? (Date.now() - since) / 60_000 : 0;
  }
  /** Minutes the whole holding has been out of range (0 when any position is in range). */
  private outOfRangeMin(a: Assessment): number {
    const h = a.holding;
    if (!h.positions.length || h.positionsOutOfRange.length < h.positions.length) return 0;
    const since = this.settings.outOfRangeSince();
    const seen = h.positionsOutOfRange.map((p) => since[p]).filter((x): x is number => x !== undefined);
    return seen.length ? (Date.now() - Math.min(...seen)) / 60_000 : 0;
  }
  protected readonly trendText = trendText;
  protected readonly rugRisk = rugRisk;
  protected readonly feeTier = feeTier;
  /** The gamble view (fee tier with rug traits) for a pool: rug risk Elevated/High, or under a day old. */
  protected gamble(rug: RugRisk, createdAt: number | undefined): boolean {
    return gambleView(rug, createdAt ? (Date.now() - createdAt) / 3_600_000 : undefined);
  }
  protected readonly nowSec = () => this.clock() / 1000;
  /** Logged when either way of judging volume changes level, so both can be scored later. */
  private readonly lastLive = new Map<string, string>();
  private logLive(a: Assessment, id: string, fixed: LiveCall, sliding: LiveCall, hr: HorizonRead): void {
    const sig = `${fixed.level}|${sliding.level}`;
    if (this.lastLive.get(id) === sig) return;
    const first = !this.lastLive.has(id);
    this.lastLive.set(id, sig);
    if (first && fixed.level === 'Stay' && sliding.level === 'Stay') return;
    const t = Date.now();
    const row = {
      id: `${id}:${t}`,
      t,
      key: id,
      pool: a.holding.poolAddress,
      symbol: `${a.holding.tokenX}-${a.holding.tokenY}`,
      mode: this.settings.thresholds().horizonAlerts ? 'horizon' : 'fixed',
      fixed: { level: fixed.level, paceRatio: fixed.paceRatio },
      horizon: { level: sliding.level, band: hr.band.label, z: hr.drift?.z, ratio: hr.drift?.ratio, n: hr.drift?.n, streak: hr.quietStreak, trend: hr.trend?.dir, aboveEma: hr.trend?.aboveEma, waiting: hr.waiting || undefined },
    };
    void postJson(`${location.origin}/api/journal/live-alerts`, row).catch(() => undefined);
  }

  /** Desktop notification (and optional sound), at most once per position and kind per 5 minutes. */
  private notify(rowId: string, kind: AlertKind, title: string, body: string, source?: AlertSource): void {
    const key = `${rowId}|${kind}`;
    const now = Date.now();
    if (now - (this.lastAlert.get(key) ?? 0) < 5 * 60_000) return;
    this.lastAlert.set(key, now);
    this.pushAlert(rowId.split('|')[0], now, kind, title, body, source);
    // A Close on a position you hold raises the Close alarm (Ting alerts are about pools you don't hold).
    if (kind === 'close' && source !== 'ting' && this.settings.thresholds().closeAlarm) return this.raiseAlarm(rowId.split('|')[0], title, body);
    if (!this.alertsOn()) return;
    new Notification(title, { body });
    if (this.settings.thresholds().alertSound) play(soundFor(kind, source));
  }

  // ---- Close alarm (close-alarm.ts) -------------------------------------------------------------

  /** Close alarms not yet acknowledged, by position. */
  protected readonly closeAlarms = signal<Map<string, Alarm>>(new Map());
  private readonly sirenSound = SOUNDS.find((s) => s.id === 'close-alarm')!;

  private quiet(): boolean {
    const t = this.settings.thresholds();
    return inQuietHours(new Date(), t.quietFromHour, t.quietToHour);
  }

  /** A position turned Close: siren now and every 30 s, sticky notification, flashing tab, ringed card. */
  private raiseAlarm(rowId: string, title: string, reason: string): void {
    if (this.closeAlarms().has(rowId)) return;
    const h = this.assessments().find((a) => this.rowId(a) === rowId)?.holding;
    const pair = h ? `${h.tokenX}-${h.tokenY}` : title;
    const now = Date.now();
    const alarm: Alarm = { rowId, pair, reason, t: now, plays: 0 };
    this.closeAlarms.update((m) => new Map(m).set(rowId, alarm));
    if (this.alertsOn() && !this.quiet()) {
      const n = new Notification(`CLOSE ${pair}`, { body: reason, requireInteraction: true, tag: `close:${rowId}` });
      n.onclick = () => {
        window.focus();
        this.openCard(rowId);
        n.close();
      };
    }
    this.alarmTick();
  }

  /** Every few seconds: play the siren again when due (not in quiet hours, sounds on). */
  private alarmTick(): void {
    const now = Date.now();
    const sound = this.settings.thresholds().alertSound && this.alertsOn() && !this.quiet();
    let changed = false;
    const next = new Map(this.closeAlarms());
    for (const [id, a] of next) {
      if (!sirenDue(a, now)) continue;
      if (sound) play(this.sirenSound);
      next.set(id, { ...a, plays: a.plays + 1, lastPlay: now });
      changed = true;
      break; // one siren at a time
    }
    if (changed) this.closeAlarms.set(next);
  }

  /** Stops a position's alarm (button on the card or in the alerts list, notification click, opening the card). */
  protected acknowledge(rowId: string): void {
    if (!this.closeAlarms().has(rowId)) return;
    this.closeAlarms.update((m) => {
      const n = new Map(m);
      n.delete(rowId);
      return n;
    });
  }

  protected snoozeAlarm(rowId: string): void {
    this.closeAlarms.update((m) => {
      const a = m.get(rowId);
      return a ? new Map(m).set(rowId, { ...a, snoozedUntil: Date.now() + SNOOZE_MS, plays: 0, lastPlay: undefined }) : m;
    });
  }

  /** The alarm showing on a card (not snoozed). */
  protected alarmFor(rowId: string): Alarm | undefined {
    const a = this.closeAlarms().get(rowId);
    return a && alarmActive(a, this.clock()) ? a : undefined;
  }

  /** Brings up a position's card (Positions tab, opened) and acknowledges its alarm. */
  private openCard(rowId: string): void {
    this.setTab('positions');
    this.expanded.update((s) => new Set(s).add(rowId));
    this.acknowledge(rowId);
    setTimeout(() => document.getElementById(`card-${this.cardDomId(rowId)}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
  }

  /** A DOM-safe id for a position's card. */
  protected cardDomId(rowId: string): string {
    return rowId.replace(/[^A-Za-z0-9]/g, '').slice(-24);
  }
}

/** What the Pool check result view shows. */
/** While the tab is hidden: positions refresh every 3 minutes, live volume and sell-off watch every minute. */
const HIDDEN_REFRESH_MS = 3 * 60_000;
const HIDDEN_LIVE_MS = 60_000;

type CheckResult = {
  /** Background parts still being fetched after the first verdict (shown as loaders). */
  filling?: { holders?: boolean; st?: boolean; gmgn?: boolean };
  /** The first verdict's calls ("Quick / Hold") when the filled-in data changed them. */
  updatedFrom?: string;
  /** Rug risk (rug-risk.ts) and linked top holders with their sell impact through this pool: show and log only. */
  rug?: RugRisk;
  /** Pool sanity: SOL side, TVL and price gap vs the market (pool-sanity.ts). */
  sanity?: PoolSanity;
  linked?: { wallets: number; pct: number; how: string[]; impact?: { dropPct: number; exhausted: boolean } };
  a: Assessment; v: EntryVerdict; calls?: { quick: HorizonCall; hold: HorizonCall }; shapes?: ShapeReport; name: string; plan?: EntryPlan; levels?: ChartLevels; sided?: SidedPlan; sidedNote?: string; solUsd: number; peak?: PeakTp; mcap?: number; source?: 'ting' | 'smartlp'; ting?: TingStats; smart?: SmartLpSummary; heldTokenNewPool?: boolean; drops?: { count: number; worstPct: number; text: string }; gmgn?: { state: 'ok' | 'missing' | 'skipped' | 'off'; message?: string }; gmgnRetry?: boolean; ranges?: { quick?: RangeSuggestion; hold?: RangeSuggestion; planStay?: number; holdMin: number }; widths?: { holdMin: number; hold: WidthRow[]; quick: WidthRow[] } };

interface CheckPrefs {
  pinned: string[];
  hidden: Record<string, number>;
  /** Single check rows removed from the Pools card. */
  hiddenIds?: string[];
}

type BaseColor = 'stone' | 'slate' | 'zinc' | 'neutral' | 'gray';

/** Recent drift (last 30 minutes) as log price change per minute. */
function trendPerMin(pace: VolumePace): number {
  const pct = trendPctPerHour(pace.candles, 30);
  return pct === undefined ? 0 : Math.log(1 + pct / 100) / 60;
}

/** HawkFi's default reshape trigger (Reshape Liquidity, 5 bins) and an assumed cost per rebalance. */
const HAWKFI_RESHAPE_BINS = 5;
const HAWKFI_REBALANCE_COST_PCT = 0.1;

interface TpRow {
  tp?: PeakTp;
  /** The position's value in SOL at the pool's price, from its on-chain bins, and when it was read. */
  valueSol?: number;
  valueAt?: number;
  /** The positions that value covers (positionSet). */
  valueFor?: string;
  note?: string;
  solUsd: number;
  /** Detected shape from the on-chain shares, e.g. "Curve-like (…), 62% SOL / 38% token, 69 bins". */
  shape?: string;
  /** Why the shape couldn't be read, when it was assumed Spot. */
  assumedSpot?: string;
  /** Modelled as HawkFi re-centring on the price. */
  follows?: boolean;
  /** Suggested SL under the range bottom: price move from now, the position's value change there (before fees), MC. */
  sl?: { pricePct: number; positionPct: number; mcap?: number; basis: string; rule: 'buffer' | 'noise'; bufferPct: number; noisePct: number; winBackH?: number; tooVolatile: boolean };
  shapeReport?: ShapeReport;
  /** The position's range edges as % from today's price (negative = below). */
  range?: { lowPct: number; highPct: number };
  /** Fully out of range: staying vs moving next to the price (rerange.ts), with the call per horizon. */
  rerange?: { res: RerangeResult; calls: { horizonMin: number; call: RerangeCall }[]; pacePct?: number };  /** When these figures were worked out; `stale` when the latest refresh failed and they're older. */
  at?: number;
  stale?: boolean;
}

/** A position's (or planned position's) shape now, the four shapes compared, and the advice. */
interface ShapeReport {
  current?: ShapeName;
  matchPct?: number;
  results: ShapeResult[];
  advice: ShapeAdvice;
  follows?: boolean;
}

/** A logged switch suggestion, with what's needed to replay both shapes on real candles. */
interface ShapeLogEntry {
  t: number;
  pool: string;
  pair: string;
  current: ShapeName;
  suggested: ShapeName;
  ratios: number[];
  othersSol: number[];
  valueSol: number;
  binStep: number;
  lpFeePct: number;
  solUsd: number;
  result?: { currentPct: number; suggestedPct: number };
}

/** Net result (% of value) of a shape held along real 5m candles for 4h: value change plus fees. */
function replayShape(shape: ShapeName, e: ShapeLogEntry, candles: { t: number; close: number; volume: number }[]): number | undefined {
  const t0 = Math.floor(e.t / 1000);
  const pts = candles.filter((c) => c.t >= t0 - 300 && c.close > 0).sort((a, b) => a.t - b.t);
  if (pts.length < 2 || pts.at(-1)!.t - t0 < 4 * 3600 - 600) return undefined;
  const w = weightsByDistance(shape, distancesOf(e.ratios, e.binStep));
  const m = w.map((x) => x * e.valueSol);
  const share = m.map((x, k) => x / (x + Math.max(0, e.othersSol[k] ?? 0)));
  const ln = Math.log(1 + e.binStep / 10000);
  const byIdx = new Map(e.ratios.map((r, k) => [Math.round(Math.log(r) / ln), k]));
  const p0 = pts[0].close;
  let fees = 0;
  let x = 1;
  for (const c of pts.slice(1)) {
    if (c.t > t0 + 4 * 3600) break;
    x = c.close / p0;
    const k = byIdx.get(Math.round(Math.log(x) / ln));
    if (k !== undefined) fees += (c.volume / e.solUsd) * (e.lpFeePct / 100) * share[k];
  }
  const value = m.reduce((s, mk, k) => s + (e.ratios[k] <= 1 ? mk * Math.min(1, x / e.ratios[k]) : mk * Math.min(x, e.ratios[k])), 0);
  return ((value + fees - e.valueSol) / e.valueSol) * 100;
}

/** Short tone through Web Audio (no sound files needed). */
/** The nearer (higher) of chart support and a Fib/ATH level below, as an SL reference. */
function nearerSupport(levels: ChartLevels | undefined, fib: RefLevel | undefined): { supportRatio?: number; supportFrom?: string } {
  const chart = levels?.support ? { supportRatio: levels.support.price / levels.price, supportFrom: levels.support.from } : undefined;
  const f = fib ? { supportRatio: fib.ratio, supportFrom: fib.label } : undefined;
  if (chart && f) return chart.supportRatio >= f.supportRatio ? chart : f;
  return chart ?? f ?? {};
}
