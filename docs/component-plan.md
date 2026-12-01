# Component plan

> 1 Dec 2026: the remaining steps (2.1-2.3, 3.3-3.6, Phase 4) are replaced by
> `docs/srs-component-split.md` (work packages for parallel sub-agents).

Splitting the one App component (app.ts ~3,650 lines, app.html ~1,780) into stores and components,
with fewer outside API calls on the way. Agreed with Corey on 3 Nov 2026; first focus: shared data
and API call reduction, then card first (Corey's pick): each store comes out with the component that
needs it. Behaviour stays the same at every step unless a line says otherwise.

How it's tracked: one commit per step, named after its line here; a step is ticked when it's built
and tested, and the merge into the live app is noted.
Each step is built in a worktree, tested (`ng test`, `test:server`, build) and checked in a test copy.

## Measuring

- [x] API usage log: every 10 minutes the app appends the last 10 minutes of outside calls per source
      and purpose to `data/api-usage.jsonl` (counts only). Needs the journal server restarted once.
- [x] Baseline (3 Nov, 22:30-23:30 UTC, tab hidden): Meteora 1,274 calls an hour (candles 479, positions in
      a pool 371, portfolio 194, position history 147), Solana RPC 342 (getTransaction 63), GeckoTerminal
      196 sent / 41 refused.
- [ ] After. First hour after the merge (4 Nov, 00:30-01:30, tab visible, so not like for like):
      Meteora 1,125 (position history 40, candles 387), RPC 334 (getTransaction about 0), GeckoTerminal
      124 sent / 5 refused. Positions in a pool stayed at 330-480 an hour: the closed-run history read
      every pool every 30 minutes (fix on branch `fewer-history-reads`, not merged yet). The machine slept
      from 07:40 to 14:00, so there's no clean hour after the run-start fix yet.
- [x] Clean hour after everything (8 Nov, 21:23-22:23 UTC, tab hidden like the baseline, after the
      journal restart). **Not fully like for like: 1 pool held against 3 at the baseline**, so per-position
      reads are lower partly because there was less to read.

      | Sent per hour | Baseline (3 Nov) | After (8 Nov) |
      |---|---|---|
      | Meteora | 1,274 | 338 |
      | Solana RPC | 342 | 160 |
      | GeckoTerminal | 196 sent / 41 refused | 63 sent / 15 refused |

      Meteora by purpose: candles 479 → 162, positions in a pool 371 → 9, position history 147 → 19,
      portfolio 194 → 118 (your own history). RPC getProgramAccounts 42 → 17 (the pool-bins read).
      Known LPs most likely made no calls this hour: it runs only while a Pool check result is on
      screen, and no lp-presence row was written. Its calls share purpose names with the bins read and
      the history read ("getProgramAccounts", "portfolio"), so they can't be told apart in this log.

## Phase 1: shared data layer (API calls)

TTL caches with in-flight dedupe, so every feature asks one place instead of calling the API itself.

- [x] 1.1 Positions in a pool (Meteora `/positions/{pool}/pnl`): one read per pool and owner, shared by
      the card split, the HawkFi run reader and the closed-history refresh (today: 3 callers).
- [x] 1.2 Position events (Meteora `/positions/{pos}/historical`): one cache for open time, last
      rebalance and the HawkFi run's deposits (today: 2 callers).
- [x] 1.3 HawkFi run start from the pool's positions list (cards.ts runChains) instead of the RPC
      walk-back on every refresh; the walk-back only when the list can't be read.
- [x] 1.4 Meteora candles: every read goes through one cache (candles.service meteoraOhlcv, windows
      snapped to 30 s, in flight shared; windows that ended over 10 minutes ago kept an hour). Most
      of these callers read past windows (scoring, replays), so the saving is retries, not volume.
- [x] 1.5 GeckoTerminal candles: already shared. gecko.ts caches every answer by URL (1m 55 s, 5m 2 min,
      hourly 30 min, past windows a day) and the journal server's proxy keeps one budget and cache for
      the machine; the same URL from the candles and horizon services is one call. No change needed.

## Phase 2: stores (shared state out of App)

- [ ] 2.1 ChecksStore: Pool checks, the feed, the queue, Missed Opens.
- [ ] 2.2 AlertsStore: Telegram, alarms, notifications.
- [ ] 2.3 PositionsStore: refresh, assessments, peaks, runs, cards, TP rows, live calls and their timers.
      Done so far (with 3.1): the per-card state (TP rows, live calls, trend reads, peaks, entry volume,
      open cards, waiting, clock) and the card lines (PnL, chips, range, reason, TP). Still in App: the
      refresh itself, assessments and the timers.

## Phase 3: components

- [x] 3.1 PositionCard component (position-card/), OnPush with a signal input; reads PositionsStore, and
      alarms, alerts and privacy through CardHost (App) until the alerts store exists. Measured in a
      test copy: 5 unrelated page updates re-ran the cards' PnL 0 times (before: every card, every
      update); a peaks change re-ran it once per card.
- [x] 3.1b Per-card computed values in place of the template's method calls (PnL, chips, range, TP,
      reason, alert, trend): each is worked out once and kept until the position, a store signal it
      reads or the clock changes (position-card.spec.ts checks this).
- [x] 3.2 PoolsSidebar (pools-sidebar/): the sidebar and one PoolRow per token (the row is the li itself),
      both OnPush; each row's call, marks, warnings, link and MC are computed values. They read the page
      through PoolsHost (App) until the checks store exists. Measured in a test copy with the real check
      journal: 5 unrelated page updates re-ran the rows' warnings 0 times; a filter change once per row.
      Built on branch `sidebar`, not merged (Corey's review first). MissedOpens, PoolRowDetails,
      PoolTimeline and SkippedFold stay inside these two for now.
- [ ] 3.3 PositionsTab (summary, alerts box).
- [ ] 3.4 PoolCheckTab: CheckPanel, CheckLog, CheckResult (@defer).
- [ ] 3.5 RecordTab (@defer).
- [ ] 3.6 SettingsTab: Appearance, AlertSounds, WalletsSettings, WatchedWallets, KeysSettings, ApiUsage (@defer).

## Phase 4: tidy-up

- [ ] 4.1 Leftover helpers into their pure .ts modules.
- [ ] 4.2 CLAUDE.md rule: App is a shell; one component per section or repeated item; no new UI in App.

## Notes

- Order matters in a few places: peaks load after the one-time run migrations; the give-back alarm reads
  PnL that depends on the run data; cards keep their ids (cards.ts holdingId) across the move.
- Test copies share the rate limits with the live app: one at a time.
