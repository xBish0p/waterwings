# LP Close Advisor

A local, **recommend-only** advisor for Meteora DLMM liquidity positions on Solana, built around
short, volume-driven LP runs (minutes to a few hours), often managed through HawkFi. It answers
four questions:

- **Should I open this pool now?** A Pool check gives one call for a 10-30 minute hold (Open / Wait /
  Don't open), with a confidence level, the reasons, and a suggested setup (range, shape, TP, SL).
- **Should I close what I hold?** Every open position gets a Close / Watch / Hold verdict, a live
  volume call every 15 seconds, and alarms for a Close, a time stop or giving back too much profit.
- **Is someone about to dump on me?** Holder clusters, snipers and wallets you watch are sampled
  for sell-offs.
- **Were the calls any good?** Every call is journaled and scored later against what really
  happened, fee-inclusive, in SOL. A small model learns from those outcomes.

It reads public data only. **It never signs, builds or sends a transaction** and never calls a
trading endpoint. Nothing here is financial advice: it explains the maths and the data, and the
decision stays with you.

## Run it

Needs Node 22 (or 20.19+), as Angular 21 does.

```bash
npm install
npm start          # app on http://localhost:4200
```

`npm start` (`scripts/start.mjs`) runs three processes:

| Process | What it does |
|---|---|
| Angular dev server | The app, on port 4200 (extra arguments go to `ng serve`, e.g. `npm start -- --port 4300`). |
| `server/journal.mjs` | A small local server on 127.0.0.1:4310, proxied at `/api/journal`. It writes the journal to `data/` and hosts the helpers below. If its port is taken, the app still runs and journals to the browser's IndexedDB. |
| `server/ting.mjs` | The Telegram alert reader. It idles until you sign in and switch it on (see Telegram alerts). |

A second copy that leaves your data alone, for testing changes:

```bash
JOURNAL_PORT=4320 JOURNAL_DATA=/some/scratch/dir npm start -- --port 4300 --no-open
```

Wallets, labels, API keys and thresholds are kept in the browser (localStorage). The journal,
outcomes and logs are kept in `data/` (git-ignored).

## The app

A header with the tabs, a Ctrl+K quick check, the market clock and API usage, then a Pools column
on the left and the selected tab on the right.

### Positions

Add wallets in Settings: plain wallets, HawkFi wallets, or any HawkFi position address, which is
traced to its owner. Each open DLMM position gets a card:

- **Verdict: Close / Watch / Hold**, with the reasons (`advisor.ts`). The main rules, with editable
  defaults:

  | Signal | Rule |
  |---|---|
  | Volume | Recent pace against the prior window. 60% or more below = Close candidate, 30% = Watch, 2× = spiking. Bigger and older tokens are judged on longer windows (`tier.ts`, `horizon.ts`), and the market's hour-of-day volume curve is taken into account (`rhythm.ts`). |
  | Price and holders | The recovery outlook (`recovery.ts`). Falling volume alone is only Watch. A Close needs price, holders, net selling or serious token risk to agree. |
  | Out of range | Out of range for 12h = Close, otherwise Watch (kept at Watch while the outlook is Likely). |
  | Fees vs IL | A loss that would take more than 7 days of current fees to earn back = Close. |
  | Token risk | RugCheck score of 60 or more, or a 24h price crash, can mean Close. Concentrated holders, snipers, bundlers, insiders, live mint or freeze authority, or a low organic score = Watch. |
  | Pool | Blacklisted pool = Close. |

- **Live call** every 15 seconds (`monitor.ts`): Stay / Watch / Close soon / Close, from one-minute
  volume, with a short trend line ("volume down 40% in the last 10 min").
- **TP for the next 20 minutes** (`sided.ts`, `tp.ts`): 2,000 simulated price paths from recent
  volatility and volume, with fees earned while price is in your bins (your share of each bin, read
  on-chain). TP is the 75th-percentile best result; the median is shown as "Cautious".
- **Alarms** (`close-alarm.ts`, `giveback.ts`, `fastdrop.ts`): a Close on a held position rings until
  you acknowledge it. There's also a time stop after a set hold time, a give-back alarm when a
  position has handed back too much of its best result, and a fast-drop warning.
- **Re-range or wait** for a position that's fully out of range (`rerange.ts`).
- Other LPs entering or leaving the pool (`lp-flow/`, display only), and the position's activity
  since it opened.

HawkFi keeps positions in a per-user program-derived wallet. Its positions close and reopen on every
re-range, so the app chains them into one run (`run-start.ts`, `personal.ts`).

### Pool check

Paste a pool or token address (for a token, pick one of its DLMM pools), the size in SOL, the number
of bins and the shape. The position is modelled as SOL-only, spread over the bins just below the
price (`sided.ts`). The card shows:

- **The call** for a 10-30 minute hold: Open, Wait or Don't open (`poolcheck.ts`, the "Quick" call).
  Any Close-level reason means Don't open, and any Watch-level one means Wait. So do a weak outlook,
  under 30 minutes of price history, fast-fading volume, or a 20-minute TP under +2%. Serious token
  risk is a hard stop.
- **Confidence** (High / Medium / Low), from how many checks agree with the call and how often past
  calls of the same kind were right. It can't be High until 30 past calls have been scored.
- **One summary sentence** and a for/against bar.
- **Five checks, always in the same order:** Volume, Price, Holders, Other LPs and Fee edge. Each has
  ▲ / ▼ / ◆, a short phrase, a weight (1-3 dots) and its numbers on click. Whatever decided a Wait or
  Don't open shows as ▼ in its row. Other LPs is shown only and never counts.
- **"Would change to … if"**: the conditions that would flip a Wait or Don't open.
- **The setup:** shape, range, stop loss, take profit and expected hold, with links to open it on
  HawkFi or Meteora yourself. It's open on an Open and folded otherwise.
- **Longer hold (1-4h):** the simulation's chance of profit, with a caveat when it disagrees with
  the checks.
- **Rug risk and pool sanity** (is there real SOL on the other side, is the price in line with the
  market). These are shown, never part of the call (`rug-risk.ts`, `pool-sanity.ts`).

The card's model is `check-card.ts`. Every check is journaled, and the replay later marks it ✓ / ✗ /
~ by how the 10-30 minute call turned out at 20 minutes. The tab also has a **History** view: alerts
in, every check with its outcome, and alerts on your own positions, as one list you can search by
token.

Ctrl+K (or `/`) opens a quick check from any tab, showing the call, confidence and summary.

### Pools column

Telegram alerts and the checks you run, newest first, one row per token. Each row shows its call and
how it turned out. Filters: All / Alerts / Opens / Mine, and age 1d / 3d / 7d / All. **Missed Opens**
lists Open calls you haven't looked at yet. The reader's on/off switches are at the top.

### Track record

How the calls did at each horizon, the recovery outlook on held positions against what happened,
your real rate from your own positions (net SOL, fee-inclusive), and what the learning models have
picked up so far.

### Settings

Wallets and watched wallets, data keys, thresholds, a test of your stop against your own history,
alert sounds, theme and API usage.

### Changes

A local review panel used while developing this app: branches waiting to be merged, each with a
note, screenshots and test results (`server/changes.mjs`). Merging is a fast-forward of `master` on
your own machine, and nothing is pushed. You can ignore it if you only use the app.

## Telegram alerts (optional)

`server/ting.mjs` signs in as you through Telegram's official user API (GramJS) and **only reads**.
It never sends, reacts, joins or marks anything read.

> **Ting is now subscription-based.** Without a subscription, only the LP Army calls arrive for
> free. The volume alerts in the bot chat and the Smart LP topic need a paid Ting subscription. The
> reader handles whatever your account receives.

It reads two sources:

- **Your chat with @tiiding_bot**: the LP Army calls, plus volume alerts if you subscribe. Each alert is saved to
  `data/ting-alerts.jsonl` with the Solana addresses found in it (links, buttons, bare addresses).
  The app runs a Pool check on each new one with your last-used size, bins and shape.
- **The Smart LP topic** in the Ting Alpha group: "proven" LP wallets entering a pool
  (`server/smartlp-parse.mjs`). It's display only and needs the subscription. Without access,
  Telegram answers `MSG_ID_INVALID`, so leave its switch off.

Setup, once:

1. Get an `api_id` and `api_hash` at https://my.telegram.org → API development tools.
2. Run `npm run ting-login` in your own terminal. It saves the keys to `.env.local` and the session
   to `data/ting.session` (both git-ignored), and signs you in with a QR code or your phone number. A
   2-step password is asked for and never saved.
3. Switch the reader on in the Pools column.

`npm run ting-status` shows the reader's state. To revoke access, end the session in Telegram
(Settings → Devices) or delete `data/ting.session`.

## Data sources

| Source | Used for | Key |
|---|---|---|
| Meteora DLMM API | Positions, pools, 5m and 30m candles, closed-position history | none |
| GeckoTerminal | 1-minute candles. Shared through the journal server with one rate budget (`server/gt-proxy.mjs`) | none |
| Solana Tracker | 15-second candles, token risk | optional |
| Jupiter | Token stats (holders, buy/sell flow, organic score), trending rank, logos | optional |
| RugCheck | Token risk score and flags | none |
| GMGN OpenAPI | Fresh wallets, smart money, rug ratio, trending. Read-only key, never a private key, no trading endpoints | optional |
| Solana RPC | On-chain bins, position owners, holder balances, LP flow. Proxied at `/solana-rpc` in dev; set your own RPC URL for anything else | optional |
| CoinGecko | SOL price | none |

Calls are queued, cached and rate-limited per source. The header shows usage against each limit.

## Journal and learning

Every position snapshot and every Pool check is a row in `data/predictions.jsonl`. Outcomes are
scored later from historical candles, at checkpoints from 5 minutes to 32 hours, and written to
`data/outcomes.jsonl`. Checkpoints missed while the app was closed are filled in on the next run.

Outcomes are **fee-inclusive**: fees from real candle volume × LP fee × your share of the bins
traded, minus the value change, in SOL. The hand-set recovery outlook (`recovery.ts`) has learned
counterparts (`learn.ts`, trained in a web worker): logistic regression pulled back towards the
hand-set weights, used once there are enough scored outcomes.

`server/backup.mjs` can copy `data/` to a folder of your choice once a day. The Telegram session is
never included.

## Development

Angular 21 (standalone components, signals, OnPush), spartan/ui with Tailwind v4, and plain Node for
the local servers.

```bash
npm run check      # lint, build, app tests and server tests in one go
npx ng test --watch=false --browsers=ChromeHeadlessCI
npm run test:server
npx ng build --configuration development
```

Layout (`src/app/` unless noted):

- **Pure logic** in plain `.ts` modules with specs:
  - `advisor.ts`: position verdicts.
  - `poolcheck.ts` and `check-card.ts`: the Pool check call and its card.
  - `sided.ts`, `tp.ts`, `shapes.ts`: range simulation, TP/SL and shapes.
  - `recovery.ts`, `learn.ts`: the outlook and learning.
  - `monitor.ts`: the live call.
  - `cluster.ts`, `exitwatch.ts`: holder clusters and the sell-off watch.
  - `rhythm.ts`, `tier.ts`, `horizon.ts`: time windows.
  - `format.ts`: shared formatting.
- **Stores and services** fetch data and wire it up, for example `positions.store.ts`,
  `pool-check.service.ts`, `alerts.store.ts`, `wallets.store.ts` and `track-record.store.ts`.
  `shell/app-startup.ts` starts their timers in a fixed order.
- **Components:** one folder per tab or repeated item (`positions/`, `position-card/`, `pool-check/`,
  `pools-sidebar/`, `quick-check/`, `history/`, `record/`, `settings/`, `changes/`). `app.ts` is
  only the shell.
- **`server/`:** the journal server and its helpers (history, activity, daily rate, LP flow,
  GeckoTerminal proxy, backup, changes) and the Telegram reader, with `node --test` tests.

`CLAUDE.md` has the project's ground rules and conventions for AI agents working on it. The hard
rules apply to everyone:

- Stay read-only.
- Never print or commit wallet addresses, keys or sessions.
- Keep `data/`, `.env.local` and wallet files out of git.
- Report backtests with their sample sizes.
