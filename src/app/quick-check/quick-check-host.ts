import { Signal } from '@angular/core';
import { Prediction } from '../learn';
import { FeedRow } from '../pools-sidebar/pools-host';

export type { QuickView } from '../pool-check.service';

/**
 * What the search box still reads from the page: the Pools feed's Missed Opens and recent checks.
 * The Pool check itself comes from PoolCheckService; this goes when the checks feed has its own store.
 */
export abstract class QuickCheckHost {
  abstract readonly missedOpens: Signal<{ p: Prediction; ids: string[] }[]>;
  abstract readonly feedRows: Signal<FeedRow[]>;
  abstract openCheck(p: { id: string; pool: string; mint?: string; plan?: unknown }): void;
  abstract callText(p: Prediction): { text: string; tone: 'hold' | 'watch' | 'muted' };
  abstract shortAge(ms: number): string;
}
