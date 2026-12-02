import { Signal } from '@angular/core';
import { RecentRow } from '../check-log';
import { Prediction } from '../learn';
import { SourceTally } from '../pools-feed';

/** One row of the Pools sidebar: a token's newest check, how many there were, and an earlier Open. */
export type FeedRow = RecentRow & { n: number; openP?: Prediction; skip: boolean; sources?: SourceTally; lastAt?: number };

/** A check as the rows read it. */
type Check = { id: string; pool: string; mint?: string; plan?: unknown };

/**
 * What the Pools sidebar and its rows still need from the page: the Pool check's state and the actions
 * that run or open a check. The feed itself (rows, filters, Missed Opens, marks, timelines) comes from
 * ChecksFeedStore, the Telegram reader's switches and "check this alert now" from IncomingAlertsService,
 * the rail fold from UiPrefsStore. App provides it.
 */
export abstract class PoolsHost {
  abstract readonly activeChecks: Signal<number>;
  abstract readonly newOpens: Signal<number>;
  abstract readonly userChecks: Signal<number>;
  abstract readonly checkingName: Signal<string>;
  abstract readonly checkingPool: Signal<string>;
  abstract readonly checkBusy: Signal<boolean>;
  abstract openCheck(p: Check): void;
  abstract recheckRow(r: FeedRow): void;
}
