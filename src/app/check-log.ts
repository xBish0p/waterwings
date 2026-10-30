/**
 * The check log: every Pool check of a token or pool, newest first, and the compact copy of the
 * displayed result saved with each new check. Pure, so it can be tested without the app.
 */
import type { Outcome, Prediction } from './learn';
import type { TingStats } from './ting-fields';

/** Bumped when the saved result's shape changes, so old snapshots can be told apart. */
export const SNAPSHOT_VERSION = 1;

/** A saved copy of the Pool check result as shown, compacted (see compactResult). */
export interface SavedResult {
  v: number;
  /** The result object, as the result view reads it, minus what is never shown. */
  r: any;
}

/** Keys dropped from the saved copy: raw data the result view doesn't show, or wallet lists. */
const DROP = new Set([
  // Raw candles behind the volume pace (the spark and the numbers are kept).
  'candles',
  // Wallet addresses in holder clusters (never shown: counts and % are kept).
  'members',
  // The check's stand-in "holding": its wallet and position lists aren't shown.
  'wallet',
  'positions',
  'positionsOutOfRange',
  // Simulated price paths and per-bin arrays: only their summaries are shown.
  'paths',
  'shares',
  'weights',
]);

/** Addresses kept: the pool and its tokens (the log is per token and pool). Others are dropped. */
const KEEP_ADDRESS = new Set(['poolAddress', 'tokenXMint', 'tokenYMint', 'mint', 'address', 'pool']);
const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/** Numbers to 4 significant figures: plenty for what the screen shows, and much smaller. */
function round(n: number): number {
  if (!Number.isFinite(n) || Number.isInteger(n)) return n;
  return Number(n.toPrecision(4));
}

/**
 * A compact copy of the displayed result: numbers rounded, raw series and wallet lists left out,
 * long arrays cut to their last 120 items. Typically a few KB.
 */
export function compactResult(result: unknown): SavedResult {
  const walk = (v: any, key?: string): any => {
    if (v === null || v === undefined) return undefined;
    if (typeof v === 'number') return round(v);
    if (typeof v === 'string') return ADDRESS.test(v) && !KEEP_ADDRESS.has(key ?? '') ? undefined : v;
    if (typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.slice(-120).map((x) => walk(x)).filter((x) => x !== undefined);
    if (v instanceof Map) return walk(Object.fromEntries(v), key);
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) {
      if (DROP.has(k) || typeof x === 'function') continue;
      const w = walk(x, k);
      if (w !== undefined) out[k] = w;
    }
    return out;
  };
  return { v: SNAPSHOT_VERSION, r: walk(result) };
}

/** A saved result the result view can show, or undefined for older checks or unknown versions. */
export function savedResult(p: Pick<Prediction, 'snapshot'>): any | undefined {
  const s = p.snapshot;
  return s && s.v === SNAPSHOT_VERSION && s.r?.a && s.r?.v ? s.r : undefined;
}

/** Every Pool check of this pool or token, newest first. */
export function checkLog(preds: Prediction[], pool: string | undefined, mint: string | undefined): Prediction[] {
  return preds
    .filter((p) => p.kind === 'check' && ((pool && p.pool === pool) || (mint && p.mint === mint)))
    .sort((a, b) => b.t - a.t);
}

/** What happened after a check, at each checkpoint scored so far (minutes, ascending). */
export function outcomesOf(id: string, outcomes: Outcome[]): Outcome[] {
  return outcomes.filter((o) => o.id === id).sort((a, b) => a.h - b.h);
}

/**
 * One Recent checks row: a single check (`latest`, named so for the row helpers), the check of the
 * same token before it, how many checks the token has, and whether this is the token's newest.
 */
export interface RecentRow {
  latest: Prediction;
  previous?: Prediction;
  count: number;
  newest: boolean;
  pools: string[];
  pinned: boolean;
}

/**
 * Recent checks: every check is its own row, newest first, so a new check always shows up as a new
 * row with its own call (nothing folds into an older row). Checks hidden with × (up to the time they
 * were hidden) are left out. Rows of pinned pools first; at most `limit` unpinned rows.
 */
export function recentRows(checks: Prediction[], prefs: { pinned: string[]; hidden: Record<string, number>; hiddenIds?: string[] }, limit = 50): RecentRow[] {
  const gone = new Set(prefs.hiddenIds ?? []);
  const shown = [...checks].filter((p) => !(prefs.hidden[p.pool] && p.t <= prefs.hidden[p.pool]) && !gone.has(p.id)).sort((a, b) => b.t - a.t);
  const byToken = new Map<string, Prediction[]>();
  for (const p of shown) byToken.set(p.mint ?? p.pool, [...(byToken.get(p.mint ?? p.pool) ?? []), p]);
  const rows = shown.map((p) => {
    const same = byToken.get(p.mint ?? p.pool)!;
    const k = same.indexOf(p);
    return { latest: p, previous: same[k + 1], count: same.length, newest: k === 0, pools: [p.pool], pinned: prefs.pinned.includes(p.pool) };
  });
  return [...rows.filter((r) => r.pinned), ...rows.filter((r) => !r.pinned).slice(0, limit)];
}

/** Whether a check called Open (Go) on either horizon. */
export function isOpenCall(p: Pick<Prediction, 'verdict' | 'calls'>): boolean {
  return p.verdict === 'Go' || p.calls?.quick === 'Go' || p.calls?.hold === 'Go';
}

/**
 * The Ting stats to show on a Recent checks row. A check from a Ting alert has its own; a check run by
 * hand borrows the token's latest earlier Ting stats (from an earlier Ting check, else the journal
 * server's latest for the token or pool, if older than this check), marked `earlier`.
 */
export function tingFor(p: Prediction, checks: Prediction[], byAddress?: Record<string, TingStats & { t?: number }>): { stats: TingStats; earlier: boolean } | undefined {
  const served = (mint: string | undefined, pool: string) => (mint && byAddress?.[mint]) || byAddress?.[pool];
  if (p.plan?.source === 'ting') {
    const own = p.plan.ting ?? served(p.mint, p.pool);
    return own ? { stats: own, earlier: false } : undefined;
  }
  const prior = checks
    .filter((c) => c.plan?.source === 'ting' && c.plan.ting && c.t < p.t && ((p.mint && c.mint === p.mint) || c.pool === p.pool))
    .sort((a, b) => b.t - a.t)[0];
  if (prior?.plan?.ting) return { stats: prior.plan.ting, earlier: true };
  const s = served(p.mint, p.pool);
  return s && (s.t === undefined || s.t < p.t) ? { stats: s, earlier: true } : undefined;
}
