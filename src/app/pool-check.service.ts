import { Injectable, computed, inject, signal, untracked } from '@angular/core';
import { assess, momentum } from './advisor';
import { Assessment, TokenRisk, VolumePace } from './models';
import { CandlesService, meteoraOhlcv } from './candles.service';
import { RefLevel } from './fib';
import { MeteoraService } from './meteora.service';
import { SettingsService, isSolanaAddress } from './settings.service';
import { TokenRiskService } from './token-risk.service';
import { SolanaService } from './solana.service';
import { JournalService } from './journal.service';
import { TingStats } from './ting-fields';
import { SmartLpSummary } from './smart-lp';
import { TingDedupe } from './ting-queue';
import { PoolSanity, poolSanity } from './pool-sanity';
import { RugRisk, rugRisk } from './rug-risk';
import { sellImpact } from './cluster';
import { PRIORITY_OPEN, PRIORITY_REST } from './rate-gate';
import { RangeSuggestion, stayProb, suggestRange } from './range-suggest';
import { StService } from './st.service';
import { Tier, tierOf } from './tier';
import { ShapeReport } from './tp-row';
import { GMGN_OPEN, GMGN_REST } from './gmgn';
import { GmgnService } from './gmgn.service';
import { entryDrops, plannedWidth } from './fastdrop';
import { compactResult } from './check-log';
import { posModel, predict } from './learn';
import { CheckPlan, HorizonCall, horizonCalls } from './poolcheck';
import { ChartLevels, EntryPlan, EntryVerdict, MIN_HISTORY_MIN, PoolSummary, chartLevels, entryPlan, fadeMinutes, historyMinutes, plannedHolding } from './poolcheck';
import type { PoolPickLog } from './poolcheck';
import { ShapeName, compareShapes, distancesOf, shapeAdvice, weightsByDistance } from './shapes';
import { RhythmService } from './rhythm.service';
import { rankPools } from './pool-pick';
import { KnownLpsService } from './known-lps/known-lps.service';
import { HoldersService } from './holders.service';
import { withNormal } from './rhythm';
import { PeakTp, Shape, SidedPlan, WidthRow, peakTp, shapeWeights, sidedBins, sidedPlan, widthSweep } from './sided';
import { trendPctPerHour } from './recovery';
import { calmVolatilityPerMin, fitDecay, volatilityPerMin } from './tp';
import { SolPrice } from './sol-price';
import { getJson } from './http';
import { UiPrefsStore } from './ui-prefs.store';

/** Range widths the Pool check compares (bins), plus your own. */
const WIDTHS = [10, 20, 35, 50, 70, 100, 150, 200, 300];
const MAX_WIDTH = 300;
const SOL_MINT = 'So11111111111111111111111111111111111111112';

/** What the Pool check result view shows. */
export type CheckResult = {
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

/** The running or last Pool check, in the few lines the search box shows. */
export interface QuickView {
  name: string;
  pool: string;
  mint?: string;
  binStep: number;
  feePct?: number;
  quick?: { call: string; gainPct?: number };
  hold?: { call: string; pProfit?: number };
  /** Suggested range for the planned hold: how far price can fall before leaving it, %. */
  rangeDropPct?: number;
  stopPct?: number;
  mcap?: number;
  tvl?: number;
  warnings: string[];
  /** Holders, Solana Tracker or GMGN still being filled in. */
  filling: boolean;
}

/** Options of one check run (your own, a Ting / Smart LP background check, or a GMGN retry). */
export type CheckOpts = { pick?: PoolPickLog; silent?: boolean; source?: 'ting' | 'smartlp'; ting?: TingStats; smart?: SmartLpSummary; heldTokenNewPool?: boolean; gmgnRetry?: boolean };

/**
 * What the check needs from code that isn't its own yet (App wires these): the SOL price shared with
 * the positions refresh, held tokens, the Ting dedupe (one check per pool or token at a time), the
 * check log under the result, and the token's market price.
 */
export interface PoolCheckHooks {
  solUsd(): Promise<number>;
  heldMint(mint: string | undefined): boolean;
  share: TingDedupe['run'];
  showLog(pool: string, mint: string | undefined): void;
  marketPrice(mint: string): Promise<{ usd: number; source: 'Jupiter' | 'GeckoTerminal' } | undefined>;
}

/** The non-SOL token of a pool, for links. */
export const tokenMint = (h: { tokenXMint: string; tokenYMint: string }) =>
  h.tokenYMint === SOL_MINT ? h.tokenXMint : h.tokenXMint === SOL_MINT ? h.tokenYMint : h.tokenXMint;

/** A call as a short badge label: Open, Wait or Skip. */
export function shortCall(c: string): string {
  return c === 'Go' ? 'Open' : c === 'Caution' ? 'Wait' : c === 'Skip' ? 'Skip' : c;
}

/** "holders, Solana Tracker and GMGN" for the fill-in line. */
export function fillingText(f: { holders?: boolean; st?: boolean; gmgn?: boolean }): string {
  const parts = [f.holders && 'holders', f.st && 'Solana Tracker', f.gmgn && 'GMGN'].filter((x): x is string => !!x);
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : (parts[0] ?? 'the rest');
}

/**
 * The Pool check: its input (address, size, bins, shape), the run (candles, risk, holders, Known
 * LPs, the SOL-sided plan, widths and shapes, Quick 20 min / Hold calls, then holders, Solana Tracker
 * and GMGN filled in), the token's pools to pick from, the result and its journal line, the quick view
 * for the search box, GMGN retries, and the shape-switch log. App keeps one-line aliases so its code
 * and template stay as they were; Ting / Smart LP checks call `runCheck` through App.
 */
@Injectable({ providedIn: 'root' })
export class PoolCheckService {
  private readonly settings = inject(SettingsService);
  private readonly meteora = inject(MeteoraService);
  private readonly tokenRisk = inject(TokenRiskService);
  private readonly candles = inject(CandlesService);
  private readonly solana = inject(SolanaService);
  private readonly knownLps = inject(KnownLpsService);
  private readonly journal = inject(JournalService);
  private readonly gmgnService = inject(GmgnService);
  private readonly st = inject(StService);
  private readonly rhythm = inject(RhythmService);
  private readonly holders = inject(HoldersService);
  private readonly uiPrefs = inject(UiPrefsStore);

  /** Until App connects its own: a SOL price of this service's own, nothing held, no dedupe, no log. */
  private hooks: PoolCheckHooks = (() => {
    const sol = new SolPrice((url) => getJson(url));
    return {
      solUsd: () => sol.get(),
      heldMint: () => false,
      share: (_keys, _now, start) => ({ result: start(), shared: false }),
      showLog: () => undefined,
      marketPrice: async () => undefined,
    };
  })();

  /** App wires what the check still needs from it (see PoolCheckHooks). */
  connect(hooks: PoolCheckHooks): PoolCheckHooks {
    this.hooks = hooks;
    return hooks;
  }

  // ---- Pool check
  // The form's fields, as signals: the Pool check tab's OnPush form binds them, so it redraws when App
  // fills the form in (a check opened or re-run from the Pools column). The plain properties below read
  // them untracked, as the plain fields they were, so a check run from an effect doesn't come to depend
  // on what's typed in the form.
  readonly formInput = signal('');
  readonly formDepositSol = signal(1);
  readonly formBins = signal(60);
  readonly formShape = signal<Shape>('Spot');
  get checkInput(): string { return untracked(this.formInput); }
  set checkInput(v: string) { this.formInput.set(v); }
  get checkDepositSol(): number { return untracked(this.formDepositSol); }
  set checkDepositSol(v: number) { this.formDepositSol.set(v); }
  get checkBins(): number { return untracked(this.formBins); }
  set checkBins(v: number) { this.formBins.set(v); }
  get checkShape(): Shape { return untracked(this.formShape); }
  set checkShape(v: Shape) { this.formShape.set(v); }
  readonly checkBusy = signal(false);
  /** The shown check's verdict is up; holders, Solana Tracker and GMGN are still being filled in. */
  readonly checkFilling = signal(false);
  /** Bumped by each shown check, so an older check's late data doesn't overwrite a newer one. */
  private checkGen = 0;
  private checkTagShown?: string;
  readonly checkMessage = signal('');
  readonly checkChoices = signal<(PoolSummary & { tvl: number; volume24h: number })[]>([]);
  readonly checkResult = signal<CheckResult | undefined>(undefined);
  private readonly shapeLogKey = 'lp-close-advisor-shape-log';
  /** Logged switch suggestions, scored 4h later on real candles. */
  readonly shapeLog = signal<ShapeLogEntry[]>(this.loadShapeLog());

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
  logShape(pool: string, pair: string, report: ShapeReport, x: Omit<ShapeLogEntry, 't' | 'pool' | 'pair' | 'current' | 'suggested'>, now: number): void {
    const a = report.advice;
    if (!a.switchTo || !a.current) return;
    if (this.shapeLog().some((e) => e.pool === pool && now - e.t < 3600_000)) return;
    this.saveShapeLog([...this.shapeLog(), { t: now, pool, pair, current: a.current, suggested: a.switchTo, ...x }]);
  }

  /** Scores logged suggestions 4h on: both shapes run along the pool's real 5m candles. */
  async scoreShapes(): Promise<void> {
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

  readonly shapeRecord = computed(() => {
    const scored = this.shapeLog().filter((e) => e.result);
    return { scored: scored.length, right: scored.filter((e) => e.result!.suggestedPct > e.result!.currentPct).length, waiting: this.shapeLog().length - scored.length };
  });

  /** A token's tier from its market cap and age (thresholds in Settings). */
  private tierFor(risks: (Assessment['risks'][number] | undefined)[], now: number): Tier {
    const t = this.settings.thresholds();
    const mcap = risks.map((r) => r?.mcapUsd).find((x) => x !== undefined);
    const created = risks.map((r) => r?.tokenCreatedAt).find((x) => x !== undefined);
    return tierOf(mcap, created, now, t.establishedMcapUsd, t.establishedAgeDays);
  }

  /** Pool check: a pool address runs straight away; a token address lists its pools to pick from. */
  async poolCheck(): Promise<void> {
    const input = this.checkInput.trim();
    this.checkMessage.set('');
    this.checkChoices.set([]);
    this.pickedPool.set('');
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
      else {
        // Several pools: rank them and run the check on the best by the numbers straight away.
        this.checkChoices.set(pools);
        const best = rankPools(pools).find((r) => r.badge === 'best');
        if (best) await this.runPick(best.pool, true);
      }
    } catch (e: any) {
      this.checkMessage.set(e?.message ?? String(e));
    } finally {
      this.checkBusy.set(false);
    }
  }

  // ---- Pool search from anywhere (quick-check/): the same check, its result in a few lines

  /** Runs a Pool check from the search box, as if typed in the Pool check tab. */
  async quickCheck(address: string): Promise<void> {
    this.checkInput = address;
    await this.poolCheck();
  }
  /** The Pool check tab, with the full result. */
  openFullCheck(): void {
    this.uiPrefs.setTab('check');
  }
  /** The running or last check you started, for the search box. */
  readonly quickView = computed((): QuickView | undefined => {
    const r = this.checkResult();
    if (!r) return undefined;
    const h = r.a.holding;
    const warnings: string[] = [];
    if (r.rug && (r.rug.level === 'High' || r.rug.level === 'Elevated')) warnings.push(`Rug risk ${r.rug.level}`);
    if (r.sanity?.level === 'bad') warnings.push('Pool price far from the market, or almost no SOL side');
    if (r.gmgn?.state === 'missing') warnings.push('Made without GMGN data');
    return {
      name: r.name,
      pool: h.poolAddress,
      mint: tokenMint(h),
      binStep: h.binStep,
      feePct: r.a.pool?.baseFeePct,
      quick: r.calls ? { call: shortCall(r.calls.quick.call), gainPct: r.calls.quick.gainPct } : undefined,
      hold: r.calls ? { call: shortCall(r.calls.hold.call), pProfit: r.calls.hold.pProfit } : undefined,
      rangeDropPct: r.ranges?.hold?.dropPct,
      stopPct: this.settings.thresholds().personalStopPct || undefined,
      mcap: r.mcap,
      tvl: r.a.pool?.tvl,
      warnings,
      filling: !!r.filling && Object.values(r.filling).some((x) => x),
    };
  });

  /** Pools of the token being checked, ranked by fee yield (thin and dead ones flagged). */
  readonly rankedChoices = computed(() => rankPools(this.checkChoices()));
  /** The pool picked from that list (suggested or clicked): its check is the one shown. */
  readonly pickedPool = signal('');

  async pickPool(p: PoolSummary & { tvl: number; volume24h: number }): Promise<void> {
    this.checkBusy.set(true);
    try {
      await this.runPick(p, false);
    } catch (e: any) {
      this.checkMessage.set(e?.message ?? String(e));
    } finally {
      this.checkBusy.set(false);
    }
  }

  /** Runs the check on a pool from the list, logging which pool was suggested and which was picked. */
  private async runPick(p: PoolSummary & { tvl: number; volume24h: number }, auto: boolean): Promise<void> {
    this.pickedPool.set(p.address);
    const ranked = this.rankedChoices();
    const best = ranked.find((r) => r.badge === 'best');
    const me = ranked.find((r) => r.pool.address === p.address);
    await this.userCheck(p, { suggested: best?.pool.address, picked: p.address, auto, options: ranked.length, yieldPctDay: me?.yieldPctDay, status: me?.status });
  }

  /** Checks you start (typed, pasted, picked or re-checked) running now, start to finish. */
  readonly userChecks = signal(0);
  /** The pool your running check is for, shown while it runs. */
  readonly checkingName = signal('');

  /**
   * A check you started: shown in the Pool check panel, ahead of background (Ting / Smart LP) checks
   * in the API queues, and background checks wait for it. An alert about the same pool that comes in
   * meanwhile (or is waiting) shares this result instead of checking again.
   */
  private async userCheck(p: PoolSummary, pick?: PoolPickLog): Promise<EntryVerdict> {
    this.userChecks.update((n) => n + 1);
    this.checkingName.set(`${p.tokenX}-${p.tokenY}`);
    this.checkingPool.set(p.address);
    try {
      const mint = tokenMint(p);
      const held = this.hooks.heldMint(mint);
      let verdict: Promise<EntryVerdict> | undefined;
      const shared = this.hooks.share([p.address, ...(mint ? [mint] : [])], Date.now(), () => {
        verdict = this.runCheck(p, { pick });
        return verdict.then((v) => ({ pool: p.address, symbol: `${p.tokenX}-${p.tokenY}`, call: v.call, held }));
      });
      shared.result.catch(() => undefined);
      // A background check of this pool is already running: yours runs anyway and shows here (cached data).
      return await (verdict ?? this.runCheck(p, { pick }));
    } finally {
      this.userChecks.update((n) => n - 1);
      if (!this.userChecks()) this.checkingPool.set('');
    }
  }
  /** The pool your running check is for (its rows in the Pools card show "checking…"). */
  readonly checkingPool = signal('');

  async runCheck(p: PoolSummary, opts: { pick?: PoolPickLog; silent?: boolean; source?: 'ting' | 'smartlp'; ting?: TingStats; smart?: SmartLpSummary; heldTokenNewPool?: boolean; gmgnRetry?: boolean } = {}): Promise<EntryVerdict> {
    const now = Date.now();
    const depositSol = this.checkDepositSol > 0 ? this.checkDepositSol : 1;
    const mints = [p.tokenXMint, p.tokenYMint].filter((m) => m && this.tokenRisk.shouldCheck(m));
    const SOL = 'So11111111111111111111111111111111111111112';
    const solUsd = await this.hooks.solUsd();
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
    // Known LPs for Ting / Smart LP auto checks too (counts logged; display only, no effect on the call).
    if (opts.source) void this.knownLps.check(p.address, { auto: true });
    // The token's market price (Jupiter, else GeckoTerminal), to compare with the pool's own price.
    const marketP = mints[0] ? this.hooks.marketPrice(mints[0]) : Promise.resolve(undefined);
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
    // A pool picked from a token's list shows only while it's still the one picked (a click on another
    // pool while the suggested one runs wins, whichever finishes last).
    const shown = !opts.silent && !(opts.pick && opts.pick.picked !== this.pickedPool());
    const gen = shown ? ++this.checkGen : this.checkGen;
    if (shown) {
      // A newer check drops the older one's queued GMGN calls; its other lookups finish into the caches.
      if (this.checkTagShown && this.checkTagShown !== checkTag) this.tokenRisk.cancelGmgn(this.checkTagShown);
      this.checkTagShown = checkTag;
      this.checkResult.set(resultOf({ state: this.gmgnService.enabled ? 'skipped' : 'off' }, { holders: !!mints[0], st: this.st.enabled && !!mints[0] && notSkip(), gmgn: this.gmgnService.enabled && !!mints[0] && notSkip() }));
      this.hooks.showLog(p.address, tokenMint(p));
      this.checkBusy.set(false);
      this.checkFilling.set(true);
    }
    const current = () => shown && gen === this.checkGen;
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
          poolPick: opts.pick,
          suggestedRange: ranges?.hold,
          sanity: { solSide: sanity.solSide, tvlUsd: sanity.tvlUsd, gapPct: sanity.gapPct, level: sanity.level },
        }
      : { depositSol, bins: this.checkBins, shape: this.checkShape, binStep: p.binStep, baseFeePct: p.baseFeePct ?? pool?.baseFeePct, lpFeePct: pool?.lpFeePct, solUsd, mcap, source: opts.source, ting: opts.ting, smart: opts.smart, heldTokenNewPool: opts.heldTokenNewPool || undefined, poolPick: opts.pick, suggestedRange: ranges?.hold, sanity: { solSide: sanity.solSide, tvlUsd: sanity.tvlUsd, gapPct: sanity.gapPct, level: sanity.level } };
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
  readonly gmgnRetries = new Map<string, { p: PoolSummary; opts: { source?: 'ting' | 'smartlp'; ting?: TingStats; smart?: SmartLpSummary; heldTokenNewPool?: boolean }; at: number; tries: number }>();

  private queueGmgnRetry(p: PoolSummary, opts: { source?: 'ting' | 'smartlp'; ting?: TingStats; smart?: SmartLpSummary; heldTokenNewPool?: boolean; gmgnRetry?: boolean }, at: number): void {
    const prev = this.gmgnRetries.get(p.address);
    if (prev && prev.tries >= 3) return;
    this.gmgnRetries.set(p.address, { p, opts: { source: opts.source, ting: opts.ting, smart: opts.smart, heldTokenNewPool: opts.heldTokenNewPool }, at: prev?.at ?? at, tries: prev?.tries ?? 0 });
  }

  /** Every 30s: once GMGN isn't paused, redo the waiting checks (shown if it's the open one, logged either way). */
  private gmgnRetryBusy = false;

  async gmgnRetryTick(): Promise<void> {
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
}

/** Recent drift (last 30 minutes) as log price change per minute. */
function trendPerMin(pace: VolumePace): number {
  const pct = trendPctPerHour(pace.candles, 30);
  return pct === undefined ? 0 : Math.log(1 + pct / 100) / 60;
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

/** The nearer (higher) of chart support and a Fib/ATH level below, as an SL reference. */
function nearerSupport(levels: ChartLevels | undefined, fib: RefLevel | undefined): { supportRatio?: number; supportFrom?: string } {
  const chart = levels?.support ? { supportRatio: levels.support.price / levels.price, supportFrom: levels.support.from } : undefined;
  const f = fib ? { supportRatio: fib.ratio, supportFrom: fib.label } : undefined;
  if (chart && f) return chart.supportRatio >= f.supportRatio ? chart : f;
  return chart ?? f ?? {};
}
