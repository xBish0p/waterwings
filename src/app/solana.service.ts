import { Injectable, inject } from '@angular/core';
import { postJson } from './http';
import { SettingsService } from './settings.service';

export const DLMM_PROGRAM = 'LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo';
/** Program that owns HawkFi wallets (HFI wallets), the PDAs that hold HawkFi positions. */
export const HAWKFI_PROGRAM = 'FqGg2Y1FNxMiGd51Q6UETixQWkF5fB92MysbYogRJb3P';
/** Anchor discriminator of a DLMM PositionV2 account; the owner pubkey sits at bytes 40..72. */
const POSITION_V2 = [117, 176, 212, 199, 245, 180, 133, 182];
/** PositionV2 base account size, and bytes per extra bin for positions wider than 70 bins. */
const POSITION_BASE_SIZE = 8120;
const EXTENDED_BIN_SIZE = 112;

/** BinArray: 8 discriminator + index i64 + version + padding + lb_pair (offset 24) + 70 bins of 144 bytes. */
const BIN_ARRAY_SIZE = 8 + 8 + 1 + 7 + 32 + 70 * 144;

export interface BinLiquidity {
  activeId: number;
  /** Raw amounts per bin id: x = token units, y = quote units (lamports for SOL). */
  bins: Map<number, { x: bigint; y: bigint; supply: bigint }>;
}

/** PositionV2: lower_bin_id, upper_bin_id (i32) after lb_pair, owner, liquidity shares, rewards and fees. */
const POSITION_LOWER_BIN = 8 + 32 + 32 + 70 * 16 + 70 * 48 + 70 * 48;
/** LbPair: active_id (i32) after the static and variable parameters, bump, bin step seed and pair type. */
const PAIR_ACTIVE_ID = 8 + 32 + 32 + 1 + 2 + 1;

/** Served by the dev server's proxy (proxy.conf.mjs): the public RPC refuses browser origins. */
/** Every RPC call goes to the public RPC first; your own RPC (Settings) is its backup (http.ts). */
export const DEFAULT_RPC = '/solana-rpc';

export type AddressKind = 'wallet' | 'position' | 'hawkfi';

/** The address Meteora should be asked about, and what the entered address turned out to be. */
export interface ResolvedAddress {
  owner: string;
  kind: AddressKind;
  /** Set when the owner is a HawkFi wallet (HFI wallet). */
  hawkfi: boolean;
}

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

export function base58(bytes: Uint8Array): string {
  let n = 0n;
  for (const b of bytes) n = n * 256n + BigInt(b);
  let out = '';
  while (n > 0n) {
    out = ALPHABET[Number(n % 58n)] + out;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b) break;
    out = '1' + out;
  }
  return out;
}

const fromBase64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** Read-only Solana RPC lookups: works out who owns an entered address's positions. */
@Injectable({ providedIn: 'root' })
export class SolanaService {
  private readonly settings = inject(SettingsService);
  private readonly cache = new Map<string, ResolvedAddress>();

  /**
   * A personal wallet or HawkFi wallet resolves to itself. A DLMM position account resolves to
   * its owner, which for HawkFi positions is the HFI wallet PDA.
   */
  async resolve(address: string): Promise<ResolvedAddress> {
    const hit = this.cache.get(address);
    if (hit) return hit;
    const acct = await this.account(address, 72);
    let result: ResolvedAddress = { owner: address, kind: 'wallet', hawkfi: false };
    if (acct?.owner === HAWKFI_PROGRAM) {
      result = { owner: address, kind: 'hawkfi', hawkfi: true };
    } else if (acct?.owner === DLMM_PROGRAM && POSITION_V2.every((b, i) => acct.data[i] === b)) {
      const owner = base58(acct.data.subarray(40, 72));
      const ownerAcct = await this.account(owner, 0);
      result = { owner, kind: 'position', hawkfi: ownerAcct?.owner === HAWKFI_PROGRAM };
    }
    this.cache.set(address, result);
    return result;
  }

  /**
   * For fully out-of-range positions: is price below the range (position holds only the token,
   * waiting for a bounce) or above it (holds only the quote, e.g. SOL)? Reads the position's
   * lower bin id and the pool's active bin id on-chain.
   */
  async rangeSide(position: string, pool: string): Promise<'below' | 'above' | undefined> {
    const [pos, pair] = await this.accounts([position, pool], [
      { offset: POSITION_LOWER_BIN, length: 8 },
      { offset: PAIR_ACTIVE_ID, length: 4 },
    ]);
    if (!pos || !pair) return undefined;
    const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
    const lower = view(pos).getInt32(0, true);
    const upper = view(pos).getInt32(4, true);
    const active = view(pair).getInt32(0, true);
    return active < lower ? 'below' : active > upper ? 'above' : undefined;
  }

  /**
   * A position's per-bin liquidity shares, read on-chain. PositionV2 keeps 70 u128 shares at offset
   * 72 and lower/upper bin ids at 7912; positions wider than 70 bins append 112 bytes per extra bin
   * (share first). Returns a reason instead when the account doesn't match that layout.
   */
  async positionShape(position: string): Promise<{ lower: number; upper: number; shares: bigint[] } | { error: string }> {
    const value = await this.batched(position);
    if (!value) return { error: 'position account not found (closed or rebalanced)' };
    const d = fromBase64(value.data[0]);
    if (d.length < POSITION_BASE_SIZE) return { error: 'unexpected position account size' };
    const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
    const lower = v.getInt32(POSITION_LOWER_BIN, true);
    const upper = v.getInt32(POSITION_LOWER_BIN + 4, true);
    const width = upper - lower + 1;
    if (width < 1 || width > 1400) return { error: 'unexpected bin range' };
    if (width > 70 && d.length < POSITION_BASE_SIZE + (width - 70) * EXTENDED_BIN_SIZE) {
      return { error: `wider than 70 bins in a layout this app doesn't read (${width} bins)` };
    }
    const u128 = (o: number) => v.getBigUint64(o, true) + (v.getBigUint64(o + 8, true) << 64n);
    const shares = Array.from({ length: width }, (_, i) =>
      i < 70 ? u128(72 + i * 16) : u128(POSITION_BASE_SIZE + (i - 70) * EXTENDED_BIN_SIZE),
    );
    return { lower, upper, shares };
  }

  /** A position's bin range (lower and upper bin ids), read on-chain. */
  async positionRange(position: string): Promise<{ lower: number; upper: number } | undefined> {
    const acct = await this.rpc(position, { offset: POSITION_LOWER_BIN, length: 8 });
    if (!acct || acct.data.length < 8) return undefined;
    const v = new DataView(acct.data.buffer, acct.data.byteOffset, 8);
    const lower = v.getInt32(0, true);
    const upper = v.getInt32(4, true);
    return upper >= lower && upper - lower < 1400 ? { lower, upper } : undefined;
  }

  private readonly sigCache = new Map<string, { sigs: { signature: string; blockTime: number; err: unknown }[]; oldestDone: boolean }>();
  private readonly prevCache = new Map<string, Promise<string | null | undefined>>();

  /**
   * The position (in the same pool, same owner) that was closed within `gapSec` before `openedAtMs`,
   * i.e. the one a HawkFi rebalance replaced. Reads the owner's transactions around that time.
   * Cached per position (closed positions never change), but a failed lookup (rate limit, network)
   * isn't kept: it resolves to undefined and is tried again on the next refresh.
   */
  previousPosition(owner: string, pool: string, position: string, openedAtMs: number, isPosition: (addr: string) => Promise<string | undefined>, gapSec = 90): Promise<string | null | undefined> {
    let hit = this.prevCache.get(position);
    if (!hit) {
      hit = this.findPrevious(owner, pool, position, openedAtMs / 1000, isPosition, gapSec).catch(() => {
        this.prevCache.delete(position);
        return undefined;
      });
      this.prevCache.set(position, hit);
    }
    return hit;
  }

  private async findPrevious(owner: string, pool: string, position: string, t: number, isPosition: (addr: string) => Promise<string | undefined>, gapSec: number): Promise<string | null> {
    const url = DEFAULT_RPC;
    const call = (method: string, params: unknown[]) => postJson<any>(url, { jsonrpc: '2.0', id: 1, method, params });
    // Owner signatures, newest first, paged back until they cover the window (at most 5 pages).
    let c = this.sigCache.get(owner);
    if (!c) {
      c = { sigs: [], oldestDone: false };
      this.sigCache.set(owner, c);
    }
    // Newer signatures only matter while the window reaches past the newest one already read.
    if (!c.sigs.length || (c.sigs[0].blockTime < t + 60 && c.sigs[0].blockTime < Date.now() / 1000 - 60)) {
      const fresh = (await call('getSignaturesForAddress', [owner, { limit: 200 }])).result ?? [];
      const known = new Set(c.sigs.map((s) => s.signature));
      c.sigs = [...fresh.filter((s: any) => !known.has(s.signature)), ...c.sigs].sort((a, b) => b.blockTime - a.blockTime);
    }
    for (let page = 0; page < 5 && !c.oldestDone && c.sigs.at(-1)!.blockTime > t - gapSec - 60; page++) {
      const more = (await call('getSignaturesForAddress', [owner, { limit: 1000, before: c.sigs.at(-1)!.signature }])).result ?? [];
      if (!more.length) c.oldestDone = true;
      c.sigs.push(...more);
    }
    const window = c.sigs.filter((s) => !s.err && s.blockTime >= t - gapSec && s.blockTime <= t + 60).slice(0, 25);
    for (const s of window) {
      const tx = await this.transaction(s.signature, call);
      if (!tx) continue;
      const keys: string[] = tx.transaction.message.accountKeys.map((k: any) => k.pubkey);
      const logs = (tx.meta?.logMessages ?? []).join(' ');
      if (!keys.includes(pool) || !/ClosePosition|RemoveLiquidity/.test(logs)) continue;
      const candidates = keys.filter((k) => k !== position && k !== pool && k !== owner);
      const accs = (await call('getMultipleAccounts', [candidates, { encoding: 'base64', dataSlice: { offset: 0, length: 0 } }])).result?.value ?? [];
      for (let i = 0; i < candidates.length; i++) {
        if (accs[i] !== null) continue; // Still open: not a closed position.
        if ((await isPosition(candidates[i])) === pool) return candidates[i];
      }
    }
    return null;
  }

  /** Confirmed transactions never change: kept (last 500) so a retried lookup doesn't read them again. */
  private readonly txCache = new Map<string, any>();

  private async transaction(signature: string, call: (method: string, params: unknown[]) => Promise<any>): Promise<any> {
    if (this.txCache.has(signature)) return this.txCache.get(signature);
    const tx = (await call('getTransaction', [signature, { maxSupportedTransactionVersion: 0, encoding: 'jsonParsed' }])).result;
    // A missing answer (not yet available) isn't kept.
    if (tx) {
      this.txCache.set(signature, tx);
      if (this.txCache.size > 500) this.txCache.delete(this.txCache.keys().next().value!);
    }
    return tx;
  }

  private readonly binCache = new Map<string, { at: number; value: Promise<BinLiquidity> }>();
  /** Bin reads actually sent (not cached), so LP flow can log what it adds. */
  binReads = 0;

  /**
   * Liquidity per bin for a pool, read from its BinArray accounts (getProgramAccounts filtered to
   * this pool), plus the active bin. Raw token amounts; cached for a minute.
   */
  binLiquidity(pool: string, maxAgeMs = 120_000): Promise<BinLiquidity> {
    const hit = this.binCache.get(pool);
    // Two minutes by default: on a private RPC this read costs 10 credits (Helius). LP flow asks for a minute.
    if (hit && Date.now() - hit.at < maxAgeMs) return hit.value;
    this.binReads++;
    const value = (async () => {
      const url = DEFAULT_RPC;
      const [arrays, pair] = await Promise.all([
        postJson<any>(url, {
          jsonrpc: '2.0',
          id: 1,
          method: 'getProgramAccounts',
          params: [DLMM_PROGRAM, { encoding: 'base64', filters: [{ dataSize: BIN_ARRAY_SIZE }, { memcmp: { offset: 24, bytes: pool } }] }],
        }),
        this.rpc(pool, { offset: PAIR_ACTIVE_ID, length: 4 }),
      ]);
      if (arrays.error) throw new Error(`Solana RPC: ${arrays.error.message ?? 'error'}`);
      if (!pair) throw new Error('Pool account not found.');
      const activeId = new DataView(pair.data.buffer, pair.data.byteOffset, 4).getInt32(0, true);
      const bins = new Map<number, { x: bigint; y: bigint; supply: bigint }>();
      for (const a of arrays.result ?? []) {
        const d = fromBase64(a.account.data[0]);
        const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
        const index = Number(v.getBigInt64(8, true));
        for (let b = 0; b < 70; b++) {
          const o = 56 + b * 144;
          const x = v.getBigUint64(o, true);
          const y = v.getBigUint64(o + 8, true);
          // liquidity_supply: u128 after amount_x, amount_y and price (u128).
          const supply = v.getBigUint64(o + 32, true) + (v.getBigUint64(o + 40, true) << 64n);
          if (x || y) bins.set(index * 70 + b, { x, y, supply });
        }
      }
      return { activeId, bins };
    })();
    this.binCache.set(pool, { at: Date.now(), value });
    value.catch(() => this.binCache.delete(pool));
    return value;
  }

  private async accounts(addresses: string[], slices: { offset: number; length: number }[]) {
    // getMultipleAccounts takes one slice for all, so fetch each with its own slice.
    return Promise.all(
      addresses.map((a, i) => this.rpc(a, slices[i]).then((v) => v?.data)),
    );
  }

  private account(address: string, length: number): Promise<{ owner: string; data: Uint8Array } | null> {
    return this.rpc(address, { offset: 0, length });
  }

  private async rpc(address: string, dataSlice: { offset: number; length: number }): Promise<{ owner: string; data: Uint8Array } | null> {
    const v = await this.batched(address, dataSlice);
    return v ? { owner: v.owner, data: fromBase64(v.data[0]) } : null;
  }

  /** Account reads waiting to be sent together, by data slice (getMultipleAccounts takes one). */
  private readonly waiting = new Map<string, { slice?: { offset: number; length: number }; items: { address: string; ok: (v: any) => void; fail: (e: unknown) => void }[] }>();
  private flushTimer?: ReturnType<typeof setTimeout>;

  /**
   * One account, read with others asked for in the same few milliseconds: one getMultipleAccounts
   * per slice (up to 100 accounts) instead of a getAccountInfo each.
   */
  private batched(address: string, slice?: { offset: number; length: number }): Promise<{ owner: string; data: [string, string] } | null> {
    return new Promise((ok, fail) => {
      const key = slice ? `${slice.offset}:${slice.length}` : 'full';
      const g = this.waiting.get(key) ?? { slice, items: [] };
      g.items.push({ address, ok, fail });
      this.waiting.set(key, g);
      this.flushTimer ??= setTimeout(() => this.flush(), 15);
    });
  }

  private flush(): void {
    this.flushTimer = undefined;
    const url = DEFAULT_RPC;
    const groups = [...this.waiting.values()];
    this.waiting.clear();
    for (const g of groups) {
      for (let i = 0; i < g.items.length; i += 100) {
        const chunk = g.items.slice(i, i + 100);
        postJson<any>(url, { jsonrpc: '2.0', id: 1, method: 'getMultipleAccounts', params: [chunk.map((x) => x.address), { encoding: 'base64', ...(g.slice ? { dataSlice: g.slice } : {}) }] })
          .then((res) => {
            if (res.error) throw new Error(`Solana RPC: ${res.error.message ?? 'error'}`);
            chunk.forEach((x, k) => x.ok(res.result?.value?.[k] ?? null));
          })
          .catch((e) => chunk.forEach((x) => x.fail(e)));
      }
    }
  }
}
