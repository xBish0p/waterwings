import { Injectable, signal } from '@angular/core';

/** One group's result (server/daily-rate.mjs). */
export interface RateGroup {
  n: number;
  netSol: number;
  winners: number;
  /** SOL actually in pools × days held. */
  solDays: number;
  /** Net SOL per SOL-day in pools, %. */
  pctPerDay?: number;
}

export interface DailyRate extends RateGroup {
  days: number;
  /** Net SOL per calendar day over the window. */
  perDay: number;
  lastLogAt?: number;
  bySize: (RateGroup & { band: string })[];
  alone: RateGroup;
  alongside: RateGroup;
}

/** Your real rate from closed positions (the journal server reads the position log). Fetched when asked. */
@Injectable({ providedIn: 'root' })
export class DailyRateService {
  readonly days = signal<7 | 30>(7);
  readonly rate = signal<DailyRate | undefined>(undefined);
  readonly error = signal('');

  async load(days: 7 | 30 = this.days()): Promise<void> {
    this.days.set(days);
    try {
      const res = await fetch(`/api/journal/daily-rate?days=${days}`);
      if (!res.ok) throw new Error(`the journal server answered ${res.status} (restart npm start if it's older)`);
      this.rate.set(await res.json());
      this.error.set('');
    } catch (e) {
      this.error.set(String((e as Error)?.message ?? e));
    }
  }
}
