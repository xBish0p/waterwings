import { Injectable, inject } from '@angular/core';
import { SettingsService } from './settings.service';
import { GmgnClient } from './gmgn';

/**
 * The one GMGN client for the whole app (token risk, holder clusters, the watched-wallet search), so
 * every caller shares the queue, the plan's rate limit and any rate-limit pause.
 */
@Injectable({ providedIn: 'root' })
export class GmgnService {
  private readonly settings = inject(SettingsService);
  readonly client = new GmgnClient(
    () => this.settings.keys().gmgn,
    (...a) => fetch(...a),
    Date.now,
    () => this.settings.thresholds().gmgnPlan || 5,
  );

  constructor() {
    // Temporary: GMGN field names (no values or addresses) to data/gmgn-fields.jsonl, to spot Proxima fields.
    this.client.onFields = (line) => {
      const t = Date.now();
      void fetch('/api/journal/gmgn-fields', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify([{ id: `${line.path}:${t}`, t, ...line }]) }).catch(() => undefined);
    };
  }

  get enabled(): boolean {
    return !!this.settings.keys().gmgn;
  }
}
