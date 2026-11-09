import { Injectable, inject, signal } from '@angular/core';
import { getJson, postJson } from '../http';
import { RateGate } from '../rate-gate';
import { DEFAULT_RPC, base58 } from '../solana.service';
import { SettingsService } from '../settings.service';
import { LpScore, LpSummary, isBot, isWinning, scoreFromPortfolio, summarize } from './known-lps';

const DLMM_PROGRAM = 'LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo';
/** A position account's type tag (its first 8 bytes), so other accounts that name the pool are left out. */
const POSITION_TAG = base58(Uint8Array.from([0x75, 0xb0, 0xd4, 0xc7, 0xf5, 0xb4, 0x85, 0xb6]));
/** New owners scored per pool check (one Meteora call each, through their own slow gate). */
export const SCORES_PER_CHECK = 10;
/** A score is kept this long. */
const SCORE_MS = 3 * 86_400_000;
/** A pool's owner list is kept this long. */
const OWNERS_MS = 5 * 60_000;

/** Whether a check may start scoring: auto checks only when the lane is idle, checks on screen beside at most one other loop. */
export function scoringAllowed(loops: number, auto: boolean): boolean {
  return loops < (auto ? 1 : 2);
}
const gate = new RateGate('Meteora (LP scores)', { perMinute: 30, concurrent: 1, minGapMs: 1000, pauseMs: 30_000, maxPauseMs: 300_000 });

/**
 * Who else is LPing a pool, from the chain (one getProgramAccounts on the DLMM program, owner field only),
 * and their 30-day record from Meteora, scored a few at a time and kept for days. Wallets stay in this
 * browser; the journal gets counts only. Display and log only.
 */
@Injectable({ providedIn: 'root' })
export class KnownLpsService {
  private readonly settings = inject(SettingsService);

  /** Wallets you add yourself (e.g. from the Pool Party leaderboard): known winners wherever they LP. */
  readonly listed = signal<string[]>(this.load<string[]>('lp-close-advisor-known-lps', []));
  readonly scores = signal<Map<string, LpScore>>(new Map(this.load<[string, LpScore][]>('lp-close-advisor-lp-scores', []).filter(([, s]) => Date.now() - s.at < SCORE_MS)));
  /** Each checked pool's summary. */
  readonly byPool = signal<Map<string, LpSummary & { at: number }>>(new Map());

  private readonly positionsCache = new Map<string, { at: number; pending: boolean; value: Promise<Map<string, string>> }>();
  private readonly scoring = new Set<string>();
  private readonly logged = new Set<string>();
  /** Scoring loops running now. */
  private loops = 0;

  addListed(address: string): void {
    const a = address.trim();
    if (!a || this.listed().includes(a)) return;
    this.listed.set([...this.listed(), a]);
    this.save('lp-close-advisor-known-lps', this.listed());
  }
  removeListed(address: string): void {
    this.listed.set(this.listed().filter((x) => x !== address));
    this.save('lp-close-advisor-known-lps', this.listed());
  }

  /**
   * The pool's open positions and their owners (position → owner), from one getProgramAccounts on the DLMM
   * program: position accounts only (by their type tag), owner field only. Shared by Known LPs (five
   * minutes old is fine) and LP flow (a minute); one read in flight per pool.
   */
  positions(pool: string, maxAgeMs = OWNERS_MS): Promise<Map<string, string>> {
    const hit = this.positionsCache.get(pool);
    if (hit && (Date.now() - hit.at < maxAgeMs || hit.pending)) return hit.value;
    const body = { jsonrpc: '2.0', id: 1, method: 'getProgramAccounts', params: [DLMM_PROGRAM, { encoding: 'base64', dataSlice: { offset: 40, length: 32 }, filters: [{ memcmp: { offset: 0, bytes: POSITION_TAG } }, { memcmp: { offset: 8, bytes: pool } }] }] };
    const entry = { at: Date.now(), pending: true, value: Promise.resolve(new Map<string, string>()) };
    entry.value = postJson<any>(DEFAULT_RPC, body).then((r) => {
      if (r.error) throw new Error(`Solana RPC: ${r.error.message ?? 'error'}`);
      const m = new Map<string, string>();
      for (const a of r.result ?? []) m.set(a.pubkey, base58(Uint8Array.from(atob(a.account.data[0]), (c) => c.charCodeAt(0))));
      entry.at = Date.now();
      return m;
    });
    entry.value.then(() => (entry.pending = false), () => this.positionsCache.delete(pool));
    this.positionsCache.set(pool, entry);
    return entry.value;
  }

  /** The pool's open-position owners (cached five minutes). */
  owners(pool: string): Promise<string[]> {
    return this.positions(pool).then((m) => [...new Set(m.values())]);
  }

  /** What kind of LP a wallet is, for LP flow: a bot, a known winner, or other. */
  kind(owner: string): 'bot' | 'known' | 'other' {
    const s = this.scores().get(owner);
    if (s && isBot(s)) return 'bot';
    return this.listed().includes(owner) || (s && isWinning(s)) ? 'known' : 'other';
  }

  /** Your own wallets and position owners: never counted. */
  mine(): Set<string> {
    return new Set(this.settings.wallets().flatMap((w) => [w.address, ...(w.owner ? [w.owner] : [])]));
  }

  /**
   * Reads a pool's LPs, shows and logs the summary as it stands, then scores up to SCORES_PER_CHECK new
   * owners in the background. Logged at once, not after scoring: in a background tab the scoring lane
   * runs about one call a minute. Runs for checks on screen and for Ting / Smart LP auto checks (`auto`).
   * Scoring is skipped while the lane is busy (one loop for auto checks, two in all), so auto checks can't
   * pile up a queue; the owner read and the log still happen.
   */
  async check(pool: string, opts: { auto?: boolean } = {}): Promise<void> {
    const owners = await this.owners(pool).catch(() => undefined);
    if (!owners) return;
    const mine = this.mine();
    this.show(pool, owners, mine);
    this.log(pool, opts.auto ? 'auto' : 'screen');
    if (!scoringAllowed(this.loops, !!opts.auto)) return;
    const todo = owners.filter((o) => !mine.has(o) && !this.scores().has(o) && !this.listed().includes(o) && !this.scoring.has(o)).slice(0, SCORES_PER_CHECK);
    if (!todo.length) return;
    this.loops++;
    try {
      for (const o of todo) {
        this.scoring.add(o);
        try {
          const r = await gate.run<any>(`lp ${o}`, () => getJson<any>(`https://dlmm.datapi.meteora.ag/portfolio?user=${o}&days_back=30&page_size=50&page=1`));
          const next = new Map(this.scores()).set(o, scoreFromPortfolio(r, 30, Date.now()));
          this.scores.set(next);
          this.save('lp-close-advisor-lp-scores', [...next]);
          this.show(pool, owners, mine);
        } catch {
          // Next check.
        } finally {
          this.scoring.delete(o);
        }
      }
    } finally {
      this.loops--;
    }
  }

  private show(pool: string, owners: string[], mine: Set<string>): void {
    const s = summarize(owners, this.scores(), new Set(this.listed()), mine);
    this.byPool.set(new Map(this.byPool()).set(pool, { ...s, at: Date.now() }));
  }

  /** Counts only, once per pool per ten minutes, to test later whether known winners predict the calls' outcomes. */
  private log(pool: string, via: 'screen' | 'auto'): void {
    const s = this.byPool().get(pool);
    const key = `${pool}:${Math.floor(Date.now() / 600_000)}`;
    if (!s || this.logged.has(key)) return;
    this.logged.add(key);
    void fetch('/api/journal/lp-presence', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify([{ id: key, t: s.at, pool, owners: s.owners, scored: s.scored, pending: s.pending, via, known: s.known, yours: s.yours, bots: s.bots }]) }).catch(() => undefined);
  }



  private load<T>(key: string, fallback: T): T {
    try {
      return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback;
    } catch {
      return fallback;
    }
  }
  private save(key: string, v: unknown): void {
    try {
      localStorage.setItem(key, JSON.stringify(v));
    } catch {}
  }
}
