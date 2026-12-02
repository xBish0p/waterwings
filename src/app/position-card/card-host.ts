/**
 * What a position card needs from the page that isn't in a store yet: privacy and the card's own
 * actions. App provides it. Alarms and alerts come from AlertsStore, held-position Smart LP alerts
 * from IncomingAlertsService.
 */
export abstract class CardHost {
  abstract toggle(rowId: string): void;
  abstract toggleWaiting(rowId: string): void;
  abstract walletText(address: string): string;
}
