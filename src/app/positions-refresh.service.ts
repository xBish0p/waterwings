import { DestroyRef, Injectable, effect, inject, signal, untracked } from '@angular/core';
import { Assessment, PoolHolding, TrackedWallet, VolumePace, Verdict } from './models';
import { SettingsService } from './settings.service';
import { MeteoraService } from './meteora.service';
import { CandlesService, LongHistory, meteoraOhlcv } from './candles.service';
import { TokenRiskService } from './token-risk.service';
import { ResolvedAddress, SolanaService } from './solana.service';
import { HoldersService } from './holders.service';
import { RhythmService } from './rhythm.service';
import { JournalService } from './journal.service';
import { PersonalService } from './personal.service';
import { StService } from './st.service';
import { HorizonService } from './horizon.service';
import { PerfService } from './perf';
import { PositionsStore } from './positions.store';
import { WalletsStore } from './wallets.store';
import { AlertsStore } from './alerts.store';
import { assess } from './advisor';
import { tierFor } from './tier';
import { tokenMint } from './links';
import { MIN_HISTORY_MIN, historyMinutes } from './poolcheck';
import { PRIORITY_HELD } from './rate-gate';
import { GMGN_HELD } from './gmgn';
import { withNormal } from './rhythm';
import { cardKeys, holdingId, numberCards, runChains, splitHolding } from './cards';
import { PnlRead, guardPnl } from './pnl-guard';
import { PeakState, gaveBack, updatePeak } from './giveback';
import { postJson } from './http';
import { Bar, volumePerMin } from './entry-volume';
import { REBALANCE_GAP_S } from './personal';
import { mergeRunStart } from './run-start';
import { HorizonRead, LiveCall, alertFor, horizonCall, liveCall, livePaceRatio, volumeTrend } from './monitor';
import { bandFor } from './horizon';
import { fastDrop, tokenPriceCandles, widthOf } from './fastdrop';
import { PosModel } from './learn';

/** While the tab is hidden: positions refresh every 3 minutes, live volume and sell-off watch every minute. */
export const HIDDEN_REFRESH_MS = 3 * 60_000;
export const HIDDEN_LIVE_MS = 60_000;

const SOL = 'So11111111111111111111111111111111111111112';

/** What the refresh is handed by AppStartup: the position TP pass (PositionTpService; it shares the SOL price and shape log with the Pool check). */
export interface RefreshHost {
  positionTps(holdings: Assessment['holding'][], paces: Map<string, VolumePace | undefined>, pools: Map<string, Assessment['pool'] | undefined>): Promise<void>;
  /** Filled by the TP pass, journaled with the predictions. */
  posModels: Map<string, PosModel>;
}

/**
 * The open-positions refresh: wallets → holdings → cards → verdicts, the HawkFi runs and card keys behind
 * them, peaks and the give-back alarm, and the fast volume / sliding horizon pass. The per-card figures
 * it writes live in PositionsStore; wallet errors and counts in WalletsStore; alerts go out through AlertsStore.
 *
 * Order (docs/component-plan.md, Notes): this service injects PositionsStore, so the peaks (and their
 * one-time migrations, which clear the stored runs) load before the runs below. `start()` is called at
 * the top of AppStartup's `start` (from App's constructor) and creates the peak watch and the timers there.
 */
@Injectable({ providedIn: 'root' })
export class PositionsRefreshService {
  private readonly settings = inject(SettingsService);
  private readonly positions = inject(PositionsStore);
  private readonly wallets = inject(WalletsStore);
  private readonly alerts = inject(AlertsStore);
  private readonly perf = inject(PerfService);
  private readonly meteora = inject(MeteoraService);
  private readonly candles = inject(CandlesService);
  private readonly tokenRisk = inject(TokenRiskService);
  private readonly solana = inject(SolanaService);
  private readonly holders = inject(HoldersService);
  private readonly rhythm = inject(RhythmService);
  private readonly journal = inject(JournalService);
  private readonly personal = inject(PersonalService);
  private readonly st = inject(StService);
  private readonly horizon = inject(HorizonService);

  private host: RefreshHost = { positionTps: async () => undefined, posModels: new Map() };

  readonly loading = signal(false);
  readonly lastRun = signal<Date | null>(null);
  readonly assessments = signal<Assessment[]>([]);

  private readonly stSeen = new Set<string>();
  private readonly lastPaces = new Map<string, { pace: VolumePace; at: number }>();
  private readonly lastPools = new Map<string, { pool: NonNullable<Assessment['pool']>; at: number }>();

  private previousVerdicts = new Map<string, Verdict>();
  /** When each repeating job last ran, for the slower pace while the tab is hidden. */
  private readonly lastRunAt = new Map<string, number>();
  /**
   * Whether a repeating job should run now: always while the tab is visible; while it's hidden,
   * only every `hiddenMs` (fewer API calls when you're elsewhere; fast drops still checked).
   */
  whenDue(job: string, hiddenMs: number): boolean {
    const now = Date.now();
    if (document.hidden && now - (this.lastRunAt.get(job) ?? 0) < hiddenMs) return false;
    this.lastRunAt.set(job, now);
    return true;
  }

  /**
   * Starts the peak watch, the refresh and live timers, the refresh on coming back into view, the first
   * refresh and the re-score on a new model, in that order. Called by AppStartup from App's constructor
   * (its injection context), so the effects belong to App as before.
   */
  start(host: RefreshHost, destroyRef: DestroyRef): void {
    this.host = host;
    this.watchPeaks();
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
    // Back in view after a slower spell: refresh at once.
    const onVisible = () => {
      if (document.hidden || !this.settings.wallets().length) return;
      if (Date.now() - (this.lastRunAt.get('analyze') ?? 0) > 30_000) void this.analyze();
      if (Date.now() - (this.lastRunAt.get('live') ?? 0) > 15_000) void this.liveTick();
    };
    document.addEventListener('visibilitychange', onVisible);
    destroyRef.onDestroy(() => document.removeEventListener('visibilitychange', onVisible));
    destroyRef.onDestroy(() => {
      clearInterval(timer);
      clearInterval(liveTimer);
    });
    // Check straight away on page load (and after a dev-server reload) when wallets are saved.
    if (this.settings.wallets().length) setTimeout(() => this.analyze(), 0);
    // Re-score open positions when the learned model changes (first activation, retrain, reset).
    effect(() => {
      this.journal.activeModel();
      this.journal.activeModel15();
      untracked(() => this.reassess());
    });
  }

  /** Refresh of every position (timed by the freeze recorder). */
  analyze(): Promise<void> {
    return this.perf.measureAsync('refresh (async)', () => this.analyzeInner());
  }
  private async analyzeInner(): Promise<void> {
    const wallets = this.settings.wallets();
    if (!wallets.length || this.loading()) return;
    this.loading.set(true);
    this.wallets.walletErrors.set([]);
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
      this.wallets.resolved.set(new Map(wallets.map((w, i) => [w.address, resolved[i]] as const)));
      const ownerFirstSeen = new Map<string, number>();
      resolved.forEach((r, i) => ownerFirstSeen.has(r.owner) || ownerFirstSeen.set(r.owner, i));
      this.wallets.duplicates.set(new Set(wallets.filter((_, i) => ownerFirstSeen.get(resolved[i].owner) !== i).map((w) => w.address)));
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
      this.wallets.walletCounts.set(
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
        this.wallets.walletErrors.update((e) => [...e, { wallet: wallets[i], message: r.reason?.message ?? String(r.reason) }]);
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
      // Manual cards: a PnL jump the money doesn't back up waits a refresh for confirmation (pnl-guard.ts).
      const holdings = numberCards(aged).map((h) => this.guardManualPnl(h));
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
          const established = tierFor([h.tokenXMint, h.tokenYMint].map((m) => risks.get(m)), now, this.settings.thresholds()) === 'established';
          if (established) {
            const est = await this.candles.establishedPace(addr, now, PRIORITY_HELD).catch(() => undefined);
            if (est) paces.set(addr, est);
          }
          const mint = tokenMint(h);
          if (historyMinutes(paces.get(addr)) < MIN_HISTORY_MIN && mint) {
            const borrowed = await this.candles.tokenMainPace(mint, pools.get(addr)?.tvl, now, established, PRIORITY_HELD).catch(() => undefined);
            if (borrowed && historyMinutes(borrowed) >= MIN_HISTORY_MIN) paces.set(addr, borrowed);
          }
        }),
      );

      this.raw = { holdings, pools, risks, paces, longs };
      this.reassess(now);
      this.lastRun.set(new Date(now));
      this.logHeartbeat(now, holdings.length);
      const tpPass = this.host.positionTps(holdings, paces, pools).catch(() => undefined);
      this.liveTick().catch(() => undefined);
      // Journal the outlooks and score earlier ones in the background; never blocks the check.
      const snapshot = this.assessments();
      tpPass
        .then(() => this.journal.recordPredictions(snapshot, now, undefined, this.host.posModels))
        .then(() => this.journal.scoreDue(snapshot, now, this.settings.thresholds().recoverPct))
        .catch(() => undefined);
    } finally {
      this.loading.set(false);
    }
  }

  /** The last fetched data, re-assessed on a threshold or model change (the TP pass and the sell-off watch read it too). */
  raw?: {
    holdings: Assessment['holding'][];
    pools: Map<string, Assessment['pool']>;
    risks: Map<string, Assessment['risks'][number]>;
    paces: Map<string, VolumePace | undefined>;
    longs: Map<string, LongHistory | undefined>;
  };

  /** Re-applies criteria to the last fetched data, e.g. after a threshold change. */
  reassess(now = Date.now()): void {
    this.perf.measure('cards re-assess', () => this.reassessInner(now));
  }
  private reassessInner(now: number): void {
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
        const hz = t.horizonAlerts ? this.positions.hzByRow().get(holdingId(h)) : undefined;
        return assess(h, pools.get(h.poolAddress), tokenRisks, t, oldest, now, pace, this.journal.activeModel(), long, this.journal.activeModel15(), undefined, this.rhythm.rhythm()?.nowVsNormal, hz);
      }),
    );
    this.notifyNewCloses();
  }

  /** Browser notification when a position newly turns Close. */
  private notifyNewCloses(): void {
    const next = new Map(this.assessments().map((a) => [this.positions.rowId(a), a.verdict] as const));
    for (const a of this.assessments()) {
      const before = this.previousVerdicts.get(this.positions.rowId(a));
      if (a.verdict === 'Close' && before && before !== 'Close') {
        this.alerts.notify(this.positions.rowId(a), 'close', `Close ${a.holding.tokenX}-${a.holding.tokenY}`, a.reasons.find((r) => r.level === 'Close')?.text ?? '');
      }
      if (before && before !== a.verdict && (a.verdict === 'Close' || a.verdict === 'Watch')) this.stEvent(a);
    }
    this.previousVerdicts = next;
  }

  // ---- Position age

  /**
   * Run starts and the holdings seen on the last refresh (a run continues while it's still held),
   * kept in this browser so a reload within 15 minutes doesn't lose them.
   */
  private readonly runsKey = 'lp-close-advisor-runs';
  private readonly runStarts = new Map<string, number>(this.loadRuns().starts);
  /** The open position each run's start was traced from (this session). */
  private readonly runStartHead = new Map<string, string>();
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
  /** Each manual card's last shown PnL, and a suspicious read waiting for the next refresh to confirm it. */
  private readonly pnlShown = new Map<string, { read: PnlRead; fields: Pick<PoolHolding, 'pnlUsd' | 'pnlPct' | 'pnlSol' | 'pnlSolPct'> }>();
  private readonly pnlPending = new Map<string, PnlRead>();
  private guardManualPnl(h: PoolHolding): PoolHolding {
    if (!h.pnlReliable || h.wallet.hawkfi) return h;
    const key = holdingId(h);
    const next: PnlRead = { pct: h.pnlSolPct ?? h.pnlPct, valueUsd: h.balancesUsd, depositUsd: h.totalDepositUsd };
    const prev = this.pnlShown.get(key);
    const g = guardPnl(prev?.read, next, this.pnlPending.get(key));
    if (g.use === 'prev' && prev) {
      this.pnlPending.set(key, g.pending!);
      return { ...h, ...prev.fields };
    }
    this.pnlPending.delete(key);
    this.pnlShown.set(key, { read: next, fields: { pnlUsd: h.pnlUsd, pnlPct: h.pnlPct, pnlSol: h.pnlSol, pnlSolPct: h.pnlSolPct } });
    return h;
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

  // ---- Your record: peaks and the give-back alarm, the position log

  /** On every refresh: new peaks, and the give-back alarm once a peak has been given back. */
  private watchPeaks(): void {
    effect(() => {
      const as = this.assessments();
      const t = this.settings.thresholds();
      const now = Date.now();
      untracked(() => {
        const prev = this.positions.peaks();
        // Positions not in this refresh keep their peak (the list is empty while the app starts); a position
        // not seen for 3 days is dropped.
        const next = new Map<string, PeakState>([...prev].filter(([, s]) => now - (s.seenAt ?? s.peakAt) < 3 * 86_400_000));
        for (const a of as) {
          const id = this.positions.rowId(a);
          const pct = this.positions.heldPct(a);
          if (pct === undefined) continue;
          // A HawkFi run's start is traced after the first refresh: until then its open time isn't the
          // run's start, and a start that seems to move later would start the peak over (NIO and Elysion
          // lost theirs on the reload after the 10 s rule). Wait for the traced start.
          const hawk = a.holding.wallet.hawkfi || !a.holding.pnlReliable;
          if (hawk && a.holding.runStart === undefined) continue;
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
            this.alerts.notify(id, 'close', `Give-back: ${pair}`, `Peak +${s.peak.toFixed(0)}%, now ${pct >= 0 ? '+' : ''}${pct.toFixed(0)}%: ${pct <= 0 ? 'all of the peak given back' : Math.round((1 - pct / s.peak) * 100) + '% of the peak given back'} (fees in).`);
          }
          next.set(id, { ...s, seenAt: now });
          this.logPosition(a, id, pct, s, now);
        }
        this.positions.peaks.set(next);
        try {
          localStorage.setItem('lp-close-advisor-peaks', JSON.stringify([...next]));
        } catch {}
      });
    });
  }

  /** Last logged snapshot per position: log again on a change or every 5 minutes. */
  private readonly loggedAt = new Map<string, { t: number; sig: string }>();
  private logPosition(a: Assessment, id: string, pct: number, s: PeakState, now: number): void {
    const pn = this.positions.cardPnl(a);
    const live = this.positions.liveByRow().get(id)?.level;
    const tp = this.positions.tpByRow().get(id)?.tp?.tpGainPct;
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

  /**
   * A heartbeat in the position log after each clean refresh (every wallet read), at most every 5 minutes:
   * a position missing after it has closed, which the daily rate (server/daily-rate.mjs) needs to tell from
   * the app being off. Skipped after a wallet error, so a failed read never looks like a close.
   */
  private heartbeatAt = 0;
  private logHeartbeat(now: number, open: number): void {
    if (this.wallets.walletErrors().length || now - this.heartbeatAt < 5 * 60_000) return;
    this.heartbeatAt = now;
    void postJson(`${location.origin}/api/journal/position-log`, { id: `heartbeat:${now}`, t: now, heartbeat: true, open }).catch(() => undefined);
  }

  /** Meteora 5-minute bars: entry once per run, now at most every 5 minutes per pool. */
  private async updateEntryVolumes(holdings: Assessment['holding'][]): Promise<void> {
    const next = new Map(this.positions.entryVol());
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
    this.positions.entryVol.set(next);
    try {
      localStorage.setItem('lp-close-advisor-entry-volume', JSON.stringify([...next]));
    } catch {}
  }

  private async updateRuns(holdings: Assessment['holding'][], resolved: ResolvedAddress[], wallets: TrackedWallet[]): Promise<void> {
    void this.updateEntryVolumes(holdings);
    // Keep the realised part of HawkFi runs current for the "your stop" line.
    const byPool = new Map<string, { wallet: TrackedWallet; pool: string; positions: string[]; depositUsd: number }>();
    for (const h of holdings.filter((h) => h.wallet.hawkfi || !h.pnlReliable)) {
      const g = byPool.get(`${h.wallet.address}:${h.poolAddress}`) ?? { wallet: h.wallet, pool: h.poolAddress, positions: [], depositUsd: 0 };
      g.positions.push(...h.positions);
      g.depositUsd += h.totalDepositUsd;
      byPool.set(`${h.wallet.address}:${h.poolAddress}`, g);
    }
    void this.personal.refreshHeld([...byPool.values()]);
    let changed = false;
    for (const h of holdings) {
      if (!(h.wallet.hawkfi || !h.pnlReliable) || !h.positions.length) continue;
      const owner = resolved[wallets.findIndex((w) => w.address === h.wallet.address)]?.owner ?? h.wallet.address;
      // A run's start doesn't change while its open position is the same one: traced again only after a rebalance.
      const traced = this.runStartHead.get(holdingId(h));
      if (traced === h.positions[0] && this.runStarts.has(holdingId(h))) continue;
      let pos = h.positions[0];
      // The run's start from its verified chain (personal.service: positions linked by one transaction or
      // block, never by timing alone). Until the run reader has it, the card waits (its peak too).
      const run = this.personal.runs().get(pos);
      if (run?.start === undefined) continue;
      let start: number | undefined = run.start;
      // Only a run older than the 100 newest positions read is walked back further, through the RPC.
      let opened: number | undefined;
      if (run.offEnd && run.oldest) {
        pos = run.oldest;
        opened = run.start;
      }
      for (let step = 0; step < 40 && opened; step++) {
        const prev = await this.solana.previousPosition(owner, h.poolAddress, pos, opened, async (a) => (await this.meteora.positionOpened(a)).pool, REBALANCE_GAP_S);
        // undefined: the lookup failed (tried again next refresh); null: no earlier position.
        if (!prev) break;
        const prevOpened = (await this.meteora.positionOpened(prev)).openedAt;
        if (!prevOpened) break;
        pos = prev;
        opened = prevOpened;
        start = prevOpened;
      }
      const key = holdingId(h);
      if (!opened) this.runStartHead.set(key, h.positions[0]);
      // A verified start stands as it is; one traced back through the RPC keeps the earliest found so far
      // (a failed lookup can come up short, which mustn't reset the age to 0m).
      const merged = run.offEnd ? mergeRunStart(this.runStarts.get(key), start, this.heldLast.has(key)) : start;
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

  /** Fast-drop alerts sent, with the price each drop started from (to say when it's been won back). */
  private readonly dropAlerts = new Map<string, { fromPrice: number; t: number }>();
  private liveBusy = false;

  /**
   * Refreshes volume for each open position (one pool at a time, cached for 10s), updates the live
   * call and raises alerts when it changes. Uses only candle data; the full check keeps its own pace.
   */
  liveTick(): Promise<void> {
    return this.perf.measureAsync('live volume pass (async)', () => this.liveTickInner());
  }
  private async liveTickInner(): Promise<void> {
    if (this.liveBusy || !this.assessments().length) return;
    this.liveBusy = true;
    try {
      const t = this.settings.thresholds();
      const next = new Map(this.positions.liveByRow());
      for (const a of this.assessments()) {
        const id = this.positions.rowId(a);
        const pace = await this.candles.quickPace(a.holding.poolAddress, Date.now(), PRIORITY_HELD);
        const ratio = livePaceRatio(pace);
        const fixed = liveCall(a, ratio, volumeTrend(pace), t);
        // Sliding horizon: read every refresh (shown on the card and logged), used for alerts when on.
        const waiting = this.positions.waitingRows().has(id);
        const band = bandFor(this.positions.heldMin(a), this.outOfRangeMin(a), waiting);
        const hr = await this.horizon.read(a.holding.poolAddress, band, pace, this.hzState.get(id), waiting);
        this.hzState.set(id, { streak: hr.quietStreak, barT: hr.barT });
        this.positions.hzByRow.update((m) => new Map(m).set(id, { ...hr, at: Date.now() }));
        const sliding = horizonCall(a, hr);
        this.logLive(a, id, fixed, sliding, hr);
        const call = t.horizonAlerts ? sliding : fixed;
        const alert = alertFor(`${a.holding.tokenX}-${a.holding.tokenY}`, next.get(id), call);
        if (alert) {
          this.alerts.notify(id, alert.kind, alert.title, alert.body);
          this.stEvent(a);
        }
        next.set(id, { ...call, at: Date.now() });
        this.positions.liveByRow.set(new Map(next));
        // Fast drop vs the range: shown and alerted (Close / Close soon), not part of the verdict yet.
        const solIsX = a.holding.tokenXMint === SOL;
        const fd = pace && !pace.fromCacheAt ? fastDrop(tokenPriceCandles(pace.candles, solIsX), widthOf(this.positions.tpByRow().get(id)?.range), Date.now() / 1000) : undefined;
        // An earlier fast-drop alert: once price is back above where that drop started, say so.
        const alerted = this.dropAlerts.get(id);
        if (alerted && fd?.nowPrice !== undefined && fd.nowPrice >= alerted.fromPrice) {
          this.dropAlerts.delete(id);
          this.alerts.pushAlert(id, Date.now(), 'returning', `Price recovered: ${a.holding.tokenX}-${a.holding.tokenY}`, `Back above where the fast drop ${this.positions.age(alerted.t)} ago started; that warning no longer applies.`);
        } else if (alerted && Date.now() - alerted.t > 60 * 60_000) this.dropAlerts.delete(id);
        this.positions.liveDrop.update((m) => {
          const n = new Map(m);
          if (fd && fd.level !== 'none') n.set(id, fd);
          else n.delete(id);
          return n;
        });
        if (fd && (fd.level === 'close' || fd.level === 'close-soon')) {
          if (fd.fromPrice) this.dropAlerts.set(id, { fromPrice: fd.fromPrice, t: Date.now() });
          this.alerts.notify(`${id}|fastdrop`, fd.level, `Fast drop: ${a.holding.tokenX}-${a.holding.tokenY}`, `${fd.text}.`);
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
  stEvent(a: Assessment): void {
    const mint = tokenMint(a.holding);
    if (mint && this.st.enabled) void this.st.fetch(mint, 'event');
  }

  // ---- Sliding horizon (horizon.ts, drift.ts, indicators.ts) --------------------------------

  private readonly hzState = new Map<string, { streak: number; barT?: number }>();
  toggleWaiting(id: string): void {
    const n = new Set(this.positions.waitingRows());
    if (n.has(id)) n.delete(id);
    else n.add(id);
    this.positions.waitingRows.set(n);
    this.hzState.delete(id);
    try {
      localStorage.setItem(this.positions.waitingKey, JSON.stringify([...n]));
    } catch {}
  }
  /** Minutes the whole holding has been out of range (0 when any position is in range). */
  private outOfRangeMin(a: Assessment): number {
    const h = a.holding;
    if (!h.positions.length || h.positionsOutOfRange.length < h.positions.length) return 0;
    const since = this.settings.outOfRangeSince();
    const seen = h.positionsOutOfRange.map((p) => since[p]).filter((x): x is number => x !== undefined);
    return seen.length ? (Date.now() - Math.min(...seen)) / 60_000 : 0;
  }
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
}
