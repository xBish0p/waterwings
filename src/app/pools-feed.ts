/**
 * The Pools card: one row per Pool check, with the alerts that started it (or reused its result)
 * folded into it, and alerts without a check yet as pending lines (running, waiting, retrying,
 * failed, or never checked). Pure, so the folding can be tested without the app.
 */

export type AlertSource = 'ting' | 'call' | 'smartlp';

export interface FeedAlert {
  id: number;
  t: number;
  source: AlertSource;
  name: string;
}

/** What became of an alert (the app's TingResult, the parts used here). */
export interface FeedResult {
  pool?: string;
  call?: string;
  sharedFrom?: number;
  pending?: boolean;
  noPool?: { tries: number; retryAt?: number };
  note?: string;
  /** About a pool or token you hold: no check (shown on the position card and in timelines). */
  heldSkip?: boolean;
}

export interface FeedCheck {
  id: string;
  t: number;
  pool: string;
  mint?: string;
}

export type PendingState = 'running' | 'waiting' | 'retrying' | 'failed' | 'unchecked' | 'expired';

export interface PendingLine {
  alert: FeedAlert;
  state: PendingState;
  retryAt?: number;
  note?: string;
}

/** An alert folded into a check: it started the check, or reused its result. */
export interface FoldedAlert extends FeedAlert {
  shared: boolean;
}

/** How long after an alert (or the check it reused) its check may be logged. */
const FOLD_WINDOW_MS = 15 * 60_000;
/** A check is logged when it finishes; it may have started a little before. */
const FOLD_SLACK_MS = 5_000;

/**
 * Folds alerts into the checks they started or reused (the first check of that pool at or after the
 * alert, or after the earlier check it shared), and lists the rest as pending lines.
 * `running` and `waiting` are alert ids being checked now, or in line for a check. An alert with no
 * result from before `expiredBefore` (epoch ms) is expired: too old to be worth a check.
 */
export function foldAlerts(
  checks: FeedCheck[],
  alerts: FeedAlert[],
  results: Map<number, FeedResult>,
  running: Set<number>,
  waiting: Set<number>,
  expiredBefore?: number,
): { byCheck: Map<string, FoldedAlert[]>; pending: PendingLine[] } {
  const byPool = new Map<string, FeedCheck[]>();
  for (const c of [...checks].sort((a, b) => a.t - b.t)) byPool.set(c.pool, [...(byPool.get(c.pool) ?? []), c]);
  const byCheck = new Map<string, FoldedAlert[]>();
  const pending: PendingLine[] = [];
  for (const a of alerts) {
    const r = results.get(a.id);
    // About a held pool or token: on the position card, not waiting for anything.
    if (r?.heldSkip) continue;
    if (r?.call && r.pool) {
      const from = r.sharedFrom ?? a.t;
      const c = (byPool.get(r.pool) ?? []).find((x) => x.t >= from - FOLD_SLACK_MS && x.t - from <= FOLD_WINDOW_MS);
      if (c) {
        byCheck.set(c.id, [...(byCheck.get(c.id) ?? []), { ...a, shared: r.sharedFrom !== undefined }]);
        continue;
      }
    }
    if (running.has(a.id) || r?.pending) pending.push({ alert: a, state: 'running' });
    else if (waiting.has(a.id)) pending.push({ alert: a, state: 'waiting' });
    else if (r?.noPool?.retryAt) pending.push({ alert: a, state: 'retrying', retryAt: r.noPool.retryAt, note: r.note });
    else if (r?.call && r.pool) continue; // Checked, but its check isn't in the list (removed, or older than it keeps).
    else if (r?.noPool || r?.note) pending.push({ alert: a, state: 'failed', note: r.note });
    else if (expiredBefore !== undefined && a.t < expiredBefore) pending.push({ alert: a, state: 'expired' });
    else pending.push({ alert: a, state: 'unchecked' });
  }
  return { byCheck, pending };
}

const ORDER: Record<PendingState, number> = { running: 0, waiting: 1, retrying: 2, failed: 3, unchecked: 4, expired: 5 };

/** Pending lines for the Now strip: running first, then waiting, retrying, failed, never checked and expired, newest first. */
export function nowOrder(lines: PendingLine[]): PendingLine[] {
  return [...lines].sort((a, b) => ORDER[a.state] - ORDER[b.state] || b.alert.t - a.alert.t);
}

export type FeedFilter = 'all' | 'alerts' | 'mine' | 'opens' | 'pinned' | 'skips';

export interface FilterableRow {
  /** Where the check came from: an alert, or run by hand. */
  source?: 'ting' | 'smartlp';
  folded: number;
  open: boolean;
  pinned: boolean;
  /** A plain skip (plainSkip): grouped under All, listed under Skips. */
  skip?: boolean;
}

/**
 * A check that is only noise: both calls Skip, and nothing that should stay in view (a pin, a pool
 * you hold, a Smart LP alert, or a warning such as rug risk or a sell-off).
 */
export function plainSkip(r: { calls?: { quick: string; hold: string }; verdict: string; smartLp: boolean; pinned: boolean; held: boolean; warning: boolean }): boolean {
  const skip = r.calls ? r.calls.quick === 'Skip' && r.calls.hold === 'Skip' : r.verdict === 'Skip';
  return skip && !r.smartLp && !r.pinned && !r.held && !r.warning;
}

/**
 * Repeat skips: for a token whose every check was Skip/Skip, only the newest row stays (it carries
 * the "N checks" count). A token with any other call keeps every row. Rows come newest first.
 */
export function oneSkipPerToken<T>(rows: T[], key: (r: T) => string, skip: (r: T) => boolean, allSkip: (key: string) => boolean): T[] {
  const seen = new Set<string>();
  return rows.filter((r) => {
    if (!skip(r)) return true;
    const k = key(r);
    if (!allSkip(k)) return true;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** How far back the Pools list reaches: a row's newest check or alert must fall inside this. */
export type FeedAge = '1d' | '3d' | '7d' | 'all';
export const FEED_AGES: { id: FeedAge; label: string; days?: number }[] = [
  { id: '1d', label: '1d', days: 1 },
  { id: '3d', label: '3d', days: 3 },
  { id: '7d', label: '7d', days: 7 },
  { id: 'all', label: 'All' },
];
export const DEFAULT_FEED_AGE: FeedAge = '3d';

/** A row stays when its latest activity is inside the age window, or it is pinned (pins never age out). */
export function withinAge(lastAt: number, now: number, age: FeedAge, pinned: boolean): boolean {
  const days = FEED_AGES.find((a) => a.id === age)?.days;
  return pinned || days === undefined || lastAt >= now - days * 86_400_000;
}

/** A saved age, or the default when it is missing or unknown. */
export function feedAgeOf(v: unknown): FeedAge {
  return FEED_AGES.some((a) => a.id === v) ? (v as FeedAge) : DEFAULT_FEED_AGE;
}

/** The list with its skipped rows opened: one list, newest first, so skips sit at their own time. */
export function withSkips<T extends { lastAt?: number; latest: { t: number } }>(rows: T[], skipped: T[]): T[] {
  const at = (r: T) => r.lastAt ?? r.latest.t;
  return [...rows, ...skipped].sort((a, b) => at(b) - at(a));
}

export function keepRow(r: FilterableRow, f: FeedFilter): boolean {
  if (f === 'skips') return !!r.skip;
  if (f === 'alerts') return !!r.source || r.folded > 0;
  if (f === 'mine') return !r.source;
  if (f === 'opens') return r.open;
  if (f === 'pinned') return r.pinned;
  return true;
}

/** One entry in a pool's timeline (the expand under a row). */
export type TimelineItem =
  | { kind: 'alert'; t: number; alert: FeedAlert; result?: FeedResult }
  | { kind: 'check'; t: number; check: FeedCheck };

/** Every alert and check about this pool or token, newest first. */
export function timeline(pool: string, mint: string | undefined, checks: FeedCheck[], alerts: FeedAlert[], results: Map<number, FeedResult>, alertTokens: Map<number, string[]>): TimelineItem[] {
  const mine = (c: FeedCheck) => c.pool === pool || (!!mint && c.mint === mint);
  const items: TimelineItem[] = checks.filter(mine).map((check) => ({ kind: 'check', t: check.t, check }));
  for (const a of alerts) {
    const r = results.get(a.id);
    const keys = alertTokens.get(a.id) ?? [];
    if (r?.pool === pool || keys.includes(pool) || (!!mint && keys.includes(mint))) items.push({ kind: 'alert', t: a.t, alert: a, result: r });
  }
  return items.sort((a, b) => b.t - a.t);
}

/** "4 alerts · 4 checks · Wait → Skip": counts and how the call moved, for a timeline. */
export function timelineSummary(items: TimelineItem[], callOf: (checkId: string) => string | undefined): string {
  const alerts = items.filter((i) => i.kind === 'alert').length;
  const checks = items.filter((i): i is Extract<TimelineItem, { kind: 'check' }> => i.kind === 'check');
  const parts = [`${alerts} alert${alerts === 1 ? '' : 's'}`, `${checks.length} check${checks.length === 1 ? '' : 's'}`];
  const calls = checks.map((c) => callOf(c.check.id)).filter((x): x is string => !!x).reverse();
  if (calls.length > 1 && calls[0] !== calls.at(-1)) parts.push(`${calls[0]} → ${calls.at(-1)}`);
  return parts.join(' · ');
}

/**
 * One row per token: the newest check leads, the rest are counted, and the newest Open in the group is
 * kept so an Open is never hidden by a later Wait or Skip. Rows come newest first.
 */
export function groupByToken<T>(rows: T[], token: (r: T) => string, isOpen: (r: T) => boolean): { row: T; all: T[]; open?: T }[] {
  const groups = new Map<string, { row: T; all: T[]; open?: T }>();
  for (const r of rows) {
    const k = token(r);
    const g = groups.get(k);
    if (!g) groups.set(k, { row: r, all: [r], open: isOpen(r) ? r : undefined });
    else {
      g.all.push(r);
      if (!g.open && isOpen(r)) g.open = r;
    }
  }
  return [...groups.values()];
}

/** Where a check of a token came from: an alert source, or you. */
export type CheckOrigin = AlertSource | 'you';

export interface SourceTally {
  /** Per source, how many alerts (or your checks) over the token's rows, in a fixed order. */
  counts: { source: CheckOrigin; n: number }[];
  /** Different alert sources (not you) within the window: 2+ is a cross-confirmed token. */
  recent: number;
  /** Each alert or check, newest first, for the hover text. */
  items: { source: CheckOrigin; t: number }[];
}

const SOURCE_ORDER: CheckOrigin[] = ['ting', 'call', 'smartlp', 'you'];

/** A check started by an alert counts through that alert; on its own only if no such alert is this close. */
const SAME_ALERT_MS = 10 * 60_000;

/**
 * Which sources flagged a token, from its whole timeline (the list under the row): every alert by its
 * source, folded into a check or not, plus your own checks, plus an alert-started check whose alert
 * isn't in the timeline any more. Only sources inside `windowMs` count towards `recent`, so yesterday's
 * Ting alert doesn't confirm today's Smart LP one.
 */
export function sourceTally(entries: { kind: 'alert' | 'check'; t: number; source: CheckOrigin }[], now: number, windowMs: number): SourceTally {
  const alerts = entries.filter((e) => e.kind === 'alert');
  const items = entries
    .filter((e) => e.kind === 'alert' || e.source === 'you' || !alerts.some((a) => a.source === e.source && Math.abs(a.t - e.t) <= SAME_ALERT_MS))
    .map((e) => ({ source: e.source, t: e.t }))
    .sort((x, y) => y.t - x.t);
  const counts = SOURCE_ORDER.map((source) => ({ source, n: items.filter((i) => i.source === source).length })).filter((c) => c.n > 0);
  const recent = new Set(items.filter((i) => i.source !== 'you' && now - i.t <= windowMs).map((i) => i.source)).size;
  return { counts, recent, items };
}
