import { Injectable, inject, signal } from '@angular/core';
import { KnownLpsService } from '../known-lps/known-lps.service';
import { SolanaService } from '../solana.service';
import { Flow, FlowLevel, FlowSnapshot, LP_FLOW, binPriceSol, flowLevel, flowOver, flowText, ownBinPriceSol } from './lp-flow';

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

const POLL_MS = 60_000;
/** Your own positions' shares are read again after this long (they change only when you add or remove). */
const OWN_MS = 10 * 60_000;
/** A held pool's LPs go to Known LPs scoring this often (up to 10 new wallets each time). */
const SCORE_MS = 10 * 60_000;

/**
 * LP flow for the pools you hold: every minute, one positions read (shared with Known LPs) and one bin
 * read per pool; your own positions' shares now and then. Snapshots stay in memory (20 minutes); each poll
 * is logged to data/lp-flow (counts and SOL only) to test later whether LP exits lead dumps. Display only.
 */
@Injectable({ providedIn: 'root' })
export class LpFlowService {
  private readonly lps = inject(KnownLpsService);
  private readonly solana = inject(SolanaService);

  readonly byPool = signal<Map<string, FlowView>>(new Map());

  private tracked = new Map<string, FlowPool>();
  private readonly snaps = new Map<string, FlowSnapshot[]>();
  private readonly ownShapes = new Map<string, { at: number; shape?: { lower: number; shares: bigint[] } }>();
  private timer?: ReturnType<typeof setInterval>;
  private polling = false;
  private readonly scoredAt = new Map<string, number>();

  /** The pools to follow (your held pools); others are dropped. */
  track(pools: readonly FlowPool[]): void {
    const next = new Map(pools.map((p) => [p.pool, p]));
    const added = [...next.keys()].some((k) => !this.tracked.has(k));
    this.tracked = next;
    for (const k of [...this.snaps.keys()]) if (!next.has(k)) this.snaps.delete(k);
    if (this.byPool().size && [...this.byPool().keys()].some((k) => !next.has(k))) {
      this.byPool.set(new Map([...this.byPool()].filter(([k]) => next.has(k))));
    }
    if (!next.size) {
      clearInterval(this.timer);
      this.timer = undefined;
      return;
    }
    this.timer ??= setInterval(() => void this.poll(), POLL_MS);
    if (added) void this.poll();
  }

  private async poll(): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    try {
      for (const p of this.tracked.values()) await this.pollPool(p).catch(() => undefined);
    } finally {
      this.polling = false;
    }
  }

  private async pollPool(p: FlowPool): Promise<void> {
    const reads = this.solana.binReads;
    const [positions, liq] = await Promise.all([this.lps.positions(p.pool, POLL_MS - 5000), this.solana.binLiquidity(p.pool, POLL_MS - 5000)]);
    if (!this.tracked.has(p.pool)) return;
    const now = Date.now();
    // Score the pool's LPs now and then (Known LPs' slow lane, skipped when busy), so bots can be told apart.
    if (now - (this.scoredAt.get(p.pool) ?? 0) >= SCORE_MS) {
      this.scoredAt.set(p.pool, now);
      void this.lps.check(p.pool, { auto: true });
    }
    const mine = this.lps.mine();
    const own = [...positions].filter(([, o]) => mine.has(o)).map(([pos]) => pos);
    const others = new Map([...positions].filter(([, o]) => !mine.has(o)));
    const shapes = await this.shapes(own, now);
    const ownSol = ownBinPriceSol(liq.bins, shapes.filter((s) => !!s), p.binStep, p.solIsY);
    const otherSol = binPriceSol(liq.bins, p.binStep, p.solIsY) - ownSol;
    const list = (this.snaps.get(p.pool) ?? []).filter((s) => now - s.t <= LP_FLOW.keepMin * 60_000);
    list.push({ t: now, positions: others, otherSol });
    this.snaps.set(p.pool, list);

    const kind = (o: string) => this.lps.kind(o);
    const short = flowOver(list, now, LP_FLOW.shortMin, kind);
    const long = flowOver(list, now, LP_FLOW.longMin, kind);
    const level = flowLevel(short, long);
    const covered = Math.round((now - list[0].t) / 60_000);
    const text = level ? flowText(level, long ?? short!) : `LP flow: reading (${covered} of ${LP_FLOW.shortMin} min)`;
    this.byPool.set(new Map(this.byPool()).set(p.pool, { at: now, level, text, short, long }));
    this.log(p.pool, now, { positions: others.size, otherSol, ownSol, ownUnread: shapes.filter((s) => !s).length, short, long, level, binReads: this.solana.binReads - reads });
  }

  /** Your positions' shares (cached; a new position is read once). Undefined for one that can't be read. */
  private async shapes(own: string[], now: number): Promise<({ lower: number; shares: bigint[] } | undefined)[]> {
    for (const k of [...this.ownShapes.keys()]) if (!own.includes(k)) this.ownShapes.delete(k);
    return Promise.all(
      own.map(async (pos) => {
        const hit = this.ownShapes.get(pos);
        if (hit && now - hit.at < OWN_MS) return hit.shape;
        const r = await this.solana.positionShape(pos).catch(() => ({ error: 'unreadable' }));
        const shape = 'error' in r ? undefined : r;
        this.ownShapes.set(pos, { at: now, shape });
        return shape;
      }),
    );
  }

  /** One row per pool per minute: counts and SOL only. */
  private log(pool: string, t: number, r: { positions: number; otherSol: number; ownSol: number; ownUnread: number; short?: Flow; long?: Flow; level?: FlowLevel; binReads: number }): void {
    const w = (f?: Flow) => (f ? { opened: f.opened, closed: f.closed, botOpened: f.botOpened, botClosed: f.botClosed, knownIn: f.knownIn, knownOut: f.knownOut, netSol: +f.netSol.toFixed(3), netPct: +f.netPct.toFixed(2), spanMin: +f.spanMin.toFixed(1) } : undefined);
    const row = { id: `${pool}:${Math.floor(t / 60_000)}`, t, pool, positions: r.positions, otherSol: +r.otherSol.toFixed(3), ownSol: +r.ownSol.toFixed(3), ownUnread: r.ownUnread, short: w(r.short), long: w(r.long), level: r.level ?? 'warming', binReads: r.binReads };
    void fetch('/api/journal/lp-flow', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify([row]) }).catch(() => undefined);
  }
}
