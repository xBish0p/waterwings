import type { RankedPool } from '../pool-pick';
import { Signal } from '@angular/core';
import { Prediction } from '../learn';
import { PoolSummary } from '../poolcheck';
import { FeedRow } from '../pools-sidebar/pools-host';

/** The running or last Pool check, in the few lines the search box shows. */
export interface QuickView {
  name: string;
  pool: string;
  mint?: string;
  binStep: number;
  feePct?: number;
  quick?: { call: string; gainPct?: number };
  hold?: { call: string; pProfit?: number };
  /** Suggested range for the planned hold: how far price can fall before leaving it, %. */
  rangeDropPct?: number;
  stopPct?: number;
  mcap?: number;
  tvl?: number;
  warnings: string[];
  /** Holders, Solana Tracker or GMGN still being filled in. */
  filling: boolean;
}

/** What the search box needs from the page: the Pool check itself, its result, and the Pools feed. */
export abstract class QuickCheckHost {
  abstract readonly quickView: Signal<QuickView | undefined>;
  abstract readonly checkBusy: Signal<boolean>;
  abstract readonly checkMessage: Signal<string>;
  abstract readonly checkChoices: Signal<(PoolSummary & { tvl: number; volume24h: number })[]>;
  abstract readonly missedOpens: Signal<{ p: Prediction; ids: string[] }[]>;
  abstract readonly feedRows: Signal<FeedRow[]>;
  /** Runs a Pool check of a pool or token address (the same check as the Pool check tab). */
  abstract quickCheck(address: string): Promise<void>;
  abstract pickPool(p: PoolSummary & { tvl: number; volume24h: number }): Promise<void>;
  /** The token's pools ranked by fee yield, and the one picked (suggested or clicked). */
  abstract readonly rankedChoices: Signal<RankedPool<PoolSummary & { tvl: number; volume24h: number }>[]>;
  abstract readonly pickedPool: Signal<string>;
  abstract openCheck(p: { id: string; pool: string; mint?: string; plan?: unknown }): void;
  /** The Pool check tab, with the full result. */
  abstract openFullCheck(): void;
  abstract callText(p: Prediction): { text: string; tone: 'hold' | 'watch' | 'muted' };
  abstract shortAge(ms: number): string;
}
