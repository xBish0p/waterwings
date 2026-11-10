import { Injectable, inject, signal } from '@angular/core';
import { KnownLpsService } from '../known-lps/known-lps.service';
import { usage } from '../usage';
import { Flow, FlowLevel, FlowReading, LP_FLOW, flowLevel, flowOver, flowText } from './lp-flow';

/** A held pool to follow. */
export interface FlowPool {
  pool: string;
  binStep: number;
  /** SOL is the pool's Y token (most pools); otherwise X. */
  solIsY: boolean;
}

export interface FlowView {
  at: number;
  /** Undefined while the windows warm up. */
  level?: FlowLevel;
  text: string;
  short?: Flow;
  long?: Flow;
}

/** How often the app reads the server's readings (local, cheap). The server itself reads the chain every minute. */
const READ_MS = 20_000;
/** The server forgets pools it isn't reminded of for 10 minutes; reminded this often. */
const REMIND_MS = 2 * 60_000;
/** A held pool's LPs go to Known LPs scoring this often (up to 10 new wallets each time). */
const SCORE_MS = 10 * 60_000;

/**
 * LP flow for the pools you hold. The local journal server reads each pool every minute (a background
 * tab only gets a timer every few minutes); this tells it which pools and which owners are yours, reads
 * the readings back, works out the 5- and 15-minute flow, shows it and logs counts to data/lp-flow.
 * The server's RPC calls are added to the usage ledger under their own names. Display only.
 */
@Injectable({ providedIn: 'root' })
export class LpFlowService {
  private readonly lps = inject(KnownLpsService);

  readonly byPool = signal<Map<string, FlowView>>(new Map());
  /** False when the local server doesn't answer (an older one still running: restart npm start). */
  readonly serverOk = signal(true);

  private tracked = new Map<string, FlowPool>();
  private readonly readings = new Map<string, FlowReading[]>();
  private readonly scoredAt = new Map<string, number>();
  private timer?: ReturnType<typeof setInterval>;
  private remindedAt = 0;
  private lastSig = '';
  private calls?: { positions: number; bins: number; shapes: number };

  /** The pools to follow (your held pools); others are dropped. */
  track(pools: readonly FlowPool[]): void {
    this.tracked = new Map(pools.map((p) => [p.pool, p]));
    for (const k of [...this.readings.keys()]) if (!this.tracked.has(k)) this.readings.delete(k);
    if ([...this.byPool().keys()].some((k) => !this.tracked.has(k))) this.byPool.set(new Map([...this.byPool()].filter(([k]) => this.tracked.has(k))));
    void this.remind(true);
    if (!this.tracked.size) {
      clearInterval(this.timer);
      this.timer = undefined;
      return;
    }
    this.timer ??= setInterval(() => void this.tick(), READ_MS);
  }

  private async tick(): Promise<void> {
    await this.remind(false);
    await this.read();
  }

  /** Tells the server what to follow (on a change, and every two minutes so it keeps going). */
  private async remind(changed: boolean): Promise<void> {
    const body = { pools: [...this.tracked.values()], own: [...this.lps.mine()] };
    const sig = JSON.stringify(body);
    if (!changed && sig === this.lastSig && Date.now() - this.remindedAt < REMIND_MS) return;
    this.lastSig = sig;
    this.remindedAt = Date.now();
    try {
      const res = await fetch('/api/journal/lp-flow-track', { method: 'POST', headers: { 'content-type': 'application/json' }, body: sig });
      this.serverOk.set(res.ok);
    } catch {
      this.serverOk.set(false);
    }
  }

  private async read(): Promise<void> {
    let state: { pools: Record<string, FlowReading[]>; calls: { positions: number; bins: number; shapes: number } };
    try {
      const since = Math.min(...[...this.tracked.keys()].map((p) => this.readings.get(p)?.at(-1)?.t ?? 0));
      const res = await fetch(`/api/journal/lp-flow-state?since=${Number.isFinite(since) ? since : 0}`);
      if (!res.ok) return this.serverOk.set(false);
      state = await res.json();
      this.serverOk.set(true);
    } catch {
      return this.serverOk.set(false);
    }
    this.countCalls(state.calls);
    const now = Date.now();
    for (const [pool, rows] of Object.entries(state.pools ?? {})) {
      if (!this.tracked.has(pool)) continue;
      const list = this.readings.get(pool) ?? [];
      const last = list.at(-1)?.t ?? 0;
      const fresh = rows.filter((r) => r.t > last);
      if (!fresh.length) continue;
      list.push(...fresh);
      this.readings.set(pool, list.filter((r) => now - r.t <= LP_FLOW.keepMin * 60_000));
      for (const r of fresh) this.show(pool, r.t);
      this.score(pool, now);
    }
  }

  /** Works out and shows a pool's flow as of reading `t`, and logs it. */
  private show(pool: string, t: number): void {
    const list = (this.readings.get(pool) ?? []).filter((r) => r.t <= t);
    const kind = (o: string) => this.lps.kind(o);
    const short = flowOver(list, t, LP_FLOW.shortMin, kind);
    const long = flowOver(list, t, LP_FLOW.longMin, kind);
    const level = flowLevel(short, long);
    const covered = Math.round((t - list[0].t) / 60_000);
    const text = level ? flowText(level, long ?? short!) : `LP flow: reading (${covered} of ${LP_FLOW.shortMin} min)`;
    this.byPool.set(new Map(this.byPool()).set(pool, { at: t, level, text, short, long }));
    const cur = list.at(-1)!;
    this.log(pool, t, { positions: cur.positions, otherSol: cur.otherSol, ownSol: cur.ownSol, ownUnread: cur.ownUnread, short, long, level });
  }

  /** The pool's LPs go to Known LPs scoring now and then (its slow lane, skipped when busy). */
  private score(pool: string, now: number): void {
    if (now - (this.scoredAt.get(pool) ?? 0) < SCORE_MS) return;
    this.scoredAt.set(pool, now);
    void this.lps.check(pool, { auto: true });
  }

  /** The server's RPC calls since the last read, into the usage ledger under their own names. */
  private countCalls(c: { positions: number; bins: number; shapes: number } | undefined): void {
    if (!c) return;
    const p = this.calls;
    this.calls = c;
    if (!p || c.positions < p.positions) return;
    const add = (purpose: string, n: number) => n > 0 && usage.record('Solana RPC', purpose, 'sent', n);
    add('getProgramAccounts (LP positions, server)', c.positions - p.positions);
    add('getProgramAccounts (LP flow bins, server)', c.bins - p.bins);
    add('getMultipleAccounts (LP flow yours, server)', c.shapes - p.shapes);
  }

  /** One row per pool per reading: counts and SOL only. */
  private log(pool: string, t: number, r: { positions: number; otherSol: number; ownSol: number; ownUnread: number; short?: Flow; long?: Flow; level?: FlowLevel }): void {
    const w = (f?: Flow) =>
      f ? { opened: f.opened, closed: f.closed, rebalances: f.rebalances, scalperOpened: f.scalperOpened, scalperClosed: f.scalperClosed, knownIn: f.knownIn, knownOut: f.knownOut, netSol: +f.netSol.toFixed(3), netPct: +f.netPct.toFixed(2), spanMin: +f.spanMin.toFixed(1) } : undefined;
    const row = { id: `${pool}:${Math.floor(t / 60_000)}`, t, pool, positions: r.positions, otherSol: +r.otherSol.toFixed(3), ownSol: +r.ownSol.toFixed(3), ownUnread: r.ownUnread, short: w(r.short), long: w(r.long), level: r.level ?? 'warming', via: 'server', rules: 2 };
    void fetch('/api/journal/lp-flow', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify([row]) }).catch(() => undefined);
  }
}
