# History page: plan (3 Dec 2026)

A full page for alerts, calls and past checks, with the detail the Pools sidebar can't fit. The sidebar
keeps its short view (1d / 3d / 7d / All); this page is where you dig. Plan only: nothing is built until
Corey says go.

## What it shows

One list, newest first, one row per event:
- **Alerts in:** Ting volume alerts, LP Army calls, Smart LP alerts (from `ting-alerts.jsonl`,
  `smartlp-alerts.jsonl`). Row: time, source icon, token, the alert's headline figures.
- **Checks:** every Pool check (`predictions.jsonl`, kind `check`), by hand or from an alert. Row: time,
  token, Quick and Hold calls, what started it, and how it turned out (the 20 min / 4 h / 24 h marks and
  net % from `outcomes.jsonl`).
- **Position alerts:** Close / Watch / returning notifications on your own positions (`alerts-log.jsonl`).

Each row opens in place to the full record: the check's reasons, plan (deposit, bins, shape, bin step),
outlook score, and outcome curve; for an alert, its full text (addresses masked under privacy mode).

## Filters and summary

- Date range (today, 3d, 7d, 30d, custom), source (Ting, LP Army, Smart LP, you), call (Open, Wait, Skip),
  outcome (right, wrong, pending), and a token search.
- A summary line for the current filter: how many alerts, how many became checks, how many Opens, and how
  those Opens did (share right at 20 min / 4 h, median net %), fee-inclusive. Sample size always shown.
- A token view: everything about one token in time order (alerts, every check, its positions).

## How it's built

- **New tab "History"** (one component per section: filters, summary, list, row), reading a new
  `HistoryStore`.
- **Paged from the journal server, not loaded whole.** A new `GET /api/journal/history?from&to&source&...`
  returns one page (100 rows) with the outcome marks joined in. The app today keeps every check and
  outcome in memory (about 3,400 checks and 69,000 outcome rows); this page shouldn't add to that, and
  the same endpoint could later let the sidebar and Track record stop holding everything (see the memory
  logging in `review/memory-log`).
- Read-only: no new trading or wallet actions; addresses masked in privacy mode, never logged.

## Order of work

1. Server endpoint with filters and paging, with tests (fixture data, no real addresses).
2. History tab: list, row details, filters.
3. Summary line and token view.
4. Optional, once memory logging has a day of data: move the sidebar and Track record to the same
   paged reads if the journal turns out to be what holds memory.

Rough size: 1 to 1.5 days for steps 1 to 3, built as one review branch per step.

## Open questions for Corey

- Its own tab, or a full-page view opened from the Pools sidebar ("Open history")?
- Should position alerts (Close / Watch on your own positions) be in the same list, or only alerts and
  checks?
- Anything you'd want to export (CSV) from it?
