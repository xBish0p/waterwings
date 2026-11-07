import { Injectable, computed, inject, signal } from '@angular/core';
import { getJson } from './http';
import { RateGate } from './rate-gate';
import { SettingsService } from './settings.service';
import { SolanaService } from './solana.service';
import { MeteoraService } from './meteora.service';
import { TrackedWallet } from './models';
import { poolPosition, rebalanceLink, runChains, verifiedChain } from './cards';
import { ClosedPosition, DammClosed, DammSummary, PositionEvent, REBALANCE_GAP_S, RunAccount, RunPath, dammNet, runAccount, runPath, Holding, HistoryProgress, WalletSummary, cumulative, dammSummary, holdings, realisedRun, summary } from './personal';

const D = 'https://dlmm.datapi.meteora.ag';
/** Meteora DAMM v2: closed positions per wallet, for the wallet's fee totals only. */
const DAMM = 'https://damm-v2.datapi.meteora.ag';
/** DAMM v2 launched in 2025; its API refuses a start time of 0, so the first read starts here (1 Jan 2024). */
const DAMM_START = 1704067200;
/** Background history reads: one at a time, spaced, well under Meteora's limits. */
const historyGate = new RateGate('Meteora history', { perMinute: 60, concurrent: 1, minGapMs: 500, pauseMs: 30_000, maxPauseMs: 300_000 });

interface StoredPool {
  pool: string;
  pair: string;
  lastClosedAt: number;
  done: boolean;
  /** When Meteora created the pool (epoch s), for "your record on pools this old". */
  created?: number;
}

/** What is kept per wallet in data/personal/<id>.json (git-ignored), through the journal server. */
interface Stored {
  v: 1;
  hawkfi: boolean;
  pools: StoredPool[];
  positions: ClosedPosition[];
  positionsKnown?: number;
  lastSync?: number;
  /** DAMM v2 closed positions, kept apart from the DLMM history: wallet totals only (no learning, no advice). */
  /** v: 3 = net valued 50/50 from the SOL side (older rows are read again). */
  damm?: { v?: number; positions: DammClosed[]; lastClosed: number };
  /**
   * HawkFi runs rebuilt from their positions' events (for the walk-away TP), the runs already read,
   * each pool's last close when it was last read (`readAt`) and pools with a run too recent to count.
   */
  runPaths?: { v: 1 | 2 | 3 | 4; runs: RunPath[]; done: string[]; readAt?: Record<string, number>; pending?: string[] };
}

export interface WalletHistory {
  status: 'off' | 'idle' | 'running' | 'done' | 'error';
  message?: string;
  progress: HistoryProgress;
  summary?: WalletSummary;
  series: [number, number][];
  /** Whether the history was read as a HawkFi wallet (rebalances chained; HawkFi's fee applies). */
  hawkfi?: boolean;
  holdings?: Holding[];
  positions?: ClosedPosition[];
  poolCreated?: Map<string, number>;
  /** DAMM v2 fees and net (wallet totals only). */
  damm?: DammSummary;
  /** HawkFi runs rebuilt from events (walk-away TP). */
  runPaths?: RunPath[];
}

const num = (v: unknown) => {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? ''));
  return Number.isFinite(n) ? n : 0;
};

/**
 * Learns from each wallet's closed positions (Meteora history): a full backfill the first time,
 * then only pools with new closes every 30 minutes. Background, resumable (saved after every few
 * pools), and stoppable. Read-only.
 */
@Injectable({ providedIn: 'root' })
export class PersonalService {
  private readonly settings = inject(SettingsService);
  private readonly solana = inject(SolanaService);
  private readonly meteora = inject(MeteoraService);
  /** Per wallet entry (its address): state for the Settings row. */
  readonly state = signal<Map<string, WalletHistory>>(new Map());
  /** Every learning wallet's holdings together, and pool creation times, for "your record" lines. */
  readonly all = computed(() => {
    const on = new Set(this.settings.wallets().filter((w) => this.enabled(w)).map((w) => w.address));
    const hs: Holding[] = [];
    const created = new Map<string, number>();
    for (const [a, h] of this.state()) {
      if (!on.has(a)) continue;
      hs.push(...(h.holdings ?? []));
      for (const [k, v] of h.poolCreated ?? []) created.set(k, v);
    }
    return { holdings: hs, poolCreated: created };
  });
  /** Every learning HawkFi wallet's rebuilt runs (the walk-away TP learns from these). */
  readonly allRuns = computed(() => {
    const on = new Set(this.settings.wallets().filter((w) => this.enabled(w)).map((w) => w.address));
    return [...this.state()].filter(([a]) => on.has(a)).flatMap(([, h]) => h.runPaths ?? []);
  });
  private readonly stopping = new Set<string>();
  private readonly running = new Set<string>();

  constructor() {
    setTimeout(() => void this.loadAll(), 3000);
    setInterval(() => void this.syncAll(), 30 * 60_000);
  }

  /** Whether a wallet learns from its history (on unless switched off). */
  enabled(w: TrackedWallet): boolean {
    return w.learn !== false;
  }

  setEnabled(w: TrackedWallet, on: boolean): void {
    this.settings.updateWallet(w.address, { learn: on });
    if (on) void this.backfill({ ...w, learn: true });
    else {
      this.stop(w);
      this.patch(w.address, { status: 'off' });
    }
  }

  /** Marks a wallet HawkFi or direct and re-reads its stored history that way (rebalances chained, fee estimate). */
  async setHawkfi(w: TrackedWallet, on: boolean): Promise<void> {
    this.settings.updateWallet(w.address, { hawkfi: on });
    const s = await this.load(w);
    if (!s || this.running.has(w.address)) return;
    s.hawkfi = on;
    await this.save(w, s);
    this.show({ ...w, hawkfi: on }, s, this.state().get(w.address)?.status ?? 'idle');
  }

  /** The realised part of the current run in a pool (closed positions since the run started), from the stored history. */
  run(walletAddress: string, pool: string, sinceMs: number): ReturnType<typeof realisedRun> {
    const ps = this.state().get(walletAddress)?.positions;
    return ps ? realisedRun(ps, pool, sinceMs / 1000) : undefined;
  }

  /**
   * Re-reads closed positions for pools you hold right now (at most every 5 minutes per pool), so a
   * HawkFi run's realised result is current. One call per held pool.
   */
  async refreshHeld(held: { wallet: TrackedWallet; pool: string; positions?: string[]; depositUsd?: number }[]): Promise<void> {
    for (const { wallet: w, pool, positions, depositUsd } of held) {
      if (!this.enabled(w)) continue;
      const key = `${w.address}:${pool}`;
      // Every 5 minutes, or at once when the open positions changed (a HawkFi rebalance) or money was
      // added to or taken from one (Meteora's deposit total moved: AMD showed a 0.5 SOL add as +65%).
      const sig = (positions ?? []).slice().sort().join(',') + (depositUsd !== undefined ? `|${Math.round(depositUsd * 100)}` : '');
      const moved = sig !== (this.heldSig.get(key) ?? sig);
      this.heldSig.set(key, sig);
      // A read taken mid-rebalance is tried again on the next refresh.
      if (!moved && !this.unsettled.has(key) && Date.now() - (this.heldAt.get(key) ?? 0) < 5 * 60_000) continue;
      this.heldAt.set(key, Date.now());
      try {
        const owner = w.owner ?? (await this.solana.resolve(w.address)).owner;
        // The open run first (the card's PnL), ahead of any history reading.
        if (w.hawkfi) await this.refreshRun(w, owner, pool, moved, depositUsd).catch(() => undefined);
        // The stored history is left to the backfill while it runs.
        if (this.running.has(w.address)) continue;
        const s = await this.load(w);
        if (!s) continue;
        const pair = s.pools.find((p) => p.pool === pool)?.pair ?? '';
        const fresh = await this.poolPositions(owner, pool, pair);
        s.positions = [...s.positions.filter((x) => x.pool !== pool), ...fresh];
        await this.save(w, s);
        this.show(w, s, this.state().get(w.address)?.status ?? 'idle');
      } catch {
        // Next time.
      }
    }
  }
  private readonly heldAt = new Map<string, number>();
  private readonly heldSig = new Map<string, string>();

  /** Each held HawkFi run's own money (fresh capital, what left, claims), from its positions' events; by open position. */
  readonly runs = signal<Map<string, RunAccount & RunInfo>>(PersonalService.loadRuns());
  /** The open positions' latest events, and runs whose last read was mid-rebalance (not used). */
  private readonly openEvents = new Map<string, PositionEvent[]>();
  readonly unsettled = new Set<string>();
  /** Events of closed positions don't change: read once. */
  private readonly closedEvents = new Map<string, PositionEvent[]>();

  /**
   * Reads the current runs in a pool: one per open position (cards.ts runChains), each the open position
   * and the ones it replaced, so two positions in one pool keep their own money. Keyed by the open
   * position's address.
   */
  /** `depositUsd`: the pool's deposit total (Meteora's portfolio) now, kept on each run to tell when it's out of date. */
  private async refreshRun(w: TrackedWallet, owner: string, pool: string, moved = false, depositUsd?: number): Promise<void> {
    // Shared with the card split (MeteoraService): one read per pool per refresh.
    // Just after a change, a newer list than the shared one (it may predate the change).
    const r = await this.meteora.poolPnl(pool, owner, moved ? 0 : undefined);
    const solUsd = num(r.solPrice);
    const raw = new Map<string, any>((r.positions ?? []).map((p: any) => [String(p.positionAddress), p]));
    const chains = runChains([...raw.values()].map(poolPosition));
    if (!chains.size || !solUsd) return;
    let unsettled = false;
    const next = new Map(this.runs());
    for (const [head, candidates] of chains) {
      // Each position's events (closed ones read afresh and kept only once complete), then the run cut at
      // the first close-reopen that wasn't one rebalance (cards.ts verifiedChain): timing only picks the
      // candidates, the transaction or block decides.
      const byPos = new Map<string, PositionEvent[]>();
      let incomplete = false;
      for (const { address: addr } of candidates) {
        const closed = !!raw.get(addr)?.isClosed;
        let evs = closed ? this.closedEvents.get(addr) : undefined;
        if (!evs) {
          // A closed position is read afresh (a shared read from before it closed lacks its last remove).
          const h = await this.meteora.history(addr, closed ? 0 : undefined);
          evs = (h.events ?? []).map(toEvent);
          // Kept for good only once its closing remove is in (Diamond: a closed position read without it
          // left the money it moved out of the run, and the next position's add counted as new money:
          // −42% at +35%).
          if (closed && !closedComplete(evs!, num(raw.get(addr)?.closedAt))) {
            incomplete = true;
            break;
          }
          if (closed) this.closedEvents.set(addr, evs!);
        }
        if (!closed) this.openEvents.set(addr, evs!);
        byPos.set(addr, evs!);
      }
      const verified = incomplete ? undefined : verifiedChain(candidates.map((p) => p.address), (a) => byPos.get(a));
      if (!verified || verified.unknown) {
        unsettled = true;
        continue;
      }
      const chain = verified.chain;
      const events = chain.flatMap((a) => byPos.get(a) ?? []);
      // When the run began (its oldest position), and whether it goes on past the 100 newest positions read.
      const oldest = candidates.find((p) => p.address === chain.at(-1))!;
      const offEnd = chain.length === candidates.length && raw.size >= 100 && oldest.created <= Math.min(...[...raw.values()].map((p: any) => num(p.createdAt)));
      const last = [...events].reverse().find((e) => e.x > 0 && e.xUsd > 0);
      // Mid-rebalance: Meteora may have the old position's remove but not yet the new one's add, which
      // would count that money twice (out of the run and in the new position). Keep the last good read.
      const acct = runAccount(events, solUsd);
      const tail = [...events].sort((a, b) => a.t - b.t || Number(a.type === 'add') - Number(b.type === 'add')).at(-1);
      const openHasAdd = !!this.openEvents.get(head)?.some((e) => e.type === 'add');
      // A recent remove of a real share of the run with no add after it (dust removes don't count).
      const removedSol = tail ? tail.y + (tail.x > 0 ? tail.xUsd / solUsd : 0) : 0;
      const removeUnmatched = tail?.type === 'remove' && Date.now() - tail.t < 5 * 60_000 && removedSol > 0.2 * acct.freshSol;
      if (!openHasAdd || removeUnmatched) {
        unsettled = true;
        continue;
      }
      next.set(head, { ...acct, tokenPriceSol: last ? last.xUsd / solUsd / last.x : 0, positions: chain.length, at: Date.now(), open: head, depositUsd, start: oldest.created * 1000, oldest: oldest.address, offEnd });
    }
    if (unsettled) this.unsettled.add(`${w.address}:${pool}`);
    else this.unsettled.delete(`${w.address}:${pool}`);
    this.runs.set(next);
    this.saveRuns();
  }

  private async poolPositions(owner: string, pool: string, pair: string): Promise<ClosedPosition[]> {
    const fresh: ClosedPosition[] = [];
    for (let page = 1; page <= 20; page++) {
      const r = page === 1 ? await this.meteora.poolPnl(pool, owner) : await this.get<any>(`${D}/positions/${pool}/pnl?user=${owner}&page=${page}&page_size=100`);
      for (const x of r.positions ?? []) {
        if (!x.isClosed || !x.closedAt || !x.createdAt) continue;
        fresh.push({ pool, pair, created: num(x.createdAt), closed: num(x.closedAt), depositSol: num(x.allTimeDeposits?.total?.sol), withdrawSol: num(x.allTimeWithdrawals?.total?.sol), feesSol: num(x.allTimeFees?.total?.sol), feesUsd: num(x.allTimeFees?.total?.usd) });
      }
      if (!r.hasNext) break;
    }
    return fresh;
  }

  stop(w: TrackedWallet): void {
    if (this.running.has(w.address)) this.stopping.add(w.address);
  }

  /** Reads stored history for every wallet (no network). */
  private async loadAll(): Promise<void> {
    for (const w of this.settings.wallets()) {
      if (!this.enabled(w)) {
        this.patch(w.address, { status: 'off' });
        continue;
      }
      const s = await this.load(w);
      this.show(w, s, s && s.pools.length && s.pools.every((p) => p.done) ? 'done' : 'idle');
    }
    void this.syncAll();
  }

  /** Every enabled wallet: catch up (new wallets in full, others only pools with new closes). */
  private async syncAll(): Promise<void> {
    for (const w of this.settings.wallets()) if (this.enabled(w)) await this.backfill(w);
  }

  async backfill(w: TrackedWallet): Promise<void> {
    if (this.running.has(w.address)) return;
    this.running.add(w.address);
    this.stopping.delete(w.address);
    let s: Stored = (await this.load(w)) ?? { v: 1, hawkfi: w.hawkfi, pools: [], positions: [] };
    this.show(w, s, 'running');
    try {
      const owner = w.owner ?? (await this.solana.resolve(w.address)).owner;
      s.hawkfi = w.hawkfi;
      // Pools with closed positions (newest first), and any with closes newer than we have.
      const known = new Map(s.pools.map((p) => [p.pool, p] as const));
      let positionsKnown = 0;
      for (let page = 1; page <= 20; page++) {
        const r = await this.get<any>(`${D}/portfolio?user=${owner}&days_back=365&page_size=50&page=${page}`);
        positionsKnown = num(r.totalPositions) || positionsKnown;
        for (const p of r.pools ?? []) {
          const last = num(p.lastClosedAt);
          const prev = known.get(p.poolAddress);
          known.set(p.poolAddress, { ...prev, pool: p.poolAddress, pair: `${p.tokenX}-${p.tokenY}`, lastClosedAt: last, done: !!prev?.done && prev.lastClosedAt >= last });
        }
        if (!r.hasNext) break;
      }
      s = { ...s, pools: [...known.values()].sort((a, b) => b.lastClosedAt - a.lastClosedAt), positionsKnown };
      this.show(w, s, 'running');
      let sinceSave = 0;
      for (const p of s.pools.filter((x) => !x.done)) {
        if (this.stopping.has(w.address)) break;
        const fresh = await this.poolPositions(owner, p.pool, p.pair);
        s.positions = [...s.positions.filter((x) => x.pool !== p.pool), ...fresh];
        p.done = true;
        this.show(w, s, 'running');
        if (++sinceSave >= 5) {
          sinceSave = 0;
          await this.save(w, s);
        }
      }
      // Pool creation times, 50 pools a call, for pools that don't have one yet.
      const missing = s.pools.filter((p) => !p.created);
      for (let i = 0; i < missing.length && !this.stopping.has(w.address); i += 50) {
        const chunk = missing.slice(i, i + 50);
        const r = await this.get<any>(`${D}/pools?page_size=${chunk.length}&filter_by=${encodeURIComponent(`pool_address=[${chunk.map((p) => p.pool).join(',')}]`)}`).catch(() => undefined);
        const byAddr = new Map<string, any>((r?.data ?? []).map((x: any) => [x.address, x] as const));
        for (const p of chunk) {
          const c = num(byAddr.get(p.pool)?.created_at);
          if (c) p.created = c > 1e12 ? c / 1000 : c;
        }
      }
      // HawkFi runs from their events, for the walk-away TP (new closed runs only after the first read).
      if (s.hawkfi && !this.stopping.has(w.address)) await this.syncRunPaths(w, owner, s).catch(() => undefined);
      // DAMM v2 fees for the wallet totals (its own store; a failure leaves the DLMM history alone).
      if (!this.stopping.has(w.address)) await this.syncDamm(owner, s).catch(() => undefined);
      s.lastSync = Date.now();
      await this.save(w, s);
      const stopped = this.stopping.has(w.address);
      this.show(w, s, stopped ? 'idle' : 'done', stopped ? 'Stopped; resumes from here.' : undefined);
    } catch (e: any) {
      await this.save(w, s).catch(() => undefined);
      this.show(w, s, 'error', String(e?.message ?? e));
    } finally {
      this.running.delete(w.address);
      this.stopping.delete(w.address);
    }
  }

  /** Rebuilds closed HawkFi runs from their positions' events: one call per pool, one per new position. */
  private async syncRunPaths(w: TrackedWallet, owner: string, s: Stored): Promise<void> {
    // v4: a run is positions linked by the same transaction or block (v3 used a 10 s gap, v2 90 s, v1
    // 15 minutes): read again once, through the history gate (about one call a second).
    const rp = s.runPaths?.v === 4 ? s.runPaths : { v: 4 as const, runs: [] as RunPath[], done: [] as string[] };
    const done = new Set(rp.done);
    const pending = new Set(rp.pending ?? []);
    const fee = this.settings.thresholds().hawkfiFeePct;
    let sinceSave = 0;
    // A pool is read again only when it has closes newer than its last read, or a run that was still
    // too recent to count then (every pool used to be read every 30 minutes: ~300 calls an hour).
    const readAt = { ...(rp.readAt ?? {}) };
    for (const p of s.pools) {
      if (this.stopping.has(w.address)) break;
      if (readAt[p.pool] !== undefined && readAt[p.pool] >= p.lastClosedAt && !rp.pending?.includes(p.pool)) continue;
      const ps: any[] = [];
      for (let page = 1; page <= 10; page++) {
        const r = await this.get<any>(`${D}/positions/${p.pool}/pnl?user=${owner}&page=${page}&page_size=100&status=closed`);
        ps.push(...(r.positions ?? []));
        if (!r.hasNext) break;
      }
      ps.sort((a, b) => num(a.createdAt) - num(b.createdAt));
      pending.delete(p.pool);
      readAt[p.pool] = p.lastClosedAt;
      const chains: any[][] = [];
      for (const x of ps) {
        const c = chains.at(-1);
        if (c && num(x.createdAt) - Math.max(...c.map((q) => num(q.closedAt))) <= REBALANCE_GAP_S) c.push(x);
        else chains.push([x]);
      }
      for (const c of chains) {
        const key = String(c[0].positionAddress);
        // A run that closed in the last 20 minutes may still be continuing: read it next time.
        if (done.has(key)) continue;
        if (Date.now() / 1000 - Math.max(...c.map((q) => num(q.closedAt))) < 1200) {
          pending.add(p.pool);
          continue;
        }
        // Each position's events; a candidate run split wherever a close and the next open weren't one
        // rebalance (cards.ts rebalanceLink). A link that can't be judged leaves the run for next time.
        const byPos = new Map<string, PositionEvent[]>();
        for (const x of c) byPos.set(String(x.positionAddress), ((await this.get<any>(`${D}/positions/${x.positionAddress}/historical?order_direction=asc`)).events ?? []).map(toEvent));
        const parts: any[][] = [[c[0]]];
        let unknown = false;
        for (let k = 1; k < c.length; k++) {
          const link = rebalanceLink(byPos.get(String(c[k - 1].positionAddress)) ?? [], byPos.get(String(c[k].positionAddress)) ?? []);
          if (link === undefined) unknown = true;
          if (link) parts.at(-1)!.push(c[k]);
          else parts.push([c[k]]);
        }
        if (unknown) {
          pending.add(p.pool);
          continue;
        }
        for (const part of parts) {
          const events = part.flatMap((x) => (byPos.get(String(x.positionAddress)) ?? []).map((e) => ({ ...e, pos: String(x.positionAddress), yUsd: e.yUsd ?? 0 })));
          const run = runPath(String(part[0].positionAddress), events, /^SOL-/.test(p.pair), fee);
          if (run) rp.runs.push(run);
        }
        rp.done.push(key);
        done.add(key);
        if (++sinceSave >= 10) {
          sinceSave = 0;
          s.runPaths = { ...rp, readAt, pending: [...pending] };
          await this.save(w, s);
          this.show(w, s, 'running');
        }
      }
    }
    s.runPaths = { ...rp, readAt, pending: [...pending] };
  }

  /** Closed DAMM v2 positions since the last one read (all of them the first time), 100 a call. */
  private async syncDamm(owner: string, s: Stored): Promise<void> {
    const damm = s.damm?.v === 3 ? s.damm : { v: 3, positions: [] as DammClosed[], lastClosed: 0 };
    const seen = new Set(damm.positions.map((p) => `${p.pool}:${p.created}:${p.closed}`));
    const sum = (a: any) => num(a?.amount_x_sol) + num(a?.amount_y_sol);
    const SOL = 'So11111111111111111111111111111111111111112';
    let cursor: string | undefined;
    for (let page = 0; page < 200; page++) {
      const q = `limit=100&start_time=${damm.lastClosed ? damm.lastClosed - 60 : DAMM_START}&end_time=${Math.floor(Date.now() / 1000)}${cursor ? `&next_cursor=${encodeURIComponent(cursor)}` : ''}`;
      const r = await this.get<any>(`${DAMM}/wallets/${owner}/closed_positions?${q}`);
      for (const x of r.data ?? []) {
        const p: DammClosed = {
          pool: String(x.pool_address ?? ''),
          name: String(x.pool_name ?? ''),
          created: num(x.created_at),
          closed: num(x.closed_at),
          feesSol: sum(x.total_claimed_fees),
          feesUsd: num(x.total_claimed_fees?.amount_x_usd) + num(x.total_claimed_fees?.amount_y_usd),
          netSol: 0,
        };
        // Which side is SOL (DAMM v2 positions open 50/50; the other side is valued at entry).
        const solX = x.token_x?.address === SOL;
        const solY = x.token_y?.address === SOL;
        const side = (a: any) => ({
          sol: solX ? num(a?.amount_x) : solY ? num(a?.amount_y) : 0,
          tokens: solX ? num(a?.amount_y) : solY ? num(a?.amount_x) : 0,
          tokensSol: solX ? num(a?.amount_y_sol) : solY ? num(a?.amount_x_sol) : sum(a),
          usd: num(a?.amount_x_usd) + num(a?.amount_y_usd),
        });
        const v = dammNet({ solSide: solX || solY, deposits: side(x.total_deposits), withdraws: side(x.total_withdraws), splitIn: side(x.total_split_in), splitOut: side(x.total_split_out), fees: side(x.total_claimed_fees), pnlSol: num(x.pnl_sol) });
        p.netSol = v.netSol;
        if (v.flag) p.flag = v.flag;
        if (v.note) p.note = v.note;
        if (p.closed > 1e12) p.closed /= 1000;
        if (p.created > 1e12) p.created /= 1000;
        const k = `${p.pool}:${p.created}:${p.closed}`;
        if (seen.has(k)) continue;
        seen.add(k);
        damm.positions.push(p);
      }
      cursor = r.next_cursor || undefined;
      if (!cursor || !(r.data ?? []).length) break;
    }
    damm.lastClosed = Math.max(damm.lastClosed, ...damm.positions.map((p) => p.closed));
    s.damm = damm;
  }

  private get<T>(url: string, priority?: number): Promise<T> {
    return historyGate.run<T>(url, () => getJson<T>(url), priority !== undefined ? { priority } : {}, (e) => /answered 429/.test(String((e as Error)?.message)));
  }

  /** The open runs' accounts are kept in this browser, so the card's PnL shows at once after a reload. */
  private saveRuns(): void {
    try {
      localStorage.setItem('lp-close-advisor-run-accounts', JSON.stringify([...this.runs()]));
    } catch {}
  }
  private static loadRuns(): Map<string, RunAccount & RunInfo> {
    try {
      const m = new Map<string, RunAccount & RunInfo>(JSON.parse(localStorage.getItem('lp-close-advisor-run-accounts') ?? '[]'));
      // Older than a day: a different run by now.
      for (const [k, v] of m) if (Date.now() - v.at > 86_400_000) m.delete(k);
      return m;
    } catch {
      return new Map();
    }
  }

  private show(w: TrackedWallet, s: Stored | undefined, status: WalletHistory['status'], message?: string): void {
    if (!s) return this.patch(w.address, { status, message, progress: { poolsKnown: 0, poolsDone: 0, positionsDone: 0 }, series: [] });
    const hs = holdings(s.positions, s.hawkfi);
    const opens = s.positions.map((p) => p.created);
    const closes = s.pools.map((p) => p.lastClosedAt).filter((x) => x > 0);
    this.patch(w.address, {
      status,
      message,
      progress: {
        poolsKnown: s.pools.length,
        poolsDone: s.pools.filter((p) => p.done).length,
        positionsKnown: s.positionsKnown,
        positionsDone: s.positions.length,
        backTo: opens.length ? Math.min(...opens) : undefined,
        earliestAvailable: closes.length ? Math.min(...closes) : undefined,
      },
      summary: summary(hs, s.positions),
      hawkfi: s.hawkfi,
      series: cumulative(hs),
      holdings: hs,
      positions: s.positions,
      poolCreated: new Map(s.pools.filter((p) => p.created).map((p) => [p.pool, p.created!] as const)),
      damm: s.damm?.positions.length ? dammSummary(s.damm.positions) : undefined,
      runPaths: s.runPaths?.runs,
    });
  }

  private patch(address: string, p: Partial<WalletHistory>): void {
    this.state.update((m) => {
      const prev = m.get(address) ?? { status: 'idle' as const, progress: { poolsKnown: 0, poolsDone: 0, positionsDone: 0 }, series: [] };
      return new Map(m).set(address, { ...prev, ...p });
    });
  }

  /** The file id for a wallet: a hash, so the address isn't in the file name. */
  private async id(w: TrackedWallet): Promise<string> {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(w.address));
    return [...new Uint8Array(buf)].slice(0, 8).map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  private async load(w: TrackedWallet): Promise<Stored | undefined> {
    try {
      const r = await fetch(`/api/journal/personal/${await this.id(w)}`);
      if (!r.ok) return undefined;
      const s = await r.json();
      return s && s.v === 1 ? (s as Stored) : undefined;
    } catch {
      return undefined;
    }
  }

  private async save(w: TrackedWallet, s: Stored): Promise<void> {
    await fetch(`/api/journal/personal/${await this.id(w)}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(s) });
  }
}

/** Whether a closed position's events include its closing remove (at or after its close, a minute's slack). */
export function closedComplete(events: PositionEvent[], closedAtS: number): boolean {
  if (!closedAtS) return events.some((e) => e.type === 'remove');
  return events.some((e) => e.type === 'remove' && e.t >= closedAtS * 1000 - 60_000);
}

/** A held run's account plus what the cards need from it. */
export interface RunInfo {
  tokenPriceSol: number;
  positions: number;
  at: number;
  open?: string;
  /** The pool's deposit total (Meteora's portfolio) when this run was read, to tell when it's out of date. */
  depositUsd?: number;
  /** When the run began (its oldest position opened), epoch ms, and that position's address. */
  start?: number;
  oldest?: string;
  /** The run goes back past the 100 newest positions read: its start is traced further another way. */
  offEnd?: boolean;
}

/** One Meteora position event, with its transaction and slot (to tell a rebalance from a new position). */
function toEvent(e: any): PositionEvent {
  return { type: String(e.eventType), t: num(e.blockTime), x: num(e.amountX), y: num(e.amountY), xUsd: num(e.amountXUsd), yUsd: num(e.amountYUsd), sig: e.signature ? String(e.signature) : undefined, slot: e.slot !== undefined ? num(e.slot) : undefined };
}
