# SRS: splitting the App component

Software requirements for finishing the split of the one `App` component into small stores and
components, built by several sub-agents in parallel worktrees. It carries on from
`docs/component-plan.md` (agreed 3 Nov 2026), whose Phase 1 and steps 3.1 and 3.2 are done. This SRS
replaces that plan's remaining steps (2.1-2.3, 3.3-3.6 and Phase 4).

Status: **approved** by Corey on 1 Dec 2026, with the recommended answer to each decision in section 8.

## 1. Where we are

| | Now |
|---|---|
| `app.ts` | 3,610 lines: about 170 fields and methods, 60+ imports, a 130-line constructor that wires every timer and effect |
| `app.html` | 1,133 lines: header, health strip, and all four tabs (Positions, Pool check, Track record, Settings) |
| Already split | `PositionCard`, `PoolsSidebar` + `PoolRow`, `QuickCheck`, `ChangesPanel`, `KnownLpsLine`, `KnownLpsSettings`, `LpFlow`; `PositionsStore` holds the per-card state |
| Coupling | The split components still reach into App through three host interfaces: `CardHost` (10 members), `PoolsHost` (50), `QuickCheckHost` (13). App provides all three. |

Freeze log (`data/perf.jsonl`, 19 Nov, one evening, so take it as direction rather than precision):
- After the training worker went in, 42 long tasks in 12.8 h. Three were over 1 s (1.7, 1.3 and 1.0 s),
  and total blocked time was 11.5 s.
- **60% of the blocked time is outside every measured step**, which points to App's one template
  redrawing.
- The four measured steps (alert folding, pools list, cards re-assess, journal checks) are each quick,
  but they sit in App and run together. All four were running in 10 of the long tasks.

## 2. Goal

When this is done:

1. **App is a shell:** the header, tab bar, health strip, and one component per tab. `app.ts` is under
   200 lines and `app.html` under 100. App holds no feature state, timers or API calls.
2. **Small components:** each feature section is its own standalone, OnPush component. Aim for under
   250 lines of TypeScript and under 200 of template, each with a spec.
3. **State lives in stores:** injectable services with signals, each with a spec. The three host
   interfaces are gone; components inject the stores they need.
4. **Same app:** nothing a user sees or gets alerted about changes, except where a requirement below
   says so.
5. **Measurably lighter:** the redraw cost is measured before and after (NFR-1).

## 3. Requirements

### Functional

- **FR-1 Parity.** Every visible element, alert, sound, notification, journal line and API call
  behaves as before. The exceptions:
  - A component may stop redrawing when nothing it shows has changed. That's the point of the split.
  - Timers keep their intervals and their order of first run (see the order notes in
    `component-plan.md`).
- **FR-2 Ids and storage stay.** Card ids (`cards.ts holdingId`), localStorage keys, journal kinds and
  file names don't change, so existing settings, pins, runs and peaks carry over untouched.
- **FR-3 Privacy.** Privacy mode masks addresses in every new component exactly as today. Components
  get the mask from the UI prefs store, not from an input copied around.
- **FR-4 Lazy tabs.** The Pool check result, Track record and Settings tabs load with `@defer` (on
  first view), so the first paint doesn't pay for them.

### Non-functional

- **NFR-1 Measured.** Before any split lands (WP-0), the freeze recorder also records:
  - each tab's redraw time;
  - long tasks with no step named.

  Each wave's panel note reports before and after from the same kind of session. The aims are no long
  task over 500 ms during a normal refresh, and every tab click answered within 200 ms. These are
  targets to report against, not tuned thresholds.
- **NFR-2 Code standards (CLAUDE.md).** Standalone, `ChangeDetectionStrategy.OnPush`, signals for
  state, `inject()`, `@if`/`@for`, strict TypeScript.
  - Moved markup uses the spartan helm components already in `libs/ui`.
  - No new hand-written CSS or design tokens.
  - Markup is moved, not restyled.
- **NFR-3 Tests.** `npm run check` passes: lint 0 errors, build, app tests, server tests.
  - Every new store has a spec of its logic.
  - Every new component has a spec that renders it with fake stores.
  - A smoke spec (WP-0) renders each tab of App with fake services and must keep passing.
- **NFR-4 Ground rules.** Read-only stays read-only. No addresses in logs or notes. No changes to
  `data/`, `.env.local` or the wallet files. The Telegram reader is untouched.
- **NFR-5 Reviewable.** One work package = one `review/<wp>` branch = one entry in Changes waiting. Each
  entry has:
  - an outcome ("What you should see");
  - a before/after screenshot from a test copy with made-up data;
  - the change-reviewer's verdict;
  - the redraw numbers where they apply.

## 4. Target design

### Stores (services, `providedIn: 'root'`)

| Store | Takes from `app.ts` (section headers there) | Replaces |
|---|---|---|
| `UiPrefsStore` | Shell: theme, base colour, tab, privacy / `walletText`, rail fold, cards open (≈ lines 515-660, 746-765) | parts of all three hosts |
| `UsageStore` | API usage, rate-limit note, health strip, budgets (≈ 160-240) | - |
| `AlertsStore` | Alerts box, `pushAlert`, card alerts, Close alarm, time stops, notify and sounds (≈ 673-745, 3396-3520) | `CardHost` |
| `WalletsStore` | Tracked wallets add/paste/edit, removal with undo, watched wallets, wallet errors (≈ 407-520, 1035-1100, 2856-2960) | - |
| `PoolCheckService` | Pool check: input, run, choices, ranking, result, filling-in, GMGN retries, shape log, quick view (≈ 242-400, 1306-1790) | `QuickCheckHost` |
| `IncomingAlertsService` | Ting and Smart LP alerts in, the alert queue, held-position alerts, dedupe (≈ 1793-1900, 2099-2296) | - |
| `ChecksFeedStore` | Pools feed, filters, Missed Opens, timeline, marks, recent checks, pins, remove/undo, replays (≈ 1901-2100, 2297-2610) | `PoolsHost` |
| `PositionsStore` (grow) | Refresh and assessments (`analyze`, `reassess`), runs, card keys, manual-PnL guard, position log, personal check, live and horizon ticks (≈ 2620-2850, 2957-3400) | - |
| `TrackRecordStore` | Accuracy and record computeds the Track record tab reads | - |

The line numbers are pointers into today's file, not exact cuts. The constructor's effects and timers
move with the store that owns them. App's constructor ends up starting nothing.

### Components

- **Shell:** `AppHeader` (search button, waiting count, usage dot, alerts, privacy, check now) and
  `HealthStrip`.
- **Positions tab** `PositionsTab`:
  - `AlertsBox`;
  - `VerdictFilter` (All/Close/Watch/Hold, open/close all);
  - `WalletErrors`;
  - `PositionsEmpty`;
  - the card grid of the existing `PositionCard`.
- **Pool check tab** `PoolCheckTab`:
  - `CheckForm` (input, choices, busy);
  - `CheckLog`;
  - `CheckResult`, split along its visual sections: header and links, calls (Quick/Hold), smart LP
    summary, drops, ranges and widths, shapes, TP/SL, chart levels, holders. Each is about 50-150
    lines of template.
- **Track record tab** `RecordTab`: `CallsRecord`, `RecoveryRecord`, `LearningPanel`.
- **Settings tab** `SettingsTab`:
  - `ChangesPanel` (exists);
  - `AppearanceSettings`;
  - `AlertSounds`;
  - `WalletsSettings`;
  - `KnownLpsSettings` (exists);
  - `WatchedWallets`;
  - `DataKeys`;
  - `ApiUsage`;
  - `ThresholdGroups`.

Folders follow the existing ones (`position-card/`, `pools-sidebar/`): one folder per tab
(`positions/`, `pool-check/`, `record/`, `settings/`) holding its components and their specs. Pure
helpers that move out of App go to the plain `.ts` modules next to the logic they belong with, each
with a spec.

## 5. Work packages and waves

Each WP is built by one sub-agent in its own worktree on its own `review/<wp>` branch, starting from
master as it stands after the previous wave has merged.

**Why waves.** Almost every WP edits `app.ts` or `app.html`. Waves keep the edits of one wave in
separate regions of those files, so their branches merge cleanly.

**Rules every agent follows:**
- Leave imports in `app.ts` that you no longer use. Unused vars are a lint warning, not an error, and
  I remove them after the wave.
- Don't reformat or reorder code outside your region.
- When a store takes members from App, App keeps one-line aliases where the template still uses them
  (the same pattern `PositionsStore` uses today). The template moves later, in its tab's WP.

| Wave | WP | What | Region it owns | Needs |
|---|---|---|---|---|
| 0 | **WP-0** | Guardrails: redraw measurement (NFR-1), App smoke spec with fake services, a `max-lines` lint warning for components, a baseline perf session. Also removes the temporary GMGN field log (done: no Proxima field or tag in any of the 4 endpoints). | `perf.ts`, new spec, `eslint.config.mjs`, `gmgn*.ts` | - |
| 1 | WP-1a | `UiPrefsStore` | app.ts shell and layout sections | WP-0 |
| 1 | WP-1b | `UsageStore` + `HealthStrip` | usage section | WP-0 |
| 1 | WP-1c | `AlertsStore`; `CardHost` goes | alerts-box and Close alarm sections | WP-0 |
| 1 | WP-1d | `WalletsStore` | wallet sections | WP-0 |
| 2 | WP-2a | `PoolCheckService`; `QuickCheckHost` goes | Pool check, quick view, GMGN retries | wave 1 |
| 2 | WP-2b | `ChecksFeedStore`; `PoolsHost` goes | Pools card, recent checks | wave 1 |
| 2 | WP-2c | `PositionsStore` takes refresh, runs, live and horizon ticks | positions, record, live and horizon sections | wave 1 |
| 3 | WP-3a | `IncomingAlertsService` (calls into the check service and feed store) | Ting section, held alerts | WP-2a, WP-2b |
| 3 | WP-3b | `TrackRecordStore` | record computeds | wave 2 |
| 4 | WP-4a | `AppHeader` + `PositionsTab` and its parts | app.html header and Positions tab | wave 3 |
| 4 | WP-4b | `PoolCheckTab` and its parts (`@defer` on the result) | app.html Pool check tab | wave 3 |
| 4 | WP-4c | `RecordTab` and its parts (`@defer`) | app.html Track record tab | wave 3 |
| 4 | WP-4d | `SettingsTab` and its parts (`@defer`) | app.html Settings tab | wave 3 |
| 5 | WP-5 | Tidy-up: remove the aliases and unused imports, App down to a shell, CLAUDE.md rule ("App is a shell; no new UI in App"), after-measurement and a closing note in this file | app.ts, app.html, CLAUDE.md | wave 4 |

That makes 15 WPs. At most 4 run at once (waves 1 and 4); waves 2 and 3 have 3 and 2.

### Each WP is done when

1. `npm run check` passes, including the WP-0 smoke spec.
2. Its new stores and components have specs.
3. The test copy (port 4300, made-up data) looks the same as master. The note carries a before/after
   screenshot of the part it moved.
4. `app.ts` / `app.html` line counts are lower than before, and the note gives them.
5. The change-reviewer has passed it, with its findings fixed.
6. The note's outcome says in plain words what Corey should see. For most WPs that's "nothing different".

## 6. How the agents run

- **Who does what.** I create each worktree and branch, and run `npm ci` in it once (a full install,
  never a link to another folder's `node_modules`). Then I hand the WP to one sub-agent that works only
  in that worktree.
  - Agents don't create or delete worktrees, merge, push, or touch the live folder.
  - Agents run in the foreground with a time limit. If one stalls I stop it, rather than let it run on
    for half an hour as the first reviewer runs did.
- **When an agent finishes.** It hands back:
  - a summary;
  - test counts;
  - line counts;
  - anything it couldn't keep at parity.
  
  I run the change-reviewer, take the screenshots, write the note, and put it in Changes waiting.
- **Merging.** Corey merges each wave from the panel. I then bring the next wave's branches up from
  the new master, and resolve conflicts that come only from import lines or alias lines. A real overlap
  goes back to its agent.
- **Test copies.** They share the API rate limits with the live app, so only one runs at a time.
  Agents run unit tests only; I run the test copy for screenshots.
- **Cost.** Each parallel worktree needs its own install and runs its own headless Chrome for tests.
  Four at once is the practical limit on this machine.

## 7. Risks

| Risk | Mitigation |
|---|---|
| Timer and effect order changes when the constructor is split across stores (peaks before runs, give-back after run data) | WP-2c owns all position timers. Order notes go in the store. The smoke spec checks first-run order with fake timers. |
| Moved templates lose a binding silently | Strict templates in the build. The smoke spec renders every tab. Before/after screenshots. |
| Wave branches conflict in `app.ts` | Regions per WP, imports left in place, aliases. I resolve trivial conflicts and send anything real back to its agent. |
| Parity drift that the tests can't see (sounds, notifications) | `AlertsStore` spec covers every alert kind's sound and notification text. The reviewer checks acceptance against the outcome. |
| The redraw gain is smaller than hoped | Measured per wave and reported as is. If the unnamed share stays high, the after-measurement names what's left. |

## 8. Decisions (Corey, 1 Dec 2026: "your picks")

1. Up to 4 agents at once (waves 1 and 4).
2. Strict parity: no restyling during the split; visual changes come after, as their own changes.
3. One panel entry per WP, merged a wave at a time.
4. WP-0 first, on its own, then wave 1.

Status: approved; WP-0 started 1 Dec 2026.

## 9. Status (3 Dec 2026)

All 15 work packages are done and merged (WP-5 on 2 Dec).

| After | `app.ts` | `app.html` |
|---|---|---|
| Start (WP-0) | 3,613 | 1,133 |
| Wave 1 (stores: UI prefs, usage, alerts, wallets) | 3,141 | |
| Wave 2 (Pool check, checks feed, positions refresh) | 1,578 | |
| Wave 3 (incoming alerts, track record) | 1,241 | |
| Wave 4 (header and the four tabs as components) | 1,249 | 29 |
| Wave 5 (tidy-up: App a shell) | 42 | 29 |

WP-5 in short:
- `shell/app-startup.ts` starts every timer and effect in App's old order (written down there, checked
  with fake timers in its spec). App only injects it, the UI prefs and the tab bar's `ShellNav`.
- What App still owned moved to `CardsStore`, `CheckActions`, `SellOffWatch`, `PositionTpService`,
  `UsageStore` (journal ping, usage log), `SettingsService` (backup export) and `ChecksFeedStore`
  (rail badges).
- `CardHost`, `PoolsHost` and `QuickCheckHost` are gone; components inject the stores.
- Helpers copied around during the split have one home each (`format.ts`, `links.ts`, `tier.ts`,
  `recovery.ts`, `cards.ts`, `poolcheck.ts`), with specs.
- CLAUDE.md carries the rule: App is a shell; state lives in stores and services.

### After-measurement (3 Dec 2026)

From Corey's own app (`data/perf.jsonl`), counting only hours with log entries ("active hours"), and leaving out
reloads from merges. Freezes are long tasks of 100 ms or more.

| Window | Active hours | Frozen per hour | Freezes ≥ 1 s | Longest |
|---|---|---|---|---|
| Before the worker fix (17–18 Nov) | 2 | 48.6 s | 16 | 7.6 s |
| After the worker fix, before the split (18 Nov–1 Dec) | 18 | 0.5 s | 0 | 1.0 s |
| After the split (2 Dec 11:38–3 Dec 17:00) | 31 | 3.3 s | 11 | 3.3 s |

Read honestly:
- **Freezes got worse after the split, not better.** The fair comparison is the middle row. An earlier
  report to Corey compared against the first row and called it an improvement; that was wrong.
- **The measured steps are fast.** Pools list redraw: median 34 ms (40 ms before). Pool check render:
  median 32 ms, Positions 26 ms, Settings 58 ms (no render timing existed before WP-0, so no before figure).
  Positions refresh: median 0.35 s, was 3.4 s.
- **The new freezes are outside every measured step.** 54% of frozen time overlaps no step, and every one of
  the ≥ 1 s freezes happened with the Pool check tab open and the Pools list updating, while every step around
  it took under 0.2 s.
- **Other things changed in the same window**, so the split isn't the only suspect: the Pool check card
  redesign and the Changes tab (2 Dec, 21:57), and the longest continuous run of the app so far (34 h).
- **Not measured: memory.** Garbage-collection pauses after a long run with the whole journal in memory
  (about 20 MB of predictions and 21 MB of outcomes on disk) fit this pattern. `review/memory-log` adds a
  memory sample every minute; the next step is to read it after a day and match freezes to heap drops.

