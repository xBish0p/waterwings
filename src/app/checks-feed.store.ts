import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { SettingsService } from './settings.service';
import { JournalService } from './journal.service';
import { TingAlert, TingService } from './ting.service';
import { PerfService } from './perf';
import { PositionsStore } from './positions.store';
import { TingResult } from './ting-queue';
import { TingStats, tingName } from './ting-fields';
import { CheckOrigin, FEED_AGES, FeedAge, FeedFilter, SourceTally, feedAgeOf, withSkips, withinAge, TimelineItem, foldAlerts, groupByToken, keepRow, nowOrder, oneSkipPerToken, plainSkip, sourceTally, timeline, timelineSummary } from './pools-feed';
import { RecentRow, checkLog, isOpenCall, outcomesOf, recentRows, tingFor } from './check-log';
import { Outcome, Prediction } from './learn';
import { CheckPlan, callLabel, shortCall, Mark, Replay, markHold, markVerdict, replayCheck, replayLine, usdShort } from './poolcheck';
import { checkPoolLink, poolLink, worthOpening } from './links';
import { meteoraOhlcv } from './candles.service';
import { GROUP_LABEL, GroupKind } from './exitwatch';
import { poolLabel } from './format';

/** Pinned pools, pools hidden up to a time, and single check rows removed from the Pools card. */
export interface CheckPrefs {
  pinned: string[];
  hidden: Record<string, number>;
  /** Single check rows removed from the Pools card. */
  hiddenIds?: string[];
}

/**
 * What the feed reads from the rest of the page: the alert queue and Ting results (the Ting section),
 * the pools and tokens you hold, the sell-off watch and how an alert is named. AppStartup wires it in `start`.
 */
export interface FeedSource {
  /** What each processed alert turned into. */
  tingResults: () => Map<number, TingResult>;
  /** Alerts whose check is running now. */
  tingPending: () => Set<number>;
  /** Alerts waiting their turn for a check. */
  bgQueued: () => Set<number>;
  /** Your holdings' pools and token mints. */
  held: () => { pool: string; mint?: string }[];
  /** A token's watched groups (sell-off watch). */
  exitsOf: (mint: string | undefined) => { kind: GroupKind; level: string }[];
  /** An alert's name in the sidebar. */
  alertName: (al: TingAlert) => { name: string };
}

const NO_SOURCE: FeedSource = {
  tingResults: () => new Map(),
  tingPending: () => new Set(),
  bgQueued: () => new Set(),
  held: () => [],
  exitsOf: () => [],
  alertName: (al) => ({ name: tingName(al.text).name }),
};

/** One row of the Pools sidebar: a token's newest check, how many there were, and an earlier Open. */
export type FeedRow = RecentRow & { n: number; openP?: Prediction; skip: boolean; sources?: SourceTally; lastAt?: number };

const PREFS_KEY = 'lp-close-advisor-checks';
const SEEN_OPENS_KEY = 'lp-close-advisor-seen-opens';
const FEED_AGE_KEY = 'lp-close-advisor-feed-age';

/**
 * The Pools card and recent checks: one row per token with its alerts folded in, the filters, Missed
 * Opens, the queue line, timelines, marks from replays, pins and remove/undo, and the check log under
 * the Pool check, and the folded rail's badges. The sidebar, its rows and the search box read it
 * directly; running and opening checks are PoolCheckService's and CheckActions'.
 */
@Injectable({ providedIn: 'root' })
export class ChecksFeedStore {
  private readonly settings = inject(SettingsService);
  private readonly journal = inject(JournalService);
  private readonly ting = inject(TingService);
  private readonly perf = inject(PerfService);
  private readonly positions = inject(PositionsStore);
  private readonly clock = this.positions.clock;

  private readonly src = signal<FeedSource>(NO_SOURCE);

  /**
   * Wires the page's parts the feed reads, then scores past checks once the journal has loaded and
   * every 10 minutes after (a check needs 10+ minutes of candles anyway).
   */
  start(source: FeedSource, destroyRef: DestroyRef): void {
    this.src.set(source);
    this.journal.load().then(() => this.refreshReplays(true)).catch(() => undefined);
    const replayTimer = setInterval(() => void this.refreshReplays(true), 10 * 60_000);
    destroyRef.onDestroy(() => clearInterval(replayTimer));
  }

  // ---- Pools card: one row per check, alerts folded in, pending alerts in the Now strip (pools-feed.ts)

  /** Every alert as the Pools card sees it (Ting, LP Army calls, Smart LP). */
  readonly feedAlerts = computed(() => {
    const s = this.ting.status();
    return [...s.alerts, ...(s.smartLp?.alerts ?? [])].map((al) => {
      const tn = this.src().alertName(al);
      return { id: al.id, t: al.t, source: al.source === 'smartlp' ? ('smartlp' as const) : tingName(al.text).call ? ('call' as const) : ('ting' as const), name: tn.name, raw: al };
    });
  });
  private readonly feed = computed(() => this.perf.measure('alert folding', () =>
    foldAlerts(
      this.recentChecks().map((r) => ({ id: r.latest.id, t: r.latest.t, pool: r.latest.pool, mint: r.latest.mint })),
      this.feedAlerts(),
      this.src().tingResults(),
      this.src().tingPending(),
      this.src().bgQueued(),
      this.settings.thresholds().alertMaxAgeMin > 0 ? this.clock() - this.settings.thresholds().alertMaxAgeMin * 60_000 : undefined,
    )),
  );
  /** Alerts folded into each check row (they started it, or reused its result). */
  readonly foldedOf = (checkId: string) => this.feed().byCheck.get(checkId) ?? [];
  /** The Now strip: your running check first, then alerts without a check yet. */
  readonly nowLines = computed(() => nowOrder(this.feed().pending));
  /** Alert checks running, waiting or retrying (the folded rail's amber badge; never-checked alerts aren't counted). */
  readonly activeChecks = computed(() => this.nowLines().filter((l) => l.state === 'running' || l.state === 'waiting' || l.state === 'retrying').length);
  /** Open calls from Pool checks in the last 30 minutes (the folded rail's green badge). */
  readonly newOpens = computed(() => {
    const since = this.clock() - 30 * 60_000;
    return this.journal.checkRows().filter((p) => p.t >= since && isOpenCall(p)).length;
  });
  readonly nowOpen = signal(false);
  readonly feedFilter = signal<FeedFilter>('all');
  readonly feedFilters: { id: FeedFilter; label: string }[] = [
    { id: 'all', label: 'All' },
    { id: 'alerts', label: 'Alerts' },
    { id: 'opens', label: 'Opens' },
    { id: 'mine', label: 'Mine' },
  ];
  /** How far back the list reaches (1d, 3d, 7d or All; 3d by default), remembered in the browser. */
  readonly feedAges = FEED_AGES;
  readonly feedAge = signal<FeedAge>(this.loadFeedAge());
  setFeedAge(age: FeedAge): void {
    this.feedAge.set(age);
    try {
      localStorage.setItem(FEED_AGE_KEY, age);
    } catch {
      // Storage unavailable: the choice lasts for this session.
    }
  }
  private loadFeedAge(): FeedAge {
    try {
      return feedAgeOf(localStorage.getItem(FEED_AGE_KEY));
    } catch {
      return feedAgeOf(undefined);
    }
  }
  /** Rows for the filter, plus (under All) the plain skips taken out of the list, for the "N skipped" row. */
  private readonly feedSplit = computed(() => this.perf.measure('pools list', () => {
    const f = this.feedFilter();
    const held = this.src().held();
    const heldPools = new Set(held.map((h) => h.pool));
    const heldMints = new Set(held.map((h) => h.mint).filter((m) => !!m));
    // Newest first, pinned or not: pinning shows a filled star and the row stays where it is.
    const rows = [...this.recentChecks()].sort((a, b) => b.latest.t - a.latest.t).map((r) => {
      const p = r.latest;
      const folded = this.foldedOf(p.id);
      // Warnings that keep a skip in view: rug risk and sell-offs (price-data notes don't).
      const rug = p.snapshot?.r?.rug?.level;
      const warning = this.src().exitsOf(p.mint).some((x) => x.level === 'close' || x.level === 'watch') || rug === 'High' || rug === 'Elevated';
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
    const hours = this.settings.thresholds().multiSourceHours;
    const groups = groupByToken(kept, (x) => tokenOf(x.r.latest), (x) => x.keep.open).map((g) => ({
      ...g.row.r,
      n: g.all.length,
      openP: g.open?.r.latest,
      skip: g.all.every((x) => x.keep.skip),
      // A pin on any of the token's pools keeps the token inside the age window.
      anyPinned: g.all.some((x) => x.keep.pinned),
      // Which sources flagged this token (Ting, LP Army, Smart LP, you), and how many different ones lately.
      sources: sourceTally(this.timelineSources(g.row.r.latest), this.clock(), hours * 3_600_000),
    }))
      // Latest alert or check: an alert that shares a recent check still brings its token to the top.
      .map((g) => ({ ...g, lastAt: Math.max(g.latest.t, g.sources.items[0]?.t ?? 0) }))
      .sort((a, b) => b.lastAt - a.lastAt);
    // The age window, on the token's latest check or alert; pinned rows always stay.
    const age = this.feedAge();
    const now = this.clock();
    const inAge = groups.filter((g) => withinAge(g.lastAt, now, age, g.anyPinned));
    const older = groups.length - inAge.length;
    if (f !== 'all') return { rows: inAge, skipped: [] as typeof groups, older };
    return { rows: inAge.filter((g) => !g.skip), skipped: inAge.filter((g) => g.skip), older };
  }));
  readonly feedRows = computed(() => this.feedSplit().rows);
  readonly skippedRows = computed(() => this.feedSplit().skipped);
  /** The rows on screen: with the skipped rows opened, they sit in time order among the rest. */
  readonly listRows = computed(() => (this.skipsOpen() ? withSkips(this.feedRows(), this.skippedRows()) : this.feedRows()));
  /** Tokens left out by the age window (named in the note under the list). */
  readonly olderRows = computed(() => this.feedSplit().older);

  /** Open calls you haven't looked at (last 24h, one per token), cleared when you open them. */
  readonly seenOpens = signal<Set<string>>(this.loadSeenOpens());
  private loadSeenOpens(): Set<string> {
    try {
      return new Set(JSON.parse(localStorage.getItem(SEEN_OPENS_KEY) ?? '[]'));
    } catch {
      return new Set();
    }
  }
  markOpensSeen(ids: string[]): void {
    const next = new Set(this.seenOpens());
    for (const id of ids) next.add(id);
    this.seenOpens.set(next);
    try {
      localStorage.setItem(SEEN_OPENS_KEY, JSON.stringify([...next].slice(-500)));
    } catch {}
  }
  readonly missedOpens = computed(() => {
    const since = this.clock() - 24 * 3600_000;
    const seen = this.seenOpens();
    const opens = this.recentChecks().map((r) => r.latest).filter((p) => p.t >= since && isOpenCall(p) && !seen.has(p.id)).sort((a, b) => b.t - a.t);
    const byToken = new Map<string, typeof opens>();
    for (const p of opens) byToken.set(p.mint ?? p.pool, [...(byToken.get(p.mint ?? p.pool) ?? []), p]);
    return [...byToken.values()].map((ps) => ({ p: ps[0], ids: ps.map((x) => x.id) }));
  });
  /** Alerts waiting for a check, in one line: running, waiting, and not checked (with a Check). */
  readonly pendingSummary = computed(() => {
    const nl = this.nowLines();
    const by = (s: string) => nl.filter((l) => l.state === s);
    const unchecked = nl.filter((l) => l.state === 'unchecked' || l.state === 'failed');
    const expired = by('expired');
    return { running: by('running')[0]?.alert.name, waiting: by('waiting').length, retrying: by('retrying').length, unchecked: unchecked.length, firstUnchecked: unchecked[0]?.alert.id, expired: expired.length, newestExpired: expired[0] ? { id: expired[0].alert.id, t: expired[0].alert.t } : undefined };
  });

  /** Serious warnings for a check, in words (one ⚠ on the row, the list on hover). */
  checkWarnings(p: any): string[] {
    const out: string[] = [];
    for (const x of this.src().exitsOf(p.mint)) if (x.level === 'close' || x.level === 'watch') out.push(`${GROUP_LABEL[x.kind]} ${this.groupWord(x.level)}`);
    const rug = p.snapshot?.r?.rug?.level;
    if (rug === 'High' || rug === 'Elevated') out.push(`Rug risk ${rug}`);
    const sn = p.plan?.sanity;
    if (sn?.solSide !== undefined && sn.solSide < 0.5) out.push(`${sn.solSide.toFixed(2)} SOL side (arb risk)`);
    if (sn?.gapPct !== undefined && Math.abs(sn.gapPct) > 15) out.push(`Pool price ${sn.gapPct > 0 ? '+' : ''}${sn.gapPct.toFixed(0)}% vs market`);
    if (p.gmgn === 'missing') out.push('Made without GMGN data');
    return out;
  }
  /** The row's call: one word when Quick and Hold agree, "Open · Wait" when they differ. */
  callText(p: any): { text: string; tone: 'hold' | 'watch' | 'muted' } {
    const q = p.calls ? shortCall(p.calls.quick) : shortCall(p.verdict);
    const h = p.calls ? shortCall(p.calls.hold) : q;
    const tone = isOpenCall(p) ? 'hold' : q === 'Skip' && h === 'Skip' ? 'muted' : 'watch';
    return { text: q === h ? q : `${q} · ${h}`, tone };
  }
  markWord(m: string): string {
    return m === '✓' ? 'right' : m === '✗' ? 'wrong' : 'pending';
  }

  /** Re-checks asked for while a check runs wait their turn instead of being refused (CheckActions runs them). */
  private readonly recheckQueue: { latest: any }[] = [];
  readonly queuedRecheck = signal(0);
  queueRecheck(r: { latest: any }): void {
    this.recheckQueue.push(r);
    this.queuedRecheck.set(this.recheckQueue.length);
  }
  /** The next queued re-check, taken off the queue. */
  nextRecheck(): { latest: any } | undefined {
    const next = this.recheckQueue.shift();
    this.queuedRecheck.set(this.recheckQueue.length);
    return next;
  }
  /** The "N skipped" row under All, opened to list them. */
  readonly skipsOpen = signal(false);
  readonly sourceIcon: Record<string, string> = { ting: '🔥', call: '📣', smartlp: '🧠', you: '↻' };
  readonly sourceName: Record<string, string> = { ting: 'Ting volume alert', call: 'LP Army call', smartlp: 'Smart LP alert', you: 'your own check' };
  /** A token's timeline (the list under its row) as sources: each alert's, and what started each check. */
  private timelineSources(p: Prediction): { kind: 'alert' | 'check'; t: number; source: CheckOrigin }[] {
    const byId = new Map(this.journal.checkRows().map((c) => [c.id, c] as const));
    return this.timelineOf(p).map((i) => (i.kind === 'alert' ? { kind: 'alert' as const, t: i.t, source: i.alert.source } : { kind: 'check' as const, t: i.t, source: byId.has(i.check.id) ? this.originOf(byId.get(i.check.id)!) : 'you' }));
  }
  /** What started a check: Ting (an LP Army call when it carried one), Smart LP, or you. */
  private originOf(p: Prediction): CheckOrigin {
    const plan = p.plan as { source?: string; ting?: { call?: unknown } } | undefined;
    return plan?.source === 'smartlp' ? 'smartlp' : plan?.source === 'ting' ? (plan.ting?.call ? 'call' : 'ting') : 'you';
  }
  /** Distinct alert sources folded into a row, for its icons. */
  foldedSources(checkId: string): string[] {
    return [...new Set(this.foldedOf(checkId).map((a) => a.source))];
  }
  /** Rows whose timeline is open. */
  readonly timelineOpen = signal<Set<string>>(new Set());
  toggleTimeline(id: string): void {
    this.timelineOpen.update((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }
  /** Every alert and check about a row's pool or token, newest first. */
  timelineOf(p: { pool: string; mint?: string }): TimelineItem[] {
    const checks = this.journal.checkRows().map((c) => ({ id: c.id, t: c.t, pool: c.pool, mint: c.mint }));
    const tokens = new Map(this.feedAlerts().map((a) => [a.id, a.raw.addresses.map((x) => x.address)] as const));
    return timeline(p.pool, p.mint, checks, this.feedAlerts(), this.src().tingResults(), tokens);
  }
  timelineText(items: TimelineItem[]): string {
    const byId = new Map(this.journal.checkRows().map((c) => [c.id, c] as const));
    return timelineSummary(items, (id) => {
      const c = byId.get(id);
      return c ? shortCall(c.calls?.hold ?? c.verdict) : undefined;
    });
  }
  sharedCount(fa: { shared: boolean }[]): number {
    return fa.filter((a) => a.shared).length;
  }
  checkById(id: string) {
    return this.journal.checkRows().find((c) => c.id === id);
  }

  // ---- Recent pool checks

  readonly checkPrefs = signal<CheckPrefs>(this.loadPrefs());
  /** Replays of past checks against real candles, by prediction id. */
  readonly replays = signal<Map<string, Replay>>(new Map());
  readonly markOf = (call: string, id: string, depositSol?: number, atMin?: number): Mark =>
    markVerdict(call as any, this.replays().get(id), depositSol ?? 1, atMin);
  /** Quick calls judged at 20 minutes (TP/SL exits count), Hold calls at 4h on the net result. */
  readonly quickMark = (p: { id: string; calls?: { quick: string }; plan?: CheckPlan }): Mark =>
    p.calls ? markVerdict(p.calls.quick as any, this.replays().get(p.id), p.plan?.depositSol ?? 1, 20) : '~';
  readonly holdMark = (p: { id: string; calls?: { hold: string }; plan?: CheckPlan }): Mark =>
    p.calls ? markHold(p.calls.hold as any, this.replays().get(p.id), p.plan?.depositSol ?? 1, 240, this.settings.thresholds().assumeSl > 0) : '~';

  /** A check's verdict judged at 24h once reached, else at 4h. */
  bestMark(p: { id: string; verdict: string; plan?: CheckPlan }): Mark {
    const m24 = this.markOf(p.verdict, p.id, p.plan?.depositSol, 1440);
    return m24 !== '~' ? m24 : this.markOf(p.verdict, p.id, p.plan?.depositSol, 240);
  }
  private readonly replayFetchedAt = new Map<string, number>();
  readonly replayText = (id: string) => replayLine(this.replays().get(id));

  /** Every check its own row, newest first (see recentRows). */
  readonly recentChecks = computed(() => recentRows(this.journal.checkRows(), this.checkPrefs()));
  /** A watched group's state in a word, for chips. */
  groupWord(level: string): string {
    return level === 'adding' ? 'adding' : level === 'out' ? 'mostly out' : 'selling';
  }
  /** A checked pool's page (HawkFi or Meteora), when its calls are worth opening (Open or Wait). */
  checkLink(pool: string, calls: (string | undefined)[]): ReturnType<typeof poolLink> | undefined {
    return worthOpening(calls) ? checkPoolLink(pool, this.settings.wallets()) : undefined;
  }
  /** A Recent checks row's Ting stats: its own, or for a check run by hand the token's earlier ones. */
  rowTing(p: Prediction): { stats: TingStats; earlier: boolean } | undefined {
    return tingFor(p, this.journal.checkRows(), this.ting.status().byAddress);
  }

  /** The pool and token whose check log is shown under the Pool check. */
  readonly logFor = signal<{ pool: string; mint?: string } | undefined>(undefined);
  /** Log rows opened to their details. */
  readonly logOpen = signal<ReadonlySet<string>>(new Set());
  readonly checkLogRows = computed(() => {
    const f = this.logFor();
    return f ? checkLog(this.journal.checkRows(), f.pool, f.mint) : [];
  });
  /** "40m", "19h", "3d": one short word, so it never wraps in narrow rows (the full age is in its title). */
  shortAge(ms: number): string {
    const m = Math.max(0, Math.floor((this.clock() - ms) / 60_000));
    return m < 60 ? `${m}m` : m < 2880 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`;
  }
  readonly clockTime = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  /** Shows a pool's check log (its token's checks) and scores them if due. */
  showLog(pool: string, mint: string | undefined): void {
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
  logOutcomes(id: string): Outcome[] {
    return outcomesOf(id, this.journal.outcomes());
  }

  /**
   * A log row's marks from its replay: Quick at 20 minutes, Hold at 4h, the call at 24h, each with
   * the replayed net result (% of the deposit) where reached.
   */
  logMarks(p: Prediction): { k: string; mark: string; netPct?: number }[] {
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

  private loadPrefs(): CheckPrefs {
    try {
      const v = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}');
      return { pinned: v.pinned ?? [], hidden: v.hidden ?? {}, hiddenIds: v.hiddenIds ?? [] };
    } catch {
      return { pinned: [], hidden: {}, hiddenIds: [] };
    }
  }

  private savePrefs(p: CheckPrefs): void {
    this.checkPrefs.set(p);
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(p));
    } catch {
      // Storage unavailable: the change lasts for this session.
    }
  }

  togglePin(pool: string): void {
    const p = this.checkPrefs();
    this.savePrefs({ ...p, pinned: p.pinned.includes(pool) ? p.pinned.filter((x) => x !== pool) : [...p.pinned, pool] });
  }

  /** Hides a token's row: every pool it was checked in. */
  removeChecks(pools: string[]): void {
    for (const pool of pools) this.removeCheck(pool);
  }
  /** Whether the Recent checks list is scrolled to its end (hides the fade). */
  readonly checksAtEnd = signal(false);

  /** Hides a pool's checks up to now; a new check of it brings the row back. */
  removeCheck(pool: string): void {
    const p = this.checkPrefs();
    this.savePrefs({ ...p, pinned: p.pinned.filter((x) => x !== pool), hidden: { ...p.hidden, [pool]: Date.now() } });
  }

  /** The row just removed, offered back for a few seconds. */
  readonly removedRow = signal<{ id: string; symbol: string } | null>(null);
  private removedTimer?: ReturnType<typeof setTimeout>;

  /** Removes one check's row (the pool's other checks stay), with Undo for 8 seconds. */
  removeRow(p: { id: string; symbol: string }): void {
    const prefs = this.checkPrefs();
    this.savePrefs({ ...prefs, hiddenIds: [...(prefs.hiddenIds ?? []), p.id].slice(-500) });
    this.removedRow.set({ id: p.id, symbol: p.symbol });
    clearTimeout(this.removedTimer);
    this.removedTimer = setTimeout(() => this.removedRow.set(null), 8000);
  }

  undoRemoveRow(): void {
    const r = this.removedRow();
    if (!r) return;
    const prefs = this.checkPrefs();
    this.savePrefs({ ...prefs, hiddenIds: (prefs.hiddenIds ?? []).filter((x) => x !== r.id) });
    this.removedRow.set(null);
  }

  /** Hover text for a Recent checks row: the calls, the plan, and how it turned out. */
  recentTip(r: { latest: any; previous?: any; count: number }): string {
    const p = r.latest;
    const pl: CheckPlan | undefined = p.plan;
    const lines = [
      `${p.symbol}: ${p.calls ? `Quick ${callLabel(p.calls.quick)}, Hold ${callLabel(p.calls.hold)}` : callLabel(p.verdict)}`,
      `${this.positions.age(p.t)} ago${r.count > 1 ? ` · ${r.count} checks` : ''}${r.previous && r.previous.verdict !== p.verdict ? ` · was ${callLabel(r.previous.verdict)}` : ''}`,
    ];
    if (pl) {
      const rp = this.replays().get(p.id);
      const mc = pl.mcap ? ` · MC then ${usdShort(pl.mcap)}${rp ? ` → ${usdShort(pl.mcap * (1 + rp.pricePct / 100))}` : ''}` : '';
      lines.push(`${poolLabel(pl.binStep, pl.baseFeePct)} · ${pl.depositSol} SOL · ${pl.bins} bins · ${pl.shape}${pl.tpPct !== undefined ? ` · TP +${pl.tpPct.toFixed(1)}%` : ''}${mc}`);
    }
    const mark = this.markOf(p.verdict, p.id, p.plan?.depositSol, 240);
    lines.push(mark === '~' && !this.replays().get(p.id) ? 'Too early to tell.' : this.replayText(p.id));
    return lines.join('\n');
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
  async refreshReplays(force = false): Promise<void> {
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
}
