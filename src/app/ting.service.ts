import { Injectable, signal } from '@angular/core';
import { TingFee, TingFields, TingStats } from './ting-fields';

export interface TingAlert {
  id: number;
  t: number;
  text: string;
  urls: string[];
  addresses: { address: string; kind: 'pool' | 'token' | 'unknown'; from: string }[];
  /** The token stats in the text, parsed by the journal server. */
  fields?: TingFields;
  fee?: TingFee;
}

export interface TingStatus {
  state: 'connected' | 'stopped' | 'not-signed-in' | 'error' | 'unavailable';
  message?: string;
  enabled: boolean;
  lastAlertAt?: number;
  alerts: TingAlert[];
  /** The latest stats per pool or token address across every stored alert. */
  byAddress?: Record<string, TingStats & { t: number }>;
}

/**
 * The Ting reader (server/ting.mjs) runs next to the journal server; this polls its status and
 * saved alerts through the journal server and flips its on/off switch. Read-only towards Telegram.
 */
@Injectable({ providedIn: 'root' })
export class TingService {
  readonly status = signal<TingStatus>({ state: 'unavailable', enabled: false, alerts: [] });

  async refresh(): Promise<TingStatus> {
    try {
      const res = await fetch('/api/journal/ting', { cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      const s = (await res.json()) as TingStatus;
      this.status.set({ ...s, alerts: s.alerts ?? [] });
    } catch {
      this.status.set({ state: 'unavailable', enabled: false, alerts: [] });
    }
    return this.status();
  }

  async setEnabled(enabled: boolean): Promise<void> {
    await fetch('/api/journal/ting-config', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled }) });
    await this.refresh();
  }
}
