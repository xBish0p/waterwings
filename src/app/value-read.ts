/**
 * A held position's value from its on-chain bins, checked against the last reading. HawkFi re-ranges
 * some positions in place: it pulls the liquidity out of the old bins and adds it to new ones a few
 * seconds later. A bin read in between misses that liquidity (Other-SOL read 0.43 SOL short, −17%
 * instead of +25%, and set off a false give-back alarm). Pure, so it can be tested.
 */

export interface ValueRead {
  valueSol?: number;
  valueAt?: number;
  /** The positions the value covers (positionSet). */
  valueFor?: string;
  /** The pool's active bin when it was read. */
  activeId?: number;
}

/** A drop bigger than this share of the value, without the price falling as far, isn't believed. */
export const MID_RERANGE_DROP = 0.25;
/** How long the last good value may stand in for a disbelieved read (the card's value goes stale after 3 minutes anyway). */
export const HOLD_MS = 3 * 60_000;

/**
 * The value to use: the new read, or the last one kept (with its own time, so it still expires) when
 * the new read fell by more than MID_RERANGE_DROP over the same positions, within 2 minutes of a
 * liquidity change on the position, while the price fell less than that.
 */
export function settledValue(prev: ValueRead | undefined, next: Required<Pick<ValueRead, 'valueAt' | 'valueFor'>> & ValueRead, binStep: number, lastChangeAt?: number): ValueRead & { held?: boolean } {
  if (next.valueSol === undefined || !prev || prev.valueSol === undefined || prev.valueAt === undefined) return next;
  // Only around a liquidity change (an add or remove on the position in the last 2 minutes): otherwise a
  // drop is believed, so a real loss is never held back.
  if (lastChangeAt === undefined || next.valueAt - lastChangeAt > 2 * 60_000) return next;
  if (prev.valueFor !== next.valueFor || next.valueAt - prev.valueAt > HOLD_MS) return next;
  if (!(next.valueSol < prev.valueSol * (1 - MID_RERANGE_DROP))) return next;
  const priceRatio = prev.activeId !== undefined && next.activeId !== undefined ? Math.pow(1 + binStep / 10_000, next.activeId - prev.activeId) : 1;
  // The price fell as far as the value: a real drop.
  if (priceRatio <= 1 - MID_RERANGE_DROP) return next;
  return { valueSol: prev.valueSol, valueAt: prev.valueAt, valueFor: prev.valueFor, activeId: prev.activeId, held: true };
}
