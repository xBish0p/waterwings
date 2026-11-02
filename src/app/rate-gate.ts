/**
 * One shared gate per rate-limited API: a request budget per minute, a few at a time, a priority
 * queue (held positions first), a response cache with in-flight sharing, and one shared pause
 * after a rate-limit answer so every caller backs off together instead of retrying into it.
 */

/** Held positions, then possible Opens (Pool checks), then everything else. */
export const PRIORITY_HELD = 0;
export const PRIORITY_OPEN = 1;
export const PRIORITY_REST = 2;

/** Called when an answer is reused (cache or in flight), for the usage ledger. */
let onReuse: ((host: string, key: string) => void) | undefined;
export function setReuseHook(fn: ((host: string, key: string) => void) | undefined): void {
  onReuse = fn;
}

export class RateLimited extends Error {
  constructor(
    readonly host: string,
    readonly untilMs: number,
  ) {
    super(`${host} is rate limiting the app; paused until ${new Date(untilMs).toLocaleTimeString()}.`);
  }
}

export interface GateOptions {
  /** Requests started per minute, at most. */
  perMinute: number;
  /** Requests in flight at once, at most. */
  concurrent: number;
  /** Least time between two starts, so a burst is spread out (default: none). */
  minGapMs?: number;
  /** Pause after the first rate-limit answer, doubling on repeats up to `maxPauseMs`. */
  pauseMs: number;
  maxPauseMs: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export interface RunOptions {
  priority?: number;
  /** Reuse a successful answer for this long (0 = no cache). */
  ttlMs?: number;
  /** During a pause, fail at once (so the caller can use another source) instead of waiting it out. */
  failFast?: boolean;
}

interface Waiter {
  priority: number;
  seq: number;
  failFast: boolean;
  start: () => void;
  fail: (e: Error) => void;
}

export class RateGate {
  private readonly cache = new Map<string, { at: number; value: unknown }>();
  private readonly inFlight = new Map<string, Promise<unknown>>();
  /** Every gate, for the health strip (which hosts are paused for rate limiting). */
  static readonly all: RateGate[] = [];
  private readonly queue: Waiter[] = [];
  private readonly started: number[] = [];
  private active = 0;
  private seq = 0;
  private pumping = false;
  private strikes = 0;
  pausedUntil = 0;
  /** Requests actually sent, and answers served from the cache or shared in flight. */
  sent = 0;
  reused = 0;
  limited = 0;

  constructor(
    readonly host: string,
    private readonly o: GateOptions,
  ) {
    RateGate.all.push(this);
  }

  private now(): number {
    return (this.o.now ?? Date.now)();
  }

  private sleep(ms: number): Promise<void> {
    return (this.o.sleep ?? ((t: number) => new Promise<void>((ok) => setTimeout(ok, t))))(ms);
  }

  /** New limits from now on (e.g. a private RPC allows more than the public one). */
  configure(o: Partial<Pick<GateOptions, 'perMinute' | 'concurrent' | 'minGapMs'>>): void {
    Object.assign(this.o, o);
    this.pump();
  }

  /** The cached answer for a key, if still fresh. */
  peek<T>(key: string, ttlMs: number): T | undefined {
    const hit = this.cache.get(key);
    return hit && this.now() - hit.at < ttlMs ? (hit.value as T) : undefined;
  }

  /**
   * Runs `fn` through the gate. Same key: a fresh cached answer, or the request already in flight,
   * is shared. `isLimit(e)` says whether a failure was the API rate limiting us.
   */
  run<T>(key: string, fn: () => Promise<T>, opts: RunOptions = {}, isLimit: (e: unknown) => boolean = () => false): Promise<T> {
    const ttl = opts.ttlMs ?? 0;
    if (ttl > 0) {
      const hit = this.peek<T>(key, ttl);
      if (hit !== undefined) {
        this.reused++;
        onReuse?.(this.host, key);
        return Promise.resolve(hit);
      }
    }
    const pending = this.inFlight.get(key) as Promise<T> | undefined;
    if (pending) {
      this.reused++;
      onReuse?.(this.host, key);
      return pending;
    }
    const p = (async () => {
      if (opts.failFast && this.now() < this.pausedUntil) throw new RateLimited(this.host, this.pausedUntil);
      await this.slot(opts.priority ?? PRIORITY_REST, !!opts.failFast);
      try {
        if (this.now() < this.pausedUntil) throw new RateLimited(this.host, this.pausedUntil);
        this.sent++;
        const value = await fn();
        this.strikes = 0;
        if (ttl > 0) this.cache.set(key, { at: this.now(), value });
        return value;
      } catch (e) {
        if (!(e instanceof RateLimited) && isLimit(e)) this.trip();
        throw e instanceof RateLimited || !isLimit(e) ? e : new RateLimited(this.host, this.pausedUntil);
      } finally {
        this.active--;
        this.pump();
      }
    })();
    this.inFlight.set(key, p);
    p.then(
      () => this.inFlight.delete(key),
      () => this.inFlight.delete(key),
    );
    return p;
  }

  /** A rate-limit answer: everyone waits, longer each time it repeats. */
  trip(retryAfterMs?: number, exact = false): void {
    this.limited++;
    const pause = exact && retryAfterMs !== undefined ? retryAfterMs : Math.min(this.o.maxPauseMs, Math.max(retryAfterMs ?? 0, this.o.pauseMs * 2 ** this.strikes));
    this.strikes++;
    this.pausedUntil = Math.max(this.pausedUntil, this.now() + pause);
  }

  /** Requests waiting for a slot. */
  get queued(): number {
    return this.queue.length;
  }

  private slot(priority: number, failFast: boolean): Promise<void> {
    return new Promise<void>((start, fail) => {
      this.queue.push({ priority, seq: this.seq++, failFast, start, fail });
      this.queue.sort((a, b) => a.priority - b.priority || a.seq - b.seq);
      this.pump();
    });
  }

  private pump(): void {
    if (this.pumping) return;
    this.pumping = true;
    void (async () => {
      try {
        while (this.queue.length && this.active < this.o.concurrent) {
          const now = this.now();
          if (now < this.pausedUntil) {
            // Callers that have another source don't wait out a pause.
            for (const w of this.queue.filter((x) => x.failFast)) w.fail(new RateLimited(this.host, this.pausedUntil));
            this.queue.splice(0, this.queue.length, ...this.queue.filter((x) => !x.failFast));
            if (!this.queue.length) break;
            await this.sleep(this.pausedUntil - now);
            continue;
          }
          while (this.started.length && now - this.started[0] >= 60_000) this.started.shift();
          if (this.started.length >= this.o.perMinute) {
            await this.sleep(60_000 - (now - this.started[0]) + 5);
            continue;
          }
          const last = this.started[this.started.length - 1];
          if (this.o.minGapMs && last !== undefined && now - last < this.o.minGapMs) {
            await this.sleep(this.o.minGapMs - (now - last));
            continue;
          }
          const w = this.queue.shift()!;
          this.started.push(now);
          this.active++;
          w.start();
        }
      } finally {
        this.pumping = false;
      }
    })();
  }
}
