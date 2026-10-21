# LP Close Advisor

An Angular app that checks your open Meteora DLMM positions across any number of wallets and gives
each one a **Close**, **Watch** or **Hold** verdict with the reasons. It only reads public data.
It never signs or sends a transaction.

## Run it

```bash
npm install
npm start          # app on http://localhost:4200, plus the prediction journal server
```

`npm start` runs two things (if the journal's port 4310 is already taken, the app still starts and
journals to the browser): the Angular dev server and `server/journal.mjs`, a small local server
(127.0.0.1:4310, proxied at `/api/journal`) that writes the prediction journal to `data/`. `npm run
journal` runs the journal on its own.

Wallets, labels, API keys and thresholds are saved in your browser only.

## What it checks

| Signal | Source | Verdict logic (defaults, editable in Settings) |
|---|---|---|
| Volume momentum | Solana Tracker 15s candles (key) → GeckoTerminal 1m candles (free) → Meteora 5m candles → Meteora 30m vs 4h | Recent pace (last 1 min on 15s candles, last 2 min on 1m) vs the prior 30 min. 60% or more below = Close, 30% = Watch, 2× or more = spiking |
| Out of range | Meteora `/portfolio/open` | All positions out of range for 12h = Close, otherwise Watch. The tool timestamps when it first sees a position out of range |
| Fees vs IL | Meteora `/portfolio/open` (PnL incl. fees, fee/TVL 24h) | Loss that takes longer than 7 days of current fees to earn back = Close |
| Token risk | RugCheck (free), Jupiter Tokens v2 (key optional), Solana Tracker (key) | RugCheck score ≥ 60 or price −40% in 24h = Close. Top holders, insiders, bundlers or snipers ≥ 40% of supply, insider clusters, live mint/freeze authority, low organic score = Watch |
| Pool | Meteora `/pools/{address}` | Blacklisted pool = Close |

Auto-refresh runs every 60 seconds by default (15 seconds minimum). "Turn on Close alerts" sends a
browser notification when a position newly turns Close.

## Live volume monitoring

Open positions get a fast volume-only check every 15 seconds (Settings; 0 turns it off) on top of the
full check: the last ~45 one-minute candles per pool from GeckoTerminal (Meteora 5m as a fallback),
one pool at a time and cached for 10 seconds. Each card shows a live banner (`src/app/monitor.ts`):

- **Stay**: volume holding up and nothing flagged.
- **Watch**: volume fading (last 5 min under 70% of the 30-min pace), or the card says Watch.
- **Close soon**: volume leaving (under 40%) while price and holders are borderline.
- **Close**: the card says Close, or volume is leaving and price or holders agree. Volume alone never
  closes, same rule as the card.

with a short trend line ("volume down 40% in the last 10 min", "volume back up 2.1× in 5 min").
With "Turn on Close alerts" on, you get a desktop notification when a position starts fading, gets
to Close soon or Close, and when volume returns, each at most once per position every 5 minutes, with
a short tone (Settings: 1 = on, 0 = off). Alerts only work while the page is open.

## Pool check

Before opening a position, paste a Meteora DLMM pool address (or a token address, then pick one of
its pools), the size in SOL and the number of bins (30 or 60 by default). The pool is assessed with
the same rules as open positions and summarised as Go / Caution / Skip with the reasons, the recovery
outlook and token risk.

The plan models how the position is opened: SOL only, spread evenly over the bins just below the
price (`src/app/sided.ts`). Your fee share comes from your SOL against the liquidity already in those
same bins, read on-chain from the pool's bin arrays, not total TVL. You only earn while price is in
your range; as it falls through a bin that bin's SOL becomes the token at that bin's price. The card
shows the drop the range covers (bin step × bins), expected time in range, projected fees, the loss
from SOL converted above the end price, and the expected result in SOL (USD alongside), from 2,000
simulated price paths using the recent 1m volatility and volume half-life. TP = a PnL level reached in
about 40% of paths; SL = the loss if price falls to chart support (swing lows from the last 6h), or a
1.5σ drop without one. Checks are journaled separately from positions and their 4h results show under
Track record.

## Recent pool checks

Every Pool check is listed in the right-hand column (below the cards on narrower windows), one row
per pool, newest first: verdict and how it changed since the last check, expected TP, size / bins /
shape used, and MC then vs now. Click a row to load it into the form, Re-check to run it again with
the same inputs, ☆ to pin it to the top (Re-check pinned runs all pinned ones), × to hide it. Each
check is verified against what happened since: the planned position is replayed over Meteora 5m
candles (fees from real volume and the bin shares saved at check time, minus SOL converted to the
token), marked ✓ / ✗ / ~ (too early), e.g. "1h later: price −8%, fees +0.012 SOL, net −0.020 SOL".
The list header shows verdict accuracy so far. Pins and hidden rows are kept in this browser; the
checks themselves are in the journal.

## Ting alerts (@tiiding_bot)

`npm start` also runs a Ting reader (`server/ting.mjs`). Signed in as you through Telegram's official
user API (GramJS), it reads **only** your chat with @tiiding_bot and never sends anything. Each alert
is saved to `data/ting-alerts.jsonl` with its text and the Solana addresses found in it: from Meteora,
GMGN, DexScreener, Jupiter, Birdeye, Solscan and pump.fun links, link entities and inline buttons,
then bare addresses in the text. The app then runs a Pool check on each new alert with your last-used
size, bins and shape: the linked pool, or the token's busiest Meteora DLMM pool. The result goes into
Recent checks tagged "Ting", flagged if you already hold the token, with a desktop alert when the
verdict is Open. Repeats within 15 minutes are skipped. The sidebar shows the reader's status, the
last alerts, and how Ting-sourced verdicts turned out.

Setup, once:

1. Get an api_id and api_hash at https://my.telegram.org → API development tools (create any app).
2. Run `npm run ting-login`. It asks for the api_id / api_hash the first time (saved to `.env.local`,
   git-ignored), then signs you in with a QR code (Telegram on your phone → Settings → Devices → Link
   Desktop Device) or your phone number and the code Telegram sends. A 2-step password, if you have
   one, is asked for and not saved. The session is saved to `data/ting.session` (git-ignored).
3. Restart `npm start`, then press Turn on next to Ting in the sidebar.

It's off by default; Turn off stops reading but stays signed in. To revoke it completely, end the
"LP Close Advisor reader" session in Telegram (Settings → Devices) or delete `data/ting.session`.
Parser tests: `npm run test:server`.

## Trending and GMGN

The recovery outlook includes a "Trending 1h" signal: the token's rank in Jupiter's 1h top-trending
list (free, no key). With a GMGN API key (Settings > Data keys) it also uses GMGN's OpenAPI
(`openapi.gmgn.ai`, read-only): fresh-wallet %, rat-trader and bundler share of volume, smart money and
KOL holder counts, rug ratio, wash trading and GMGN's 1h trending rank. Create the key at gmgn.ai/ai
without trading permissions. The app only sends the API key (plus a timestamp and random id), never
calls trading endpoints, and never needs a private key. Without a key nothing GMGN-related runs or shows.
Requests are queued one at a time, cached (30-60s) and paused after a rate limit until GMGN's reset time.

## Recovery outlook

Each card scores whether a dip is likely to recover (Likely / Uncertain / Unlikely, 0-100; method in
`src/app/recovery.ts`): price trend over 1h and 3h, higher lows (basing), the last 30 minutes, how much
of the fall from the 6h high has been won back (pool candles), plus buy/sell volume, net buyers and
holder change over 1h and 6h (Jupiter, free). Serious token risk pulls it down.

It changes the verdict: falling volume alone is only Watch; Close needs price still falling with no
higher low, holders leaving, net selling or serious token risk to agree. A 24h crash of 40% or more is
Close only when the outlook is Unlikely. A position out of range with price below it stays at Watch past
the 12h limit while the outlook is Likely. A basing or rising token with growing holders or net buying
caps the verdict at Watch unless the token or pool is seriously risky. Fresh-wallet % has no free
source, so it isn't used.

## Track record and learning

**Episodes and checkpoints.** The first time a position (or a Pool check) is seen, or after a 2h gap,
starts an episode. Its first snapshot is scored at every checkpoint: 5, 10, 15, 30 minutes, every 30
minutes to 8h, then hourly from 9h to 32h (43 checkpoints). Scoring uses historical candles fetched by
timestamp (Meteora 5m candles for spans up to 6h, 30m candles up to 48h), so checkpoints missed while
the app was closed are filled in on the next run, up to two days late. While the app is open near a
checkpoint it also records a fresh full snapshot (all signals, verdict, price) that is scored at 15m,
1h, 4h, 8h and 24h; those are the training rows. Each outcome records the price return, the worst
drawdown, volume against before, and, when scored live, whether the position is back in range, still
open, and its value (PnL only where reliable, so not for HawkFi).

Files stay one JSON line per row in `data/predictions.jsonl` and `data/outcomes.jsonl`. Expect about
100 KB per position over a 32h episode with the app open throughout (about 40 snapshots and 260 outcome
lines), much less when it's closed. A Pool check adds about 12 KB.

**Fee-inclusive outcomes.** Outcomes also record the net result since the snapshot: fees from real
candle volume × LP fee × your share of the bins traded (bins saved with the snapshot; HawkFi
positions re-centre every 5 bins), minus the value change. "Recovered" uses the net result where the
bins are known and the price return otherwise; both are stored. Fees are an estimate, since other
LPs' liquidity changes after the snapshot aren't known.

**Learning.** Two models are fitted from the hand-set weights: a 4h recovery model (it drives the
outlook label once it has 30 scored 4h outcomes) and a 15-minute model for volume plays (shown on the
card as "15m view" once it has 30). Both use logistic regression pulled back towards the hand-set
weights (L2). The Track record panel shows the recovery rate per outlook at 15m, 1h, 4h, 8h and 24h,
how often Close calls were right, the Brier score, the strongest signals, and each model's progress.
Reset learning drops the learned weights (the journal is kept). If the journal server isn't running,
the journal falls back to this browser's IndexedDB.

## TP (next 20 minutes)

Each card and the Pool check show a TP: the best reasonable gain within the next 20 minutes if the
chart goes well (`peakTp` in `src/app/sided.ts`). 2,000 price paths are simulated from the recent 1m
volatility plus half the recent 30-minute trend (capped at half a sigma a minute). Each path adds fees
at today's volume while price is in your bins (your share of each bin's liquidity, read on-chain) and
the DLMM value change as price crosses your bins (an open position's value is spread evenly over its
on-chain bin range). Each path's best PnL is kept; TP = the 75th percentile, "Cautious" = the median,
with the chance of reaching the TP. For HawkFi positions it reads "+X% from now": add it to HawkFi's
current PnL. Window and percentile are in Settings (20 minutes, 75th). Pools with under 30 minutes of
price history get no TP, time in range or SL, and the Pool check says so.

## HawkFi

HawkFi holds positions in a per-user "HawkFi wallet" (HFI wallet), a program-derived address (PDA)
owned by the HawkFi program (`FqGg2Y1FNxMiGd51Q6UETixQWkF5fB92MysbYogRJb3P`), not in your personal
wallet. Add either the HFI wallet address or any one of your HawkFi position addresses. A position
address is traced to its owner over Solana RPC (`getAccountInfo`, read-only), and every open position
that owner holds is checked. Entries that resolve to the same owner are only listed once.

The public Solana RPC refuses browser requests, so `npm start` proxies `/solana-rpc` to it
(`proxy.conf.mjs`). Restart `npm start` after pulling this change. For a production build, set your own
RPC URL (one that allows browser requests) under Settings.

## Code map

- `src/app/advisor.ts`: the close criteria, as pure functions (unit-tested in `advisor.spec.ts`)
- `src/app/candles.service.ts`: short-interval candle sources and pace calculation
- `src/app/recovery.ts`: recovery outlook (price action, holders, buy/sell flow)
- `src/app/monitor.ts`: live Stay / Watch / Close soon / Close call, volume trend line, alert rules
- `src/app/poolcheck.ts`: Pool check verdict (Go / Caution / Skip), chart support and resistance
- `src/app/sided.ts`: SOL-sided N-bin position model (bin share, time in range, fees, TP/SL)
- `src/app/gmgn.ts`: GMGN OpenAPI client (read-only, queue, cache, rate-limit cooldown) and parsers
- `src/app/learn.ts`: features, logistic learning, outcome scoring, track record
- `src/app/journal.service.ts`: prediction journal (server or IndexedDB), outcome scoring loop
- `server/ting.mjs`, `server/ting-parse.mjs`, `scripts/ting-login.mjs`: Ting reader, alert parser, one-time sign-in
- `src/app/ting.service.ts`: Ting status and on/off switch for the app
- `server/journal.mjs`: local journal server writing `data/*.jsonl`
- `src/app/tp.ts`: projected take-profit (volume decay fit, fee run-rate, volatility haircut)
- `src/app/token-risk.service.ts`: token risk providers. Add a source by implementing `RiskProvider`
- `src/app/meteora.service.ts`: Meteora DLMM data API
- `src/app/solana.service.ts`: resolves a pasted position or HFI wallet address to the owner Meteora indexes
- `src/app/settings.service.ts`: wallets, keys and thresholds in localStorage

Tests: `npx ng test --watch=false --browsers=ChromeHeadlessCI`
