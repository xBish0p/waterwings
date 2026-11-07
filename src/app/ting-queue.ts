/**
 * One Pool check per pool or token at a time for Ting alerts. Alerts stay separate rows; an alert
 * whose pool or token already has a check running gets that check's result, and one checked within
 * the reuse window gets the earlier result (no second set of API calls). Pure: the caller starts
 * the check and stores the results.
 */

export interface TingResult {
  pool?: string;
  symbol?: string;
  call?: string;
  held?: boolean;
  note?: string;
  /** Shared with the check of an earlier alert (running or finished) at this time, epoch ms. */
  sharedFrom?: number;
  /** Still running after the time limit: the result replaces this when the check finishes. */
  pending?: boolean;
  /** No Meteora DLMM pool found (yet): looked `tries` times; looks again at `retryAt` unless done. */
  noPool?: { tries: number; retryAt?: number };
  /** You hold this pool or token: no Pool check was run (held positions are monitored already). */
  heldSkip?: boolean;
}

/**
 * The holding an alert is about: the exact pool you hold (no Pool check), or else a token you hold
 * (another pool of it may be checked: the first alert about that pool does).
 */
export function heldMatch<H extends { pool: string; mint?: string }>(addresses: { address: string }[], holdings: H[]): { holding: H; samePool: boolean } | undefined {
  const keys = new Set(addresses.map((a) => a.address));
  const pool = holdings.find((h) => keys.has(h.pool));
  if (pool) return { holding: pool, samePool: true };
  const token = holdings.find((h) => !!h.mint && keys.has(h.mint));
  return token ? { holding: token, samePool: false } : undefined;
}

/** A finished check is reused for later alerts on the same pool or token this long. */
export const TING_REUSE_MS = 15 * 60_000;
/** After this long a Ting check stops holding up the next alert (it carries on in the background). */
export const TING_CHECK_TIMEOUT_MS = 90_000;

export class TingDedupe {
  private readonly inFlight = new Map<string, { at: number; result: Promise<TingResult> }>();
  private readonly done = new Map<string, { at: number; result: TingResult }>();

  /** How long a finished check is reused for later alerts (Settings: alert re-check minutes). */
  constructor(public reuseMs = TING_REUSE_MS) {}

  /** Drops finished results for these keys, so the next alert about them checks again. */
  forget(keys: string[]): void {
    for (const k of keys) this.done.delete(k);
  }

  /**
   * The result for an alert about `keys` (its pool and token addresses): shared from a running or
   * recent check when one covers any of them, otherwise from `start()` (which runs once).
   */
  run(keys: string[], now: number, start: () => Promise<TingResult>): { result: Promise<TingResult>; shared: boolean } {
    for (const k of keys) {
      const f = this.inFlight.get(k);
      if (f) return { result: f.result.then((r) => ({ ...r, sharedFrom: f.at })), shared: true };
    }
    for (const k of keys) {
      const d = this.done.get(k);
      if (d && now - d.at < this.reuseMs && !d.result.note) return { result: Promise.resolve({ ...d.result, sharedFrom: d.at }), shared: true };
    }
    const entry = { at: now, result: start() };
    for (const k of keys) this.inFlight.set(k, entry);
    entry.result.then(
      (r) => {
        for (const k of [...keys, r.pool].filter((x): x is string => !!x)) {
          if (this.inFlight.get(k) === entry) this.inFlight.delete(k);
          this.done.set(k, { at: entry.at, result: r });
        }
      },
      () => {
        for (const k of keys) if (this.inFlight.get(k) === entry) this.inFlight.delete(k);
      },
    );
    return { result: entry.result, shared: false };
  }
}

/** A result within `ms`, or `onSlow()` meanwhile (the check keeps going). */
export function withTimeout<T>(p: Promise<T>, ms: number, onSlow: () => void): Promise<T | undefined> {
  return new Promise((ok, fail) => {
    const t = setTimeout(() => {
      onSlow();
      ok(undefined);
    }, ms);
    p.then(
      (v) => {
        clearTimeout(t);
        ok(v);
      },
      (e) => {
        clearTimeout(t);
        fail(e);
      },
    );
  });
}

/**
 * A token's Meteora pool often appears (or reaches Meteora's search) minutes after the Ting alert:
 * look again this many minutes after the alert, then give up.
 */
export const NO_POOL_RETRY_MIN = [2, 5, 10, 20];

/** When to look for the pool again after `tries` misses (epoch ms), or undefined when done trying. */
export function nextPoolLookup(alertAt: number, tries: number): number | undefined {
  const m = NO_POOL_RETRY_MIN[tries];
  return m === undefined ? undefined : alertAt + m * 60_000;
}

/** Alerts that came in while the app was closed or reloading: the last hour's without a result, newest first, at most `max`. */
/**
 * New alerts in the order to check them, newest first, without the ones older than `maxAgeMin`
 * minutes now (expired: a volume alert is about that moment; hours later it says nothing). 0 keeps all.
 */
export function checkOrder<A extends { id: number; t: number }>(alerts: A[], now: number, maxAgeMin: number): { check: A[]; expired: A[] } {
  const old = (a: A) => maxAgeMin > 0 && now - a.t > maxAgeMin * 60_000;
  return { check: alerts.filter((a) => !old(a)).sort((a, b) => b.t - a.t || b.id - a.id), expired: alerts.filter(old) };
}

/** Whether an alert is too old to check now (its turn came after the cutoff). */
export function isExpired(t: number, now: number, maxAgeMin: number): boolean {
  return maxAgeMin > 0 && now - t > maxAgeMin * 60_000;
}

export function backfillIds(alerts: { id: number; t: number }[], results: Map<number, unknown>, now: number, max = 10, windowMin = 60): number[] {
  return alerts
    .filter((a) => now - a.t < windowMin * 60_000 && !results.has(a.id))
    .sort((a, b) => b.t - a.t)
    .slice(0, max)
    .map((a) => a.id);
}
