/**
 * Smart LP alerts (the Smart LP topic in Ting Alpha): "proven" LP wallets that are in a pool, with
 * their record and positions. The journal server parses the text (server/smartlp-parse.mjs); this
 * turns it into the summary a Pool check logs and shows. Display and logging only: it doesn't change
 * any call. Wallets are anonymous in the alerts, so there are no addresses here.
 */

export interface SmartLpPosition {
  shape?: 'Spot' | 'Curve' | 'BidAsk';
  imbalanced?: boolean;
  inRange?: boolean;
  side?: 'above' | 'below';
  putInUsd?: number;
  worthUsd?: number;
  feesUsd?: number;
  pnlUsd?: number;
  pnlPct?: number;
  openMin?: number;
  widthPct?: number;
  bins?: number;
  tokenPct?: number;
}

export interface SmartLpWallet {
  n?: number;
  winRatePct?: number;
  pnl30dUsd?: number;
  pnl7dUsd?: number;
  /** Their usual hold time, minutes. */
  holdMin?: number;
  positionsNow?: number;
  deployedUsd?: number;
  pnlUsd?: number;
  pnlPct?: number;
  /** Only seen closing positions here (leaving, not entering). */
  closingOnly?: boolean;
  moreNotShown?: number;
  positions: SmartLpPosition[];
}

export interface SmartLpFields {
  name?: string;
  binStep?: number;
  feePct?: number;
  /** e.g. "Quote-only" (SOL-side deposits). */
  side?: string;
  walletCount?: number;
  wallets: SmartLpWallet[];
}

/** What a check logs (plan.smart) and shows. Ranges are "ranges", not "positions" (the check log drops that key). */
export interface SmartLpSummary {
  walletCount: number;
  /** Wallets with an open position in the pool now, and wallets only seen closing. */
  inPool: number;
  closing: number;
  deployedUsd: number;
  medianWinRatePct?: number;
  medianHoldMin?: number;
  /** Share of their open positions that are in range. */
  inRangeShare?: number;
  wallets: {
    winRatePct?: number;
    pnl30dUsd?: number;
    pnl7dUsd?: number;
    holdMin?: number;
    deployedUsd?: number;
    pnlPct?: number;
    closingOnly?: boolean;
    ranges: { shape?: string; widthPct?: number; bins?: number; inRange?: boolean; side?: 'above' | 'below'; openMin?: number }[];
  }[];
}

const median = (xs: number[]): number | undefined => {
  const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!s.length) return undefined;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export function smartSummary(f: SmartLpFields | undefined): SmartLpSummary | undefined {
  if (!f) return undefined;
  const ws = f.wallets ?? [];
  const open = ws.flatMap((w) => w.positions ?? []);
  const inRange = open.filter((p) => p.inRange !== undefined);
  return {
    walletCount: f.walletCount ?? ws.length,
    inPool: ws.filter((w) => (w.positionsNow ?? 0) > 0).length,
    closing: ws.filter((w) => w.closingOnly).length,
    deployedUsd: ws.reduce((s, w) => s + (w.deployedUsd ?? 0), 0),
    medianWinRatePct: median(ws.map((w) => w.winRatePct ?? NaN)),
    medianHoldMin: median(ws.map((w) => w.holdMin ?? NaN)),
    inRangeShare: inRange.length ? inRange.filter((p) => p.inRange).length / inRange.length : undefined,
    wallets: ws.map((w) => ({
      winRatePct: w.winRatePct,
      pnl30dUsd: w.pnl30dUsd,
      pnl7dUsd: w.pnl7dUsd,
      holdMin: w.holdMin,
      deployedUsd: w.deployedUsd,
      pnlPct: w.pnlPct,
      closingOnly: w.closingOnly,
      ranges: (w.positions ?? []).map((p) => ({ shape: p.shape, widthPct: p.widthPct, bins: p.bins, inRange: p.inRange, side: p.side, openMin: p.openMin })),
    })),
  };
}

/** "40m", "2.2h", "3d". */
export function holdText(min: number | undefined): string {
  if (min === undefined) return '?';
  return min < 60 ? `${Math.round(min)}m` : min < 2880 ? `${Math.round((min / 60) * 10) / 10}h` : `${Math.round(min / 1440)}d`;
}

/** "$2.1K", "$950". */
export function usdText(v: number | undefined): string {
  if (v === undefined) return '?';
  const a = Math.abs(v);
  const s = a >= 1e6 ? `${(a / 1e6).toFixed(1)}M` : a >= 1e3 ? `${(a / 1e3).toFixed(1)}K` : `${Math.round(a)}`;
  return `${v < 0 ? '-' : ''}$${s}`;
}

/** One line for a check: "3 smart LPs in ($2.1K) · win rate ~75% · usually hold ~1.3h". */
export function smartLine(s: SmartLpSummary): string {
  const parts = [`${s.inPool} smart LP${s.inPool === 1 ? '' : 's'} in${s.deployedUsd ? ` (${usdText(s.deployedUsd)})` : ''}`];
  if (s.closing) parts.push(`${s.closing} closing`);
  if (s.medianWinRatePct !== undefined) parts.push(`win rate ~${Math.round(s.medianWinRatePct)}%`);
  if (s.medianHoldMin !== undefined) parts.push(`usually hold ~${holdText(s.medianHoldMin)}`);
  return parts.join(' · ');
}

/** App ids for Smart LP alerts, kept apart from Ting's (both are Telegram message ids). */
export const SMART_ID_BASE = 10_000_000_000;
