// Reads a Smart LP alert (Ting Alpha group, Smart LP topic): the pool, and the "proven" LP wallets
// in it with their record and positions. Wallets are anonymous in the alert ("Smart wallet 1"), so
// only their stats are kept. Pure, so it can be tuned against real alerts without touching Telegram.

/** "$1,275", "+$28.8K", "-$6.20", "$1.2M" -> number (USD). */
export function usd(s) {
  const m = String(s ?? '').match(/([+-−])?\$([\d,.]+)\s*([KMB])?/i);
  if (!m) return undefined;
  const n = Number(m[2].replace(/,/g, ''));
  if (!Number.isFinite(n)) return undefined;
  const mult = { K: 1e3, M: 1e6, B: 1e9 }[(m[3] ?? '').toUpperCase()] ?? 1;
  return (m[1] === '-' || m[1] === '−' ? -1 : 1) * n * mult;
}

/** "open 1m", "open 2h 5m", "open 3d" -> minutes. */
export function minutes(s) {
  let total = 0;
  let found = false;
  for (const [, n, u] of String(s ?? '').matchAll(/(\d+(?:\.\d+)?)\s*([dhm])\b/g)) {
    found = true;
    total += Number(n) * (u === 'd' ? 1440 : u === 'h' ? 60 : 1);
  }
  return found ? total : undefined;
}

const num = (s) => {
  const n = Number(String(s ?? '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : undefined;
};

/** One position block (from "1️⃣ ..." to its "└ ..." line). */
function position(lines) {
  const head = lines[0] ?? '';
  const all = lines.join('\n');
  const shape = /Bid ?Ask/i.test(head) ? 'BidAsk' : /Curve/i.test(head) ? 'Curve' : /Spot/i.test(head) ? 'Spot' : undefined;
  const out = /Out of range/i.test(head);
  const side = out ? (/↑|above/i.test(head) ? 'above' : /↓|below/i.test(head) ? 'below' : undefined) : undefined;
  const put = all.match(/Put in (\S+) → worth (\S+)/);
  const fees = all.match(/Fees (\S+)/);
  const pnl = all.match(/PnL ([+-−]?\$[\d,.]+[KMB]?) \(([+-−]?[\d.]+)%\)/i);
  const open = all.match(/· open ([^\n]+)/);
  const range = all.match(/\((\d+(?:\.\d+)?)% wide, (\d+) bins\)/);
  const hold = all.match(/Holding (\d+)% .*?\/ (\d+)% /);
  return {
    shape,
    imbalanced: /Imbalanced/i.test(head) || undefined,
    inRange: /In range/i.test(head) ? true : out ? false : undefined,
    side,
    putInUsd: usd(put?.[1]),
    worthUsd: usd(put?.[2]),
    feesUsd: usd(fees?.[1]),
    pnlUsd: usd(pnl?.[1]),
    pnlPct: pnl ? Number(pnl[2].replace('−', '-')) : undefined,
    openMin: minutes(open?.[1]),
    widthPct: num(range?.[1]),
    bins: num(range?.[2]),
    tokenPct: num(hold?.[1]),
  };
}

/** One "👛 Smart wallet N" block. */
function wallet(block) {
  const lines = block.split('\n');
  const text = block;
  const n = num(text.match(/Smart wallet (\d+)/)?.[1]);
  const win = num(text.match(/(\d+(?:\.\d+)?)% win rate/)?.[1]);
  const d30 = text.match(/30D ([+-−]?\$[\d,.]+[KMB]?)/i)?.[1];
  const d7 = text.match(/7D ([+-−]?\$[\d,.]+[KMB]?)/i)?.[1];
  const hold = text.match(/holds ~\s*([\d.]+)\s*([hmd])/);
  const now = text.match(/In this pool now: (\d+) positions? · (\$[\d,.]+[KMB]?) deployed · ([+-−]?\$[\d,.]+[KMB]?)(?: \(([+-−]?[\d.]+)%\))?/i);
  // Positions start with a keycap digit line ("1️⃣ ...") and run until the next one.
  const starts = lines.map((l, i) => (/^\s*\d️?⃣/.test(l) ? i : -1)).filter((i) => i >= 0);
  const positions = starts.map((s, k) => position(lines.slice(s, starts[k + 1] ?? lines.length)));
  return {
    n,
    winRatePct: win,
    pnl30dUsd: usd(d30),
    pnl7dUsd: usd(d7),
    holdMin: hold ? Number(hold[1]) * (hold[2] === 'd' ? 1440 : hold[2] === 'h' ? 60 : 1) : undefined,
    positionsNow: num(now?.[1]) ?? (/No open position in this pool/i.test(text) ? 0 : undefined),
    /** Seen only closing positions here (an exit, not an entry). */
    closingOnly: /only seen closing/i.test(text) || undefined,
    /** Positions the alert summarised without details ("… +1 more position"). */
    moreNotShown: num(text.match(/\+(\d+) more positions?/)?.[1]),
    deployedUsd: usd(now?.[2]),
    pnlUsd: usd(now?.[3]),
    pnlPct: now?.[4] !== undefined ? Number(now[4].replace('−', '-')) : undefined,
    positions,
  };
}

/**
 * The fields of a Smart LP alert, or undefined when the message isn't one (chat in the topic).
 * @returns {{ name?: string, binStep?: number, feePct?: number, side?: string, walletCount?: number,
 *   wallets: ReturnType<typeof wallet>[] } | undefined}
 */
export function parseSmartLp(text) {
  const t = String(text ?? '');
  if (!/Smart LP alert/i.test(t)) return undefined;
  const name = t.match(/Smart LP alert\s*·\s*([^\n]+)/i)?.[1]?.trim();
  const setup = t.match(/bin step (\d+)\s*·\s*fee ([\d.]+)%(?:\s*·\s*([^\n]+))?/i);
  const count = num(t.match(/(\d+) proven wallets?/i)?.[1]);
  const blocks = t.split(/(?=👛\s*Smart wallet)/u).filter((b) => /^👛\s*Smart wallet/u.test(b));
  const wallets = blocks.map(wallet);
  return {
    name,
    binStep: num(setup?.[1]),
    feePct: num(setup?.[2]),
    side: setup?.[3]?.trim() || undefined,
    walletCount: count ?? (wallets.length || undefined),
    wallets,
  };
}
