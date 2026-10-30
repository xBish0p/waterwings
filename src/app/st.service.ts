import { Injectable, computed, inject, signal } from '@angular/core';
import { TokenRisk } from './models';
import { SettingsService } from './settings.service';
import { getJson } from './http';
import { ST_CREDITS_PER_FETCH, ST_LIMIT_PAUSE_MS, StGate, StReason, StUsage, nextDay, rollPeriod, stDue, stGate, stStopError } from './st-budget';

/** Solana Tracker's part of a token's risk, and when it was fetched. */
export type StResult = { ok: true; at: number; risk: Partial<TokenRisk> } | { ok: false; message: string; paused?: boolean };

const API = '/api/journal/st-usage';
const LOCAL = 'lp-advisor.st-usage';

const num = (v: unknown): number | undefined => {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? ''));
  return Number.isFinite(n) ? n : undefined;
};

/**
 * Solana Tracker holder data (snipers, insiders, bundlers and dev % of supply, the rugged flag),
 * fetched only when it matters (st-budget.ts) and counted against a monthly credit budget. Usage
 * is kept in data/ through the journal server (the browser's storage if it isn't running).
 */
@Injectable({ providedIn: 'root' })
export class StService {
  private readonly settings = inject(SettingsService);
  private readonly last = new Map<string, Extract<StResult, { ok: true }>>();
  private readonly inFlight = new Map<string, Promise<StResult>>();

  /** Credits used since the app was opened. */
  readonly sessionCredits = signal(0);
  readonly usage = signal<StUsage>(rollPeriod(undefined, Date.now(), 1));
  /** Bumped every minute so the gate notices a new day or period. */
  private readonly tick = signal(0);
  readonly gate = computed<StGate>(() => {
    this.tick();
    return stGate(this.usage(), this.settings.thresholds().stBudget, Date.now());
  });

  get enabled(): boolean {
    return !!this.settings.keys().solanaTracker;
  }

  constructor() {
    void this.load();
    setInterval(() => {
      this.roll();
      this.tick.update((v) => v + 1);
    }, 60_000);
  }

  /** The last data that arrived for a token, if any (no fetch). */
  peek(mint: string): Extract<StResult, { ok: true }> | undefined {
    return this.last.get(mint);
  }

  /**
   * Holder data for a token. Fetches only when the last data is too old for this reason and the
   * budget allows; otherwise returns the last data (or why there is none). One request per token at a time.
   */
  fetch(mint: string, reason: StReason, now = Date.now(), urgent = false): Promise<StResult> {
    const pending = this.inFlight.get(mint);
    if (pending) return pending;
    const prev = this.last.get(mint);
    if (!stDue(prev?.at, reason, now)) return Promise.resolve(prev!);
    if (!this.enabled) return Promise.resolve(prev ?? { ok: false, message: 'no key' });
    this.roll();
    const g = this.gate();
    if (!g.ok) return Promise.resolve(prev ?? { ok: false, message: g.message, paused: true });
    const p = this.request(mint, now, urgent).finally(() => this.inFlight.delete(mint));
    this.inFlight.set(mint, p);
    return p.then((r) => (r.ok ? r : (prev ?? r)));
  }

  clearCache(): void {
    this.last.clear();
  }

  /** Least time between two Solana Tracker requests (its free plan allows one a second). */
  gapMs = 1100;
  private readonly waiting: { urgent: boolean; go: () => void }[] = [];
  private sending = false;
  private lastSent = 0;

  /**
   * One request at a time, spaced `gapMs` apart: two at once would be refused (429). Urgent ones
   * (a check you started) go ahead of the others waiting.
   */
  private spaced<T>(send: () => Promise<T>, urgent = false): Promise<T> {
    return new Promise<T>((ok, fail) => {
      const go = () => {
        const wait = Math.max(0, this.lastSent + this.gapMs - Date.now());
        setTimeout(() => {
          this.lastSent = Date.now();
          send()
            .then(ok, fail)
            .finally(() => {
              this.sending = false;
              this.next();
            });
        }, wait);
      };
      const at = urgent ? this.waiting.findIndex((w) => !w.urgent) : -1;
      this.waiting.splice(at < 0 ? this.waiting.length : at, 0, { urgent, go });
      this.next();
    });
  }

  private next(): void {
    if (this.sending || !this.waiting.length) return;
    this.sending = true;
    this.waiting.shift()!.go();
  }

  private async request(mint: string, now: number, urgent = false): Promise<StResult> {
    const headers = { 'x-api-key': this.settings.keys().solanaTracker };
    const [token, bundlers] = await Promise.allSettled([
      this.spaced(() => getJson<any>(`https://data.solanatracker.io/tokens/${mint}`, headers), urgent),
      this.spaced(() => getJson<any>(`https://data.solanatracker.io/tokens/${mint}/bundlers`, headers), urgent),
    ]);
    const rejected = [token, bundlers].filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    const stop = rejected.map((r) => stStopError(r.reason)).find((s) => !!s);
    // A request that got an answer (other than 402 / 429) is counted as a credit.
    const answered = [token, bundlers].filter((r) => r.status === 'fulfilled' || (/answered \d+/.test(String(r.reason?.message)) && !stStopError(r.reason))).length;
    // Out of credits: until tomorrow. Rate limited: a short pause (the limit is per second).
    this.spend(answered, stop ? { until: /429/.test(stop) ? now + ST_LIMIT_PAUSE_MS : nextDay(now), reason: stop } : undefined);
    if (token.status === 'rejected' && bundlers.status === 'rejected') return { ok: false, message: String(token.reason?.message ?? token.reason), paused: !!stop };
    const risk = token.status === 'fulfilled' ? (token.value.risk ?? {}) : {};
    const result: StResult = {
      ok: true,
      at: now,
      risk: {
        bundlersPct: bundlers.status === 'fulfilled' ? num(bundlers.value.percentage) : undefined,
        snipersPct: num(risk.snipers?.totalPercentage),
        insidersPct: num(risk.insiders?.totalPercentage),
        devPct: num(risk.dev?.percentage),
        flags: risk.rugged ? ['Solana Tracker marks this token as rugged.'] : [],
        errors: rejected.map((r) => `Solana Tracker: ${r.reason?.message ?? r.reason}`),
      },
    };
    this.last.set(mint, result);
    return result;
  }

  private spend(credits: number, pause?: { until: number; reason: string }): void {
    if (!credits && !pause) return;
    this.sessionCredits.update((c) => c + credits);
    this.roll();
    this.usage.update((u) => ({ ...u, credits: u.credits + credits, ...(pause ? { pausedUntil: pause.until, pauseReason: pause.reason } : {}) }));
    void this.save();
  }

  /** Starts a new period when the renew day has passed (credits back to 0). */
  private roll(): void {
    const u = rollPeriod(this.usage(), Date.now(), this.settings.thresholds().stRenewDay);
    if (u !== this.usage()) this.usage.set(u);
  }

  private async load(): Promise<void> {
    let stored: StUsage | undefined;
    try {
      const r = await getJson<Partial<StUsage>>(`${location.origin}${API}`);
      if (typeof r.periodStart === 'number') stored = r as StUsage;
    } catch {
      try {
        stored = JSON.parse(localStorage.getItem(LOCAL) ?? 'null') ?? undefined;
      } catch {}
    }
    // Credits spent before the file was read are added on top.
    const spentHere = this.sessionCredits();
    const u = rollPeriod(stored, Date.now(), this.settings.thresholds().stRenewDay);
    this.usage.set({ ...u, credits: u.credits + spentHere });
    if (spentHere) void this.save();
  }

  private async save(): Promise<void> {
    const u = this.usage();
    try {
      localStorage.setItem(LOCAL, JSON.stringify(u));
    } catch {}
    try {
      await fetch(API, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(u) });
    } catch {}
  }
}
