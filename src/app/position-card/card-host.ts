import { Signal } from '@angular/core';
import { SmartLpSummary } from '../smart-lp';

/**
 * What a position card needs from the page that isn't in a store yet: privacy, the card's own actions
 * and held-position Smart LP alerts. App provides it. Alarms and alerts come from AlertsStore.
 */
export abstract class CardHost {
  abstract toggle(rowId: string): void;
  abstract toggleWaiting(rowId: string): void;
  abstract walletText(address: string): string;
  abstract readonly heldSmart: Signal<Map<string, { summary: SmartLpSummary; t: number }>>;
}
