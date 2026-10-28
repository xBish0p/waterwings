/**
 * When a continuous run in a pool began, for HawkFi positions that close and reopen on every
 * rebalance. The chain back through earlier positions can come up short (a lookup failed, or the
 * history is out of reach), so a start already known for a holding that never left the pool is kept.
 */
export function mergeRunStart(known: number | undefined, found: number | undefined, continuous: boolean): number | undefined {
  if (!continuous || known === undefined) return found;
  if (found === undefined) return known;
  return Math.min(known, found);
}
