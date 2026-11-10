// LP flow poller: every minute, for each pool you hold, the pool's open positions (owner only) and its
// bins, read from the public Solana RPC on this machine. A browser tab in the background only gets a
// timer every few minutes; this doesn't. Read-only (getProgramAccounts and getMultipleAccounts only).
// The app tells it which pools to follow and which owners are yours (POST lp-flow-track, local only),
// and reads the readings back (GET lp-flow-state). Nothing here is written to disk; the app logs counts.

const RPC = 'https://api.mainnet-beta.solana.com';
const DLMM = 'LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo';
/** A position account's type tag (first 8 bytes), base58. */
const POSITION_TAG = 'LgkNAEYaVX3';
const BIN_ARRAY_SIZE = 10136;
const POSITION_BASE_SIZE = 8120;
const EXTENDED_BIN_SIZE = 112;
const LOWER_BIN = 7912;
export const POLL_MS = 60_000;
/** Readings kept per pool, minutes. */
const KEEP_MS = 20 * 60_000;
/** The app stops asking (closed): stop polling after this long. */
const IDLE_MS = 10 * 60_000;
/** Your positions' shares are read again after this long. */
const OWN_MS = 10 * 60_000;

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export function base58(bytes) {
  let n = 0n;
  for (const b of bytes) n = n * 256n + BigInt(b);
  let s = '';
  while (n > 0n) {
    s = B58[Number(n % 58n)] + s;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b) break;
    s = '1' + s;
  }
  return s;
}

const u64 = (d, o) => d.readBigUInt64LE(o);
const u128 = (d, o) => d.readBigUInt64LE(o) + (d.readBigUInt64LE(o + 8) << 64n);

/** Bins from BinArray accounts: id → {x, y, supply}. */
export function parseBins(accounts) {
  const bins = new Map();
  for (const data of accounts) {
    const d = Buffer.from(data, 'base64');
    const index = Number(d.readBigInt64LE(8));
    for (let b = 0; b < 70; b++) {
      const o = 56 + b * 144;
      const x = u64(d, o);
      const y = u64(d, o + 8);
      if (x || y) bins.set(index * 70 + b, { x, y, supply: u128(d, o + 32) });
    }
  }
  return bins;
}

/** A position's bin range and shares (wide positions read past the base layout). */
export function parseShape(data) {
  const d = Buffer.from(data, 'base64');
  if (d.length < POSITION_BASE_SIZE) return undefined;
  const lower = d.readInt32LE(LOWER_BIN);
  const upper = d.readInt32LE(LOWER_BIN + 4);
  const width = upper - lower + 1;
  if (width < 1 || width > 1400 || (width > 70 && d.length < POSITION_BASE_SIZE + (width - 70) * EXTENDED_BIN_SIZE)) return undefined;
  const shares = Array.from({ length: width }, (_, i) => (i < 70 ? u128(d, 72 + i * 16) : u128(d, POSITION_BASE_SIZE + (i - 70) * EXTENDED_BIN_SIZE)));
  return { lower, shares };
}

/** A bin's value at its own price, raw units of the SOL side (swaps inside a bin don't change it). */
const binValue = (id, b, step, solIsY) => {
  const p = Math.pow(step, id);
  return solIsY ? Number(b.y) + Number(b.x) * p : Number(b.x) + Number(b.y) / p;
};

/** All LPs' liquidity at bin prices, and yours from your positions' shares, in SOL. */
export function liquidity(bins, ownShapes, binStep, solIsY) {
  const step = 1 + binStep / 10000;
  let total = 0;
  for (const [id, b] of bins) total += binValue(id, b, step, solIsY);
  let own = 0;
  for (const sh of ownShapes) {
    sh.shares.forEach((share, i) => {
      const id = sh.lower + i;
      const b = bins.get(id);
      if (!b || !b.supply || !share) return;
      own += (Number((share * 1_000_000n) / b.supply) / 1_000_000) * binValue(id, b, step, solIsY);
    });
  }
  return { otherSol: (total - own) / 1e9, ownSol: own / 1e9 };
}

/** What changed between two position lists (position → owner). */
export function diff(prev, next) {
  const opened = [];
  const closed = [];
  for (const [p, o] of next) if (!prev.has(p)) opened.push([p, o]);
  for (const [p, o] of prev) if (!next.has(p)) closed.push([p, o]);
  return { opened, closed };
}

export function createLpFlow({ fetch: f = fetch, now = () => Date.now(), log = console.error } = {}) {
  let pools = new Map();
  let own = new Set();
  let askedAt = 0;
  const state = new Map();
  const ownShapes = new Map();
  const calls = { positions: 0, bins: 0, shapes: 0, failed: 0 };

  async function rpc(method, params) {
    const res = await f(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
    if (!res.ok) throw new Error(`Solana RPC answered ${res.status}`);
    const j = await res.json();
    if (j.error) throw new Error(`Solana RPC: ${j.error.message ?? 'error'}`);
    return j.result;
  }

  async function pollPool(pool, cfg) {
    calls.positions++;
    calls.bins++;
    const [pos, arrays] = await Promise.all([
      rpc('getProgramAccounts', [DLMM, { encoding: 'base64', dataSlice: { offset: 40, length: 32 }, filters: [{ memcmp: { offset: 0, bytes: POSITION_TAG } }, { memcmp: { offset: 8, bytes: pool } }] }]),
      rpc('getProgramAccounts', [DLMM, { encoding: 'base64', filters: [{ dataSize: BIN_ARRAY_SIZE }, { memcmp: { offset: 24, bytes: pool } }] }]),
    ]);
    const t = now();
    const all = new Map(pos.map((a) => [a.pubkey, base58(Buffer.from(a.account.data[0], 'base64'))]));
    const mine = [...all].filter(([, o]) => own.has(o)).map(([p]) => p);
    const others = new Map([...all].filter(([, o]) => !own.has(o)));
    const toRead = mine.filter((p) => !ownShapes.has(p) || t - ownShapes.get(p).at >= OWN_MS);
    if (toRead.length) {
      calls.shapes++;
      const v = await rpc('getMultipleAccounts', [toRead, { encoding: 'base64' }]);
      toRead.forEach((p, i) => ownShapes.set(p, { at: t, shape: v.value[i] ? parseShape(v.value[i].data[0]) : undefined }));
    }
    const shapes = mine.map((p) => ownShapes.get(p)?.shape).filter(Boolean);
    const liq = liquidity(parseBins(arrays.map((a) => a.account.data[0])), shapes, cfg.binStep, cfg.solIsY);
    const s = state.get(pool) ?? { last: undefined, readings: [] };
    const d = s.last ? diff(s.last, others) : { opened: [], closed: [] };
    s.last = others;
    s.readings = s.readings.filter((r) => t - r.t <= KEEP_MS);
    s.readings.push({ t, positions: others.size, otherSol: liq.otherSol, ownSol: liq.ownSol, ownUnread: mine.length - shapes.length, opened: d.opened, closed: d.closed });
    state.set(pool, s);
  }

  async function poll() {
    if (now() - askedAt > IDLE_MS) {
      pools = new Map();
      state.clear();
      return;
    }
    for (const [pool, cfg] of pools) {
      try {
        await pollPool(pool, cfg);
      } catch (e) {
        calls.failed++;
        log(`LP flow: ${String(e?.message ?? e)}`);
      }
    }
    for (const [p, v] of [...ownShapes]) if (now() - v.at > 3600_000) ownShapes.delete(p);
  }

  return {
    calls,
    /** Which pools to follow ({pool, binStep, solIsY}) and your owners. */
    track(body) {
      askedAt = now();
      const next = new Map((body?.pools ?? []).filter((p) => typeof p?.pool === 'string').map((p) => [p.pool, { binStep: Number(p.binStep) || 1, solIsY: p.solIsY !== false }]));
      for (const k of [...state.keys()]) if (!next.has(k)) state.delete(k);
      const added = [...next.keys()].filter((k) => !pools.has(k));
      pools = next;
      own = new Set((body?.own ?? []).filter((o) => typeof o === 'string'));
      return added;
    },
    /** Readings per pool since `since` (epoch ms), plus call counts. */
    read(since = 0) {
      const out = {};
      for (const [pool, s] of state) out[pool] = s.readings.filter((r) => r.t > since);
      return { pools: out, calls: { ...calls } };
    },
    poll,
    /** One pool now (a newly followed one), with its settings. */
    pollOne(pool) {
      const cfg = pools.get(pool);
      return cfg ? pollPool(pool, cfg) : Promise.resolve();
    },
  };
}
