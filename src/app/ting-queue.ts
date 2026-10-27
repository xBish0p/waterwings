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
}

/** A finished check is reused for later alerts on the same pool or token this long. */
export const TING_REUSE_MS = 15 * 60_000;
/** After this long a Ting check stops holding up the next alert (it carries on in the background). */
export const TING_CHECK_TIMEOUT_MS = 90_000;

export class TingDedupe {
  private readonly inFlight = new Map<string, { at: number; result: Promise<TingResult> }>();
  private readonly done = new Map<string, { at: number; result: TingResult }>();

  constructor(private readonly reuseMs = TING_REUSE_MS) {}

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
