# LP Close Advisor

A local, recommend-only advisor for Meteora DLMM liquidity positions (mostly run through HawkFi):
when to close, whether to open a pool, TP/SL levels, liquidity shapes and sell-off alerts. README.md
describes the features and data sources.

## Ground rules (hard)

- Read-only. Never sign, build or send a blockchain transaction, or call a trading endpoint.
- Never put wallet or position addresses in reports, logs or chat output: use names, counts or
  percentages. In the UI, respect privacy mode (addresses masked by default).
- Never ask for, print, log or store private keys, seed phrases, passwords, Telegram codes,
  api_hash or session strings. GMGN uses a read-only API key only, never a private key.
- The Telegram reader is read-only: only the chat with @tiiding_bot and the Smart LP topic in its one
  group (approved by Corey, 29 Oct 2026). Never send, react, join, or mark anything read.
- `data/`, `.env.local`, `public/wallet-restore.json` and wallet lists stay git-ignored and are never
  printed or committed.
- Not financial advice: explain the maths and the tool's output, not what to do with the money.

## How Corey works

- Questions get answers. Build only on a clear go-ahead; otherwise propose and wait.
- Lead with the answer, then the detail.
- Results are fee-inclusive (net SOL), not price alone.
- Report backtests honestly: false Opens, sample sizes, and when a threshold was chosen with
  hindsight. Never tune thresholds silently.

## Commands

- `npm start`: app (4200), journal server (127.0.0.1:4310, data in `data/`) and the Ting reader.
- Tests: `npx ng test --watch=false --browsers=ChromeHeadlessCI` and `npm run test:server`.
- Build check: `npx ng build --configuration development`.
- Telegram: `npm run ting-login` (the user signs in in their own terminal), `npm run ting-status`.
- Test copy that leaves Corey's app and data alone:
  `JOURNAL_PORT=4320 JOURNAL_DATA=<scratch dir> npm start -- --port 4300 --no-open`; stop it after.

## Architecture (`src/app/` unless noted)

- `advisor.ts`: open-position verdicts (Close / Watch / Hold), volume and risk reasons.
- `poolcheck.ts`: Pool check calls (Quick 20 min, Hold 1-4h), replays and marks of past checks.
- `sided.ts`, `shapes.ts`, `tp.ts`: SOL-sided range simulation, TP/SL, shape detection and comparison.
- `recovery.ts`, `learn.ts`: hand-set outlook score, learned dip models and per-horizon entry models.
- `monitor.ts`: live volume monitor and alerts.
- `cluster.ts`, `exitwatch.ts`, `holders.service.ts`: holder clusters, snipers, watched wallets, sell-off watch.
- `rhythm.ts`, `tier.ts`: market time-of-day volume curve; token tiers and their windows.
- `gmgn.ts`, `token-risk.service.ts`: token risk sources (RugCheck, Jupiter, GMGN when keyed).
- `journal.service.ts` + `server/journal.mjs`: prediction journal, outcomes, retraining.
- `server/ting*.mjs`, `ting.service.ts`: Telegram alert reader.
- `app.ts` + `shell/`: the shell (`AppHeader`, `HealthStrip`, `ShellNav`, `market-clock.ts`); `shell/app-startup.ts` starts every store's timers and effects in a fixed, documented order.
- `ui-prefs.store.ts`, `usage.store.ts`: theme, tab, privacy, rail fold; API usage, rate limits, journal ping.
- `alerts.store.ts`: alerts box, notifications and sounds, the Close alarm and time stops.
- `wallets.store.ts`: tracked and watched wallets, wallet errors and counts.
- `positions.store.ts`, `positions-refresh.service.ts`, `position-tp.service.ts`, `cards.store.ts`: per-card state; refresh, runs, live and horizon ticks; the TP pass; which cards are open.
- `pool-check.service.ts`, `check-actions.service.ts`: running a Pool check; opening and re-running past checks.
- `checks-feed.store.ts`, `incoming-alerts.service.ts`, `sell-off-watch.service.ts`: Pools feed and recent checks; Ting / Smart LP alerts in; the 15 s sell-off pass.
- `track-record.store.ts`: the Track record tab's accuracy and learning figures.
- `format.ts`: shared formatting (SOL, minutes, times, pool labels).
- Component folders, one per tab or repeated item: `positions/`, `pool-check/`, `record/`, `settings/`, `position-card/`, `pools-sidebar/`, `quick-check/`.
- Pure logic lives in plain `.ts` modules with specs; services fetch and wire.
- App is a shell (header, tabs, one component per tab); state lives in stores/services; no new UI or
  state in App; one component per section or repeated item.

## Tech Stack & Coding Standards
- Angular 21+, Strict TypeScript, Standalone Components
- ALWAYS use Angular Signals for local state management (no manual RxJS for state)
- Use modern control flow exclusively (`@if`, `@for`)
- Prefer the `inject()` function over traditional constructor injection
- Change Detection: Mandate `changeDetection: ChangeDetectionStrategy.OnPush`

## UI & Styling Constraints
- DO NOT handcraft raw CSS or write custom design tokens unless explicitly ordered.
- We use spartan-ui for the UI
- Existing CSS stays until migrated; new and migrated components use spartan
- Always search `node_modules/` or check documentation before generating a new component.
