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
  /** Positions left out: they closed while the app was off, so their last row may not be their result. */
  unseen: number;
  /** Closed positions whose size couldn't be told: in n and net, not in the per-SOL-day rate or size bands. */
  unsized: number;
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

  /** Only the newest request's answer is kept (a slow 30d reply never lands after a 7d click). */
  private seq = 0;
  async load(days: 7 | 30 = this.days()): Promise<void> {
    this.days.set(days);
    const mine = ++this.seq;
    try {
      const res = await fetch(`/api/journal/daily-rate?days=${days}`);
      if (!res.ok) throw new Error(`the journal server answered ${res.status} (restart npm start if it's older)`);
      const body = (await res.json()) as DailyRate;
      if (mine !== this.seq) return;
      this.rate.set(body);
      this.error.set('');
    } catch (e) {
      if (mine === this.seq) this.error.set(String((e as Error)?.message ?? e));
    }
  }
}
