/**
 * Holder clusters: one operator spread over many wallets shows up among the top holders as
 * - many wallets holding nearly the same amount,
 * - many wallets that got the token within the same few minutes,
 * - wallets funded by the same wallet, or by look-alike funding (same SOL amount at a similar time).
 * Such wallets can sell together, which is the "dump into your LP" risk.
 *
 * Amounts and timing come from Solana RPC (holders.service.ts); funding comes from GMGN's top
 * holders once a GMGN key is set (gmgn.ts).
 */

export interface Holder {
  /** Wallet (token account owner). Never shown: only counts and percentages are. */
  owner: string;
  /** Token amount (UI units). */
  amount: number;
  /** % of supply. */
  pct: number;
  /** When the wallet first received the token, epoch seconds (from its token account history). */
  firstAt?: number;
  /** Who first funded the wallet with SOL, how much, and when (GMGN). */
  funder?: string;
  fundAmountSol?: number;
  fundedAt?: number;
}

export interface ClusterSettings {
  /** A cluster is strong (Don't open) from this many wallets... */
  strongWallets: number;
  /** ...holding at least this % of supply together. */
  strongPct: number;
}

export interface HolderCluster {
  /** Wallets in the cluster. */
  wallets: number;
  /** Top holders looked at (pools, programs and burns left out). */
  considered: number;
  /** Their combined % of supply, and the range each holds. */
  pct: number;
  minPct: number;
  maxPct: number;
  /** Minutes between the first and last of them getting the token, when known. */
  spanMin?: number;
  /** Which patterns matched: 'amount', 'time', 'funder' (same funder), 'funding' (look-alike funding). */
  signals: ('amount' | 'time' | 'funder' | 'funding')[];
  strong: boolean;
  text: string;
  /** The wallets in it, for the sell-off watch (exitwatch.ts). Never shown. */
  members: string[];
}

const MIN_GROUP = 5;
const MIN_FUNDING_GROUP = 3;
/**
 * Amount or timing alone isn't enough: the tail of any top 20 holds ~1% each, and on a new token
 * many wallets buy in the first minutes. A cluster needs both on the same wallets (this many), or
 * a funding link.
 */
const MIN_OVERLAP = 5;

/** Largest set whose values fit in a window: sorted sliding window where `fits(first, last)`. */
function largestWindow<T>(items: T[], value: (x: T) => number, fits: (lo: number, hi: number) => boolean): T[] {
  const s = [...items].sort((a, b) => value(a) - value(b));
  let best: T[] = [];
  let i = 0;
  for (let j = 0; j < s.length; j++) {
    while (i < j && !fits(value(s[i]), value(s[j]))) i++;
    if (j - i + 1 > best.length) best = s.slice(i, j + 1);
  }
  return best;
}

/** Wallets holding within ±10% of each other (largest such group). */
export function amountGroup(h: Holder[]): Holder[] {
  return largestWindow(h.filter((x) => x.amount > 0), (x) => x.amount, (lo, hi) => hi <= lo * 1.22);
}

/** Wallets that first got the token within `windowMin` minutes of each other. */
export function timeGroup(h: Holder[], windowMin = 5): Holder[] {
  return largestWindow(h.filter((x) => x.firstAt !== undefined), (x) => x.firstAt!, (lo, hi) => hi - lo <= windowMin * 60);
}

/** Wallets funded by the same wallet (largest group). */
export function funderGroup(h: Holder[]): Holder[] {
  const by = new Map<string, Holder[]>();
  for (const x of h) if (x.funder) by.set(x.funder, [...(by.get(x.funder) ?? []), x]);
  return [...by.values()].sort((a, b) => b.length - a.length)[0] ?? [];
}

/** Look-alike funding: different funders, but the same SOL amount (±2%) within a day of each other. */
export function fundingGroup(h: Holder[]): Holder[] {
  const funded = h.filter((x) => x.fundAmountSol && x.fundAmountSol > 0);
  const byAmount = largestWindow(funded, (x) => x.fundAmountSol!, (lo, hi) => hi <= lo * 1.04);
  if (byAmount.every((x) => x.fundedAt === undefined)) return byAmount;
  return timeGroupBy(byAmount, (x) => x.fundedAt, 24 * 60);
}

function timeGroupBy(h: Holder[], at: (x: Holder) => number | undefined, windowMin: number): Holder[] {
  return largestWindow(h.filter((x) => at(x) !== undefined), (x) => at(x)!, (lo, hi) => hi - lo <= windowMin * 60);
}

const pctText = (n: number) => (n >= 10 ? n.toFixed(0) : n.toFixed(1));

/**
 * The strongest cluster among the top holders, if any. Reported only when two patterns agree on
 * the same wallets, or funding links them; strong when they are also many and hold a lot.
 */
export function detectCluster(holders: Holder[], s: ClusterSettings): HolderCluster | undefined {
  const considered = holders.length;
  if (considered < MIN_GROUP) return undefined;
  const groups: { signal: HolderCluster['signals'][number]; set: Holder[] }[] = [
    { signal: 'amount', set: amountGroup(holders) },
    { signal: 'time', set: timeGroup(holders) },
    { signal: 'funder', set: funderGroup(holders) },
    { signal: 'funding', set: fundingGroup(holders) },
  ].filter((g) => g.set.length >= (g.signal === 'amount' || g.signal === 'time' ? MIN_GROUP : MIN_FUNDING_GROUP)) as any;
  if (!groups.length) return undefined;

  // Prefer wallets flagged by several patterns: the overlap of the two strongest groups.
  let members = groups.sort((a, b) => b.set.length - a.set.length)[0].set;
  let signals = [groups[0].signal];
  for (const g of groups.slice(1)) {
    const both = members.filter((m) => g.set.includes(m));
    if (both.length >= MIN_FUNDING_GROUP) {
      members = both;
      signals = [...signals, g.signal];
    }
  }
  const pcts = members.map((m) => m.pct);
  const pct = pcts.reduce((a, b) => a + b, 0);
  const times = members.map((m) => m.firstAt).filter((x): x is number => x !== undefined);
  const spanMin = times.length >= 2 ? (Math.max(...times) - Math.min(...times)) / 60 : undefined;
  const linked = signals.includes('funder') || signals.includes('funding');
  if (!linked && (signals.length < 2 || members.length < MIN_OVERLAP)) return undefined;
  const strong = members.length >= s.strongWallets && pct >= s.strongPct && (signals.length >= 2 || linked);

  const parts: string[] = [];
  if (signals.includes('amount')) parts.push(`hold ${pctText(Math.min(...pcts))}–${pctText(Math.max(...pcts))}% each`);
  if (signals.includes('time') && spanMin !== undefined) parts.push(`got it within ${Math.max(1, Math.round(spanMin))} min`);
  if (signals.includes('funder')) parts.push('funded by the same wallet');
  if (signals.includes('funding')) {
    const amt = members.map((m) => m.fundAmountSol).filter((x): x is number => x !== undefined);
    parts.push(`each funded with ~${amt.length ? (amt.reduce((a, b) => a + b, 0) / amt.length).toFixed(2) : '?'} SOL around the same time`);
  }
  return {
    wallets: members.length,
    considered,
    pct,
    minPct: Math.min(...pcts),
    maxPct: Math.max(...pcts),
    spanMin,
    signals,
    strong,
    members: members.map((m) => m.owner),
    text: `${members.length} of the top ${considered} ${parts.join(', ')} · ${pctText(pct)}% of supply`,
  };
}

/** Proven links between top holders (CrawlScan's idea): bought in the same transaction, or sent the token by the same wallet. */
export interface LinkedHolders {
  groups: { wallets: number; pct: number; how: 'same buy' | 'same block' | 'same distributor' }[];
  /** Distinct wallets in any group, and their combined token amount (UI units) and % of supply. */
  wallets: number;
  amount: number;
  pct: number;
  /** The wallets, for the sell-off watch. Never shown. */
  members: string[];
}

/**
 * Groups of 2+ top holders whose first token transaction was the same one (bought together), or
 * who first got the token by a plain transfer from the same wallet (a distributor). Show-only.
 */
export function linkedHolders(holders: (Holder & { firstSig?: string; firstSlot?: number; distributor?: string })[]): LinkedHolders | undefined {
  const groups: LinkedHolders['groups'] = [];
  const members = new Set<string>();
  const add = (by: (h: (typeof holders)[number]) => string | undefined, how: 'same buy' | 'same block' | 'same distributor') => {
    const m = new Map<string, typeof holders>();
    for (const h of holders) {
      const k = by(h);
      if (k) m.set(k, [...(m.get(k) ?? []), h]);
    }
    for (const g of m.values()) {
      if (g.length < 2) continue;
      groups.push({ wallets: g.length, pct: g.reduce((s, h) => s + h.pct, 0), how });
      for (const h of g) members.add(h.owner);
    }
  };
  add((h) => h.firstSig, 'same buy');
  // Different transactions in the same block: a bundle (wallets already counted above aren't double-grouped).
  add((h) => (h.firstSlot !== undefined && !holders.some((o) => o !== h && o.firstSig && o.firstSig === h.firstSig) ? String(h.firstSlot) : undefined), 'same block');
  add((h) => h.distributor, 'same distributor');
  if (!groups.length) return undefined;
  const linked = holders.filter((h) => members.has(h.owner));
  return { groups, wallets: linked.length, amount: linked.reduce((s, h) => s + h.amount, 0), pct: linked.reduce((s, h) => s + h.pct, 0), members: [...members] };
}

/**
 * How far price falls if `tokens` (UI units) are sold into a DLMM pool, walking down its bins:
 * each bin below the active one holds `sol` SOL, bought at that bin's price. `priceSol` is the
 * active price (SOL per token). Returns the drop in % and whether the pool's liquidity ran out first.
 */
export function sellImpact(binsBelowSol: number[], binStepBps: number, priceSol: number, tokens: number): { dropPct: number; exhausted: boolean } | undefined {
  if (!(priceSol > 0) || !(tokens > 0) || !binsBelowSol.length) return undefined;
  const step = 1 + binStepBps / 10000;
  let left = tokens;
  for (let k = 0; k < binsBelowSol.length; k++) {
    const price = priceSol * Math.pow(step, -(k + 1));
    const can = binsBelowSol[k] / price;
    if (can >= left) return { dropPct: (1 - Math.pow(step, -(k + 1) + (1 - left / can))) * 100, exhausted: false };
    left -= can;
  }
  return { dropPct: (1 - Math.pow(step, -binsBelowSol.length)) * 100, exhausted: true };
}
