/**
 * Token tiers. Bigger and older tokens move over hours, so short windows mostly see noise: they're
 * judged on longer windows (volume 1h vs the 6h before, price trend 3h / 12h on 5m candles). Small
 * or new tokens keep the short windows (volume a few minutes vs 30m, trend 1h / 3h on 1m candles).
 */

export type Tier = 'established' | 'early';

export interface TierWindows {
  tier: Tier;
  /** Volume pace: recent minutes vs the baseline minutes before them. */
  volumeRecentMin: number;
  volumeBaseMin: number;
  /** Price trend windows (short, long), minutes. */
  trendShortMin: number;
  trendLongMin: number;
  /** Higher-low check: recent window and the window before it, minutes. */
  lowRecentMin: number;
  lowPriorMin: number;
  /** "Last N minutes" price move, minutes. */
  returnMin: number;
  /** Volume decay fit window, minutes. */
  decayMin: number;
  /** Short label for the card, e.g. "judged on 1h/6h volume, 3h/12h trend". */
  label: string;
}

export const EARLY_WINDOWS: TierWindows = {
  tier: 'early',
  volumeRecentMin: 2,
  volumeBaseMin: 30,
  trendShortMin: 60,
  trendLongMin: 180,
  lowRecentMin: 45,
  lowPriorMin: 45,
  returnMin: 30,
  decayMin: 60,
  label: 'judged on short windows: volume vs 30m, trend 1h/3h',
};

export const ESTABLISHED_WINDOWS: TierWindows = {
  tier: 'established',
  volumeRecentMin: 60,
  volumeBaseMin: 360,
  trendShortMin: 180,
  trendLongMin: 720,
  lowRecentMin: 180,
  lowPriorMin: 180,
  returnMin: 120,
  decayMin: 360,
  label: 'judged on 1h/6h volume, 3h/12h trend',
};

/** Established when the market cap or the token's age reaches the thresholds (Settings). */
export function tierOf(mcapUsd: number | undefined, createdAtMs: number | undefined, nowMs: number, minMcapUsd: number, minAgeDays: number): Tier {
  const big = mcapUsd !== undefined && mcapUsd >= minMcapUsd;
  const old = createdAtMs !== undefined && nowMs - createdAtMs >= minAgeDays * 86_400_000;
  return big || old ? 'established' : 'early';
}


/** A token's tier from the first market cap and creation time its risk sources give (thresholds in Settings). */
export function tierFor(
  risks: readonly ({ mcapUsd?: number; tokenCreatedAt?: number } | undefined)[],
  nowMs: number,
  t: { establishedMcapUsd: number; establishedAgeDays: number },
): Tier {
  const mcap = risks.map((r) => r?.mcapUsd).find((x) => x !== undefined);
  const created = risks.map((r) => r?.tokenCreatedAt).find((x) => x !== undefined);
  return tierOf(mcap, created, nowMs, t.establishedMcapUsd, t.establishedAgeDays);
}
