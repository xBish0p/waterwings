/**
 * Solana Tracker credit rules: when a token's holder data is worth a fetch, and the monthly budget.
 * Pure functions; StService does the fetching and storing.
 */

const MIN = 60_000;

/**
 * Why a fetch is being asked for:
 * - `check`: a Pool check that isn't Skip on both calls;
 * - `new`: an open position seen for the first time;
 * - `held`: the regular refresh of a held position;
 * - `event`: something happened on a held token (a drop, a sell alert, volume, the card going Watch or Close).
 */
export type StReason = 'check' | 'new' | 'held' | 'event';

/** How old the last fetch may be before each reason fetches again. */
export const ST_MAX_AGE_MS: Record<StReason, number> = {
  check: 30 * MIN,
  new: 30 * MIN,
  held: 60 * MIN,
  event: 10 * MIN,
};

/** Credits per token fetch: the token (risk) and bundlers requests. */
export const ST_CREDITS_PER_FETCH = 2;
/** Pause after a rate-limit answer (429): the limit is per second, so a day-long pause lost data for nothing. */
export const ST_LIMIT_PAUSE_MS = 15 * MIN;
/** Share of the monthly budget at which Solana Tracker pauses. */
export const ST_PAUSE_SHARE = 0.8;

/** True when the last fetch (ms epoch, if any) is too old for this reason. */
export function stDue(lastAt: number | undefined, reason: StReason, now: number): boolean {
  return lastAt === undefined || now - lastAt >= ST_MAX_AGE_MS[reason];
}

/** Credits used in the current billing period, and any pause after an error. */
export interface StUsage {
  /** Start of the billing period these credits belong to (ms epoch, local midnight). */
  periodStart: number;
  credits: number;
  /** After a 402 or out-of-credits error: no calls until next local midnight; after a 429, for 15 minutes. */
  pausedUntil?: number;
  pauseReason?: string;
}

/**
 * Start of the billing period containing `now`: the most recent local midnight on `renewDay`
 * (1-31; a short month renews on its last day).
 */
export function periodStart(now: number, renewDay: number): number {
  const d = new Date(now);
  const day = Math.min(Math.max(1, Math.round(renewDay) || 1), 31);
  const startIn = (y: number, m: number) => new Date(y, m, Math.min(day, new Date(y, m + 1, 0).getDate())).getTime();
  const thisMonth = startIn(d.getFullYear(), d.getMonth());
  return thisMonth <= now ? thisMonth : startIn(d.getFullYear(), d.getMonth() - 1);
}

/** The next local midnight after `now`. */
export function nextDay(now: number): number {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
}

/** Usage moved to the current period: credits reset when a new period has started. */
export function rollPeriod(u: StUsage | undefined, now: number, renewDay: number): StUsage {
  const start = periodStart(now, renewDay);
  if (!u || u.periodStart !== start) return { periodStart: start, credits: 0, pausedUntil: u?.pausedUntil, pauseReason: u?.pauseReason };
  return u;
}

export type StGate = { ok: true } | { ok: false; reason: 'budget' | 'error'; message: string };

/** Whether Solana Tracker may be called now: under 80% of the budget and not paused after an error. */
export function stGate(u: StUsage, budget: number, now: number): StGate {
  if (u.pausedUntil && now < u.pausedUntil) {
    const when = u.pausedUntil - now > 60 * MIN ? 'tomorrow' : new Date(u.pausedUntil).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return { ok: false, reason: 'error', message: `Solana Tracker paused until ${when}: ${u.pauseReason ?? 'error'}` };
  }
  if (budget > 0 && u.credits >= budget * ST_PAUSE_SHARE) return { ok: false, reason: 'budget', message: 'Solana Tracker paused: budget' };
  return { ok: true };
}

/** An HTTP error that should stop calls until tomorrow: 402, 429 or an out-of-credits message. */
export function stStopError(e: unknown): string | undefined {
  const m = String((e as { message?: string })?.message ?? e);
  if (/\b402\b/.test(m)) return 'out of credits (402)';
  if (/\b429\b/.test(m)) return 'rate limited (429)';
  if (/credit|quota|limit exceeded/i.test(m)) return 'out of credits';
  return undefined;
}

/** "as of 5m ago" for a fetch time. */
export function asOf(at: number, now: number): string {
  const m = Math.max(0, Math.round((now - at) / MIN));
  if (m < 1) return 'as of just now';
  if (m < 60) return `as of ${m}m ago`;
  const h = Math.floor(m / 60);
  return `as of ${h}h${m % 60 ? ` ${m % 60}m` : ''} ago`;
}
