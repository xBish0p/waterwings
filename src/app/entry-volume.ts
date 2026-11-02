/**
 * Entry volume: the pool's volume in the 15 minutes before you opened (Meteora 5-minute bars), to
 * compare with the last 15 minutes now. Pure, so it can be tested; the app fetches and keeps it.
 */

/** [epoch s, volume USD] 5-minute bars. */
export type Bar = [number, number];

/** Average volume per minute over the 15 minutes up to `atSec` (the three bars that started before it). */
export function volumePerMin(bars: Bar[], atSec: number): number | undefined {
  const xs = bars.filter(([t]) => t <= atSec && t > atSec - 900);
  if (!xs.length) return undefined;
  return xs.reduce((s, [, v]) => s + v, 0) / (xs.length * 5);
}

/** Volume now as a share of entry volume (1 = the same; under 1/3 is the level being tested as an exit signal). */
export function vsEntry(entryPerMin: number | undefined, nowPerMin: number | undefined): number | undefined {
  return entryPerMin && entryPerMin > 0 && nowPerMin !== undefined ? nowPerMin / entryPerMin : undefined;
}
