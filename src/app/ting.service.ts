import { Injectable, signal } from '@angular/core';
import { TingFee, TingFields, TingStats } from './ting-fields';
import { SMART_ID_BASE, SmartLpFields } from './smart-lp';

export interface TingAlert {
  id: number;
  t: number;
  text: string;
  urls: string[];
  addresses: { address: string; kind: 'pool' | 'token' | 'unknown'; from: string }[];
  /** The token stats in the text, parsed by the journal server. */
  fields?: TingFields;
  fee?: TingFee;
  /** Set for alerts from the Smart LP topic (their ids are offset by SMART_ID_BASE). */
  source?: 'smartlp';
  smart?: SmartLpFields;
}

export interface SmartLpStatus {
  state: 'connected' | 'stopped' | 'off' | 'error';
  message?: string;
  enabled: boolean;
  lastAlertAt?: number;
  alerts: TingAlert[];
}

export interface TingStatus {
  state: 'connected' | 'stopped' | 'not-signed-in' | 'error' | 'unavailable';
  message?: string;
  enabled: boolean;
  lastAlertAt?: number;
  alerts: TingAlert[];
  /** The latest stats per pool or token address across every stored alert. */
  byAddress?: Record<string, TingStats & { t: number }>;
  /** The Smart LP topic (same reader, same on/off, plus its own switch). */
  smartLp?: SmartLpStatus;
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
      const smart = s.smartLp;
      this.status.set({
        ...s,
        alerts: s.alerts ?? [],
        smartLp: smart ? { ...smart, alerts: (smart.alerts ?? []).map((a) => ({ ...a, id: SMART_ID_BASE + a.id, source: 'smartlp' as const })) } : undefined,
      });
    } catch {
      this.status.set({ state: 'unavailable', enabled: false, alerts: [] });
    }
    return this.status();
  }

  async setEnabled(enabled: boolean): Promise<void> {
    await fetch('/api/journal/ting-config', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled }) });
    await this.refresh();
  }

  /** Smart LP topic on or off (the reader reconnects to match). */
  async setSmartLp(smartLp: boolean): Promise<void> {
    await fetch('/api/journal/ting-config', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ smartLp }) });
    await this.refresh();
  }
}
