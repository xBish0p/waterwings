/**
 * A manual position's PnL read that jumps without the money moving: hold it until the next refresh
 * confirms it. Around a deposit or withdrawal (or a rebalance done by hand), Meteora can count money
 * that left as profit for one refresh before the position's value drops: rockstar read +27% (+0.149 SOL,
 * the 0.15 SOL just withdrawn) for one refresh on 16 Nov while its value stayed at $37.8. Pure.
 */
/** Same deposit within 1 cent or 0.5% (as positions.store's sameDeposit). */
const sameDeposit = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.01, 0.005 * Math.max(a, b));

export interface PnlRead {
  pct: number;
  valueUsd: number;
  depositUsd: number;
}

/** A jump this big in one refresh, with the value moving less than VALUE_PCT, waits for a second read. */
export const JUMP_POINTS = 10;
export const VALUE_PCT = 3;
/** Two reads within this many points of each other confirm a jump. */
export const CONFIRM_POINTS = 3;

/**
 * Which read the card shows: `next` when it's believable or confirmed, else the previous one, with the
 * suspicious read kept as `pending` for the next refresh to confirm.
 */
export function guardPnl(prev: PnlRead | undefined, next: PnlRead, pending: PnlRead | undefined): { use: 'next' | 'prev'; pending?: PnlRead } {
  if (!prev) return { use: 'next' };
  const jump = Math.abs(next.pct - prev.pct);
  const valueMove = prev.valueUsd > 0 ? Math.abs(next.valueUsd / prev.valueUsd - 1) * 100 : 100;
  const depositMoved = !sameDeposit(prev.depositUsd, next.depositUsd);
  const suspicious = (jump > JUMP_POINTS && valueMove < VALUE_PCT) || (depositMoved && jump > CONFIRM_POINTS);
  if (!suspicious) return { use: 'next' };
  if (pending && Math.abs(next.pct - pending.pct) <= CONFIRM_POINTS) return { use: 'next' };
  return { use: 'prev', pending: next };
}
