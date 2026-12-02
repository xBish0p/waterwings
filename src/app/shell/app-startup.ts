import { DestroyRef, Injectable, effect, inject, untracked } from '@angular/core';
import { SettingsService } from '../settings.service';
import { PositionsStore } from '../positions.store';
import { MeteoraService } from '../meteora.service';
import { TokenRiskService } from '../token-risk.service';
import { CandlesService } from '../candles.service';
import { SolanaService } from '../solana.service';
import { KnownLpsService } from '../known-lps/known-lps.service';
import { PerfService, TAB_NAMES } from '../perf';
import { ChangesService } from '../changes/changes.service';
import { LpFlowService } from '../lp-flow/lp-flow.service';
import { JournalService } from '../journal.service';
import { TingService } from '../ting.service';
import { GmgnService } from '../gmgn.service';
import { StService } from '../st.service';
import { UsageStore } from '../usage.store';
import { RpcBudgetService } from '../rpc-budget.service';
import { RerangeService } from '../rerange.service';
import { RhythmService } from '../rhythm.service';
import { HoldersService } from '../holders.service';
import { TrackRecordStore } from '../track-record.store';
import { PoolCheckService } from '../pool-check.service';
import { WalletsStore } from '../wallets.store';
import { PositionsRefreshService } from '../positions-refresh.service';
import { UiPrefsStore } from '../ui-prefs.store';
import { AlertsStore } from '../alerts.store';
import { PersonalService } from '../personal.service';
import { IncomingAlertsService } from '../incoming-alerts.service';
import { ChecksFeedStore } from '../checks-feed.store';
import { PositionTpService } from '../position-tp.service';
import { CardsStore } from '../cards.store';
import { CheckActions } from '../check-actions.service';
import { SellOffWatch } from '../sell-off-watch.service';
import { cardSince } from '../position-card/card-clock';
import { holdingId } from '../cards';

const SOL = 'So11111111111111111111111111111111111111112';

/**
 * Starts the app: wires the stores to each other and starts every timer and effect, in the order
 * App's constructor did before the split (docs/component-plan.md, Notes; checked by app-startup.spec.ts).
 * App calls `start` from its constructor, so the effects are App's (they run with its change detection,
 * as before) and every timer is cleared when App is destroyed.
 *
 * Services are created in the order App injected them, so each is created when it was before (see
 * `created`).
 *
 * Order of `start`:
 *  1. The Pool check's hooks (SOL price, held tokens, the Ting dedupe, the check log, market prices).
 *  2. Effects: LP flow follows the pools you hold; the settings backup export; the re-check queue drain.
 *  3. The freeze recorder names slow render passes after the open tab.
 *  4. Positions (PositionsRefreshService.start): peak watch, refresh and live timers, refresh on coming
 *     back into view, the first refresh, the re-score on a new model. First, so peaks (and their
 *     one-time run migrations) load before the runs, and the give-back alarm reads PnL after them.
 *  5. Journal ping now, then the 30 s clock (clock tick + journal ping).
 *  6. The usage table's auto-refresh while Settings is open; the 10-minute usage log.
 *  7. Market rhythm now, then every 10 minutes.
 *  8. The Close alarm (5 s check, 1 s title flash); the sell-off watch (15 s).
 *  9. Re-range scoring now; GMGN retries (30 s); re-range scoring every 5 minutes.
 * 10. Ting and Smart LP alerts (10 s, and once the journal has loaded).
 * 11. The journal load; the Pools feed (past checks' marks once loaded, then every 10 minutes).
 * 12. Shape-switch scoring now, then every 10 minutes.
 * 13. New positions open or stay closed to match Expand all / Collapse all.
 */
@Injectable({ providedIn: 'root' })
export class AppStartup {
  /**
   * Every service App injected, created in App's order (some start timers or effects when created,
   * e.g. the theme, the freeze recorder, the changes poll); the fields below then reuse them.
   */
  private readonly created = [
    SettingsService, PositionsStore, MeteoraService, TokenRiskService, CandlesService, SolanaService, KnownLpsService,
    PerfService, ChangesService, LpFlowService, JournalService, TingService, GmgnService, StService, UsageStore,
    RpcBudgetService, RerangeService, RhythmService, HoldersService, TrackRecordStore, PoolCheckService, WalletsStore,
    PositionsRefreshService, UiPrefsStore, AlertsStore, PersonalService, IncomingAlertsService, ChecksFeedStore,
  ].map((s) => inject<unknown>(s));

  private readonly settings = inject(SettingsService);
  private readonly positions = inject(PositionsStore);
  private readonly perf = inject(PerfService);
  private readonly lpFlow = inject(LpFlowService);
  private readonly journal = inject(JournalService);
  private readonly usage = inject(UsageStore);
  private readonly rerange = inject(RerangeService);
  private readonly rhythm = inject(RhythmService);
  private readonly pc = inject(PoolCheckService);
  private readonly refresh = inject(PositionsRefreshService);
  private readonly uiPrefs = inject(UiPrefsStore);
  private readonly alerts = inject(AlertsStore);
  private readonly incoming = inject(IncomingAlertsService);
  private readonly feed = inject(ChecksFeedStore);
  // Took App's code; they start nothing when created.
  private readonly tp = inject(PositionTpService);
  private readonly cards = inject(CardsStore);
  private readonly checkActions = inject(CheckActions);
  private readonly sellOff = inject(SellOffWatch);

  /** Call once, from App's constructor (its injection context). */
  start(destroyRef: DestroyRef): void {
    // 1. What the Pool check needs from the rest of the app.
    this.pc.connect({
      solUsd: () => this.tp.solPrice.get(),
      heldMint: (mint) => this.incoming.heldMint(mint),
      share: (keys, now, start) => this.incoming.tingDedupe.run(keys, now, start),
      showLog: (pool, mint) => this.feed.showLog(pool, mint),
      marketPrice: (mint) => this.incoming.marketPrice(mint),
    });
    // 2. LP flow follows the pools you hold (one entry per pool).
    effect(() => {
      const pools = new Map(this.refresh.assessments().map((a) => [a.holding.poolAddress, { pool: a.holding.poolAddress, binStep: a.holding.binStep, solIsY: a.holding.tokenYMint === SOL }]));
      untracked(() => this.lpFlow.track([...pools.values()]));
    });
    this.settings.startExport();
    this.checkActions.startRecheckDrain();
    // 3. Freeze recorder: slow render passes are named after the open tab ("render Positions").
    this.perf.renderLabel = () => TAB_NAMES[untracked(this.uiPrefs.tab)] ?? 'app';
    destroyRef.onDestroy(() => (this.perf.renderLabel = () => 'app'));
    // 4. Positions (positions-refresh.service.ts; first, as before).
    this.refresh.start({ positionTps: (h, paces, pools) => this.tp.update(h, paces, pools), posModels: this.tp.posModels }, destroyRef);
    // 5. Theme and base colour are applied to <html> by UiPrefsStore. The clock and the journal ping.
    void this.usage.pingJournal();
    const clockTimer = setInterval(() => {
      this.positions.clock.set(Date.now());
      void this.usage.pingJournal();
    }, 30_000);
    // 6. The usage table: at once when Settings opens, then every 10 s while it's open and visible.
    this.usage.startAutoRefresh(() => this.uiPrefs.tab() === 'settings');
    // Every 10 minutes, the last 10 whole minutes of outside calls go to the journal (counts only).
    const usageLogTimer = setInterval(() => this.usage.logRecentUsage(), 10 * 60_000);
    destroyRef.onDestroy(() => clearInterval(usageLogTimer));
    // Ctrl+Shift+H (privacy mode) is handled by UiPrefsStore.
    // 7. Market volume rhythm: rebuilt hourly (refresh is a no-op while the cached curve is fresh).
    this.rhythm.refresh().catch(() => undefined);
    const rhythmTimer = setInterval(() => this.rhythm.refresh().catch(() => undefined), 10 * 60_000);
    destroyRef.onDestroy(() => clearInterval(rhythmTimer));
    // 8. Close alarm: siren repeats, and the tab title and icon flash while one is unacknowledged (alerts.store.ts).
    this.alerts.start(
      {
        titleCards: () => this.refresh.assessments().map((a) => ({ rowId: holdingId(a.holding), pair: `${a.holding.tokenX}-${a.holding.tokenY}`, verdict: a.verdict })),
        stopCards: () => this.refresh.assessments().map((a) => ({ rowId: holdingId(a.holding), pair: `${a.holding.tokenX}-${a.holding.tokenY}`, since: cardSince(a.holding)?.since, pct: this.positions.heldPct(a) })),
        openCard: (rowId) => this.cards.openCard(rowId),
      },
      destroyRef,
    );
    // Cluster / sniper sell-off watch: one pass every 15s (sell-off-watch.service.ts).
    this.sellOff.start(destroyRef);
    // 9. Re-range or wait: score logged suggestions once their 1h / 4h have passed.
    void this.rerange.score();
    const gmgnRetryTimer = setInterval(() => void this.pc.gmgnRetryTick(), 30_000);
    destroyRef.onDestroy(() => clearInterval(gmgnRetryTimer));
    const rerangeTimer = setInterval(() => void this.rerange.score(), 5 * 60_000);
    destroyRef.onDestroy(() => clearInterval(rerangeTimer));
    // 10. Ting and Smart LP alerts: the reader polled every 10 s, and once the journal has loaded (incoming-alerts.service.ts).
    this.incoming.start(destroyRef);
    destroyRef.onDestroy(() => clearInterval(clockTimer));
    // 11. Past checks' marks: scored once the journal loads, then every 10 minutes; the Pools feed reads the
    // alert queue, Ting results, held pools and the sell-off watch from here (checks-feed.store.ts).
    this.journal.load();
    this.feed.start(
      {
        tingResults: () => this.incoming.tingResults(),
        tingPending: () => this.incoming.tingPending(),
        bgQueued: () => this.incoming.bgQueued(),
        held: () => this.incoming.heldList(),
        exitsOf: (mint) => this.sellOff.exitsOf(mint),
        alertName: (al) => this.incoming.alertName(al),
      },
      destroyRef,
    );
    // 12. Logged shape-switch suggestions, scored 4h later on real candles.
    this.pc.scoreShapes().catch(() => undefined);
    const shapeTimer = setInterval(() => this.pc.scoreShapes().catch(() => undefined), 10 * 60_000);
    destroyRef.onDestroy(() => clearInterval(shapeTimer));
    // 13. New positions open or closed to match Expand all / Collapse all.
    this.cards.startOpeningNew();
  }
}
