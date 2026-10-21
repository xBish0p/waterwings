/**
 * Sell-off watch for groups of top holders that tend to dump together: a holder cluster (cluster.ts)
 * and snipers (top holders who got the token in its first minutes). Their token balances are
 * sampled (one RPC call per token, holders.service.ts) and compared with what they held when the
 * group was found and a few minutes ago. A group starting to sell is bad news for the chart.
 */

export type GroupKind = 'cluster' | 'snipers' | 'watched';

export const GROUP_LABEL: Record<GroupKind, string> = { cluster: 'Cluster', snipers: 'Snipers', watched: 'Watched wallets' };

export interface WatchGroup {
  kind: GroupKind;
  mint: string;
  detectedAt: number;
  /** Token accounts (never shown) and the amount each held when the group was found. */
  accounts: string[];
  base: number[];
  /** Balance samples, oldest first: epoch ms and one amount per account. */
  samples: { t: number; amounts: number[] }[];
  /** Accounts whose drop was a plain transfer to another wallet, not a sale. */
  moved: Set<number>;
  /** Watched wallets: the name for each account (your label or GMGN's tag), and the token supply. */
  names?: string[];
  supply?: number;
}

export interface ExitSettings {
  /** Coordinated selling (Close): this many wallets selling within 10 minutes... */
  wallets: number;
  /** ...or the group selling this % of its holding within 10 minutes. */
  pct: number;
  /** Watched wallets: a sale of this % of its bag, or this % of supply, within 10 minutes is a Close. */
  bagPct?: number;
  supplyPct?: number;
}

/** One watched wallet's position in a token and what it's been doing. */
export interface WalletFlow {
  name: string;
  /** % of supply held now. */
  pct?: number;
  /** Change over the last 30 minutes, % of supply (signed). */
  change30mPct?: number;
  state: 'buying' | 'holding' | 'selling' | 'out';
  /** Sold in the last 10 minutes: % of its bag, % of supply. */
  sold10mBagPct: number;
  sold10mSupplyPct?: number;
  level: 'none' | 'watch' | 'close';
  text: string;
}

export interface GroupExit {
  kind: GroupKind;
  wallets: number;
  /** % of the group's holding (at detection) sold since detection, in the last 5 and 10 minutes. */
  soldPct: number;
  sold5mPct: number;
  sold10mPct: number;
  /** Wallets down more than 10% since detection, and within the last 10 minutes. */
  soldWallets: number;
  soldWallets10m: number;
  /** Wallets that moved tokens to another wallet instead of selling (weaker). */
  movedWallets: number;
  addedWallets: number;
  level: 'none' | 'adding' | 'watch' | 'close';
  text: string;
}

const KEEP_MS = 30 * 60_000;

export function newGroup(kind: GroupKind, mint: string, accounts: string[], base: number[], now: number): WatchGroup {
  return { kind, mint, detectedAt: now, accounts, base, samples: [{ t: now, amounts: [...base] }], moved: new Set() };
}

/** Adds a balance sample; returns the indexes of accounts that dropped since the previous one. */
export function addSample(g: WatchGroup, t: number, amounts: number[]): number[] {
  const prev = g.samples.at(-1)!.amounts;
  g.samples.push({ t, amounts });
  // Keep the first sample and the last 30 minutes.
  g.samples = [g.samples[0], ...g.samples.slice(1).filter((s) => s.t >= t - KEEP_MS)];
  return amounts.map((a, i) => (a < prev[i] * 0.98 ? i : -1)).filter((i) => i >= 0);
}

function sampleAt(g: WatchGroup, t: number): number[] {
  let best = g.samples[0];
  for (const s of g.samples) if (s.t <= t) best = s;
  return best.amounts;
}

const pct = (n: number) => (n >= 10 ? n.toFixed(0) : n.toFixed(1));
const pctText = pct;

/** Each watched wallet's holding and recent buying or selling. */
export function walletFlows(g: WatchGroup, now: number, s: ExitSettings): WalletFlow[] {
  const cur = g.samples.at(-1)!.amounts;
  const ago10 = sampleAt(g, now - 10 * 60_000);
  const ago30 = sampleAt(g, now - 30 * 60_000);
  const ofSupply = (n: number) => (g.supply ? (n / g.supply) * 100 : undefined);
  return g.accounts.map((_, i) => {
    const name = g.names?.[i] ?? 'Watched wallet';
    const sold10 = Math.max(0, ago10[i] - cur[i]);
    const sold10mBagPct = ago10[i] > 0 ? (sold10 / ago10[i]) * 100 : 0;
    const sold10mSupplyPct = ofSupply(sold10);
    const change = cur[i] - ago30[i];
    const change30mPct = ofSupply(change);
    const rel = ago30[i] > 0 ? change / ago30[i] : cur[i] > 0 ? 1 : 0;
    const state: WalletFlow['state'] = cur[i] <= 0 && ago30[i] <= 0 ? 'out' : rel > 0.05 ? 'buying' : rel < -0.05 ? 'selling' : 'holding';
    const pct = ofSupply(cur[i]);
    const big = sold10mBagPct >= (s.bagPct ?? 10) || (sold10mSupplyPct ?? 0) >= (s.supplyPct ?? 0.5);
    const moved = g.moved.has(i);
    const level: WalletFlow['level'] = sold10 > 0 && big && !moved ? 'close' : sold10 > 0 ? 'watch' : 'none';
    const supplyText = sold10mSupplyPct !== undefined ? ` (${pctText(sold10mSupplyPct)}% of supply)` : '';
    const text =
      level === 'close'
        ? `${name} selling: sold ${pctText(sold10mBagPct)}% of their bag${supplyText} in 10 min`
        : level === 'watch'
          ? `${name} ${moved ? 'moved tokens to another wallet' : `sold ${pctText(sold10mBagPct)}% of their bag`}`
          : `${name}${pct !== undefined ? ` holding ${pctText(pct)}%` : ''} · ${state === 'out' ? 'not holding' : state}`;
    return { name, pct, change30mPct, state, sold10mBagPct, sold10mSupplyPct, level, text };
  });
}

export function exitOf(g: WatchGroup, now: number, s: ExitSettings): GroupExit {
  if (g.kind === 'watched') {
    const flows = walletFlows(g, now, s);
    const worst = flows.find((f) => f.level === 'close') ?? flows.find((f) => f.level === 'watch');
    const buying = flows.filter((f) => f.state === 'buying').length;
    const sellers = flows.filter((f) => f.level !== 'none').length;
    return {
      kind: 'watched',
      wallets: flows.length,
      soldPct: 0,
      sold5mPct: 0,
      sold10mPct: Math.max(0, ...flows.map((f) => f.sold10mBagPct)),
      soldWallets: sellers,
      soldWallets10m: sellers,
      movedWallets: g.moved.size,
      addedWallets: buying,
      level: worst ? worst.level : buying ? 'adding' : 'none',
      text: worst ? worst.text : buying ? flows.filter((f) => f.state === 'buying').map((f) => `${f.name} buying`).join(', ') : '',
    };
  }
  const total = g.base.reduce((a, b) => a + b, 0) || 1;
  const cur = g.samples.at(-1)!.amounts;
  const isSale = (i: number) => !g.moved.has(i);
  const soldSince = (from: number[]) =>
    (cur.reduce((sum, a, i) => sum + (isSale(i) ? Math.max(0, from[i] - a) : 0), 0) / total) * 100;
  const sellers = (from: number[]) => cur.filter((a, i) => isSale(i) && from[i] > 0 && a < from[i] * 0.9).length;
  const ago5 = sampleAt(g, now - 5 * 60_000);
  const ago10 = sampleAt(g, now - 10 * 60_000);
  const soldPct = soldSince(g.base);
  const sold5mPct = soldSince(ago5);
  const sold10mPct = soldSince(ago10);
  const soldWallets = sellers(g.base);
  const soldWallets10m = sellers(ago10);
  const movedWallets = [...g.moved].filter((i) => cur[i] < g.base[i] * 0.9).length;
  const addedWallets = cur.filter((a, i) => a > g.base[i] * 1.1).length;
  const n = g.accounts.length;
  const label = GROUP_LABEL[g.kind];

  let level: GroupExit['level'] = 'none';
  let text = '';
  if (soldWallets10m >= s.wallets || sold10mPct >= s.pct) {
    level = 'close';
    text = `${label} selling: ${soldWallets10m} of ${n} wallets sold ${pct(sold10mPct)}% of their bag in 10 min (${pct(sold5mPct)}% in 5 min)`;
  } else if (soldWallets > 0 || soldPct >= 3 || movedWallets > 0) {
    level = 'watch';
    text = soldWallets || soldPct >= 3
      ? `${label} starting to sell: ${soldWallets} of ${n} wallets sold ${pct(soldPct)}% of their bag since it was spotted`
      : `${label}: ${movedWallets} of ${n} wallets moved tokens to other wallets (possible exit)`;
    if (movedWallets && (soldWallets || soldPct >= 3)) text += `; ${movedWallets} moved tokens to other wallets`;
  } else if (addedWallets >= 2) {
    level = 'adding';
    text = `${label} adding: ${addedWallets} of ${n} wallets hold more than when spotted`;
  }
  return { kind: g.kind, wallets: n, soldPct, sold5mPct, sold10mPct, soldWallets, soldWallets10m, movedWallets, addedWallets, level, text };
}
