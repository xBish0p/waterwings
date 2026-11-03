import { Signal } from '@angular/core';
import { Alarm } from '../close-alarm';
import { AlertRow, AlertSource } from '../alerts';
import { AlertKind } from '../monitor';
import { Assessment } from '../models';
import { SmartLpSummary } from '../smart-lp';

/**
 * What a position card needs from the page that isn't the positions store yet: Close alarms, alerts,
 * privacy and the card's own actions. App provides it; it moves into the alerts store later.
 */
export abstract class CardHost {
  abstract alarmFor(rowId: string): Alarm | undefined;
  abstract acknowledge(rowId: string): void;
  abstract snoozeAlarm(rowId: string): void;
  abstract toggle(rowId: string): void;
  abstract toggleWaiting(rowId: string): void;
  abstract walletText(address: string): string;
  abstract cardAlertFor(a: Assessment): { al: AlertRow; repeat: boolean } | undefined;
  abstract alertLabel(kind: AlertKind, source?: AlertSource): string;
  abstract alertTone(kind: AlertKind): 'close' | 'watch' | 'hold';
  abstract readonly heldSmart: Signal<Map<string, { summary: SmartLpSummary; t: number }>>;
}
