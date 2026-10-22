import { Injectable, computed, signal } from '@angular/core';
import { getJson, postJson } from './http';
import { netResult } from './learn';
import { RerangeEntry, RerangeOutcome, rerangeRecord, scoreRerange } from './rerange';

const API = '/api/journal';
/** Horizons each suggestion is scored at, minutes. */
const HORIZONS = [60, 240];
/** One logged suggestion per position per this many minutes. */
const LOG_EVERY_MIN = 30;

/**
 * Logs "Re-range or wait" suggestions to the journal server (data/rerange.jsonl) and scores them
 * at 1h and 4h on real candles (data/rerange-outcomes.jsonl). Without the journal server nothing
 * is logged and the record stays empty.
 */
@Injectable({ providedIn: 'root' })
export class RerangeService {
  readonly entries = signal<RerangeEntry[]>([]);
  readonly outcomes = signal<RerangeOutcome[]>([]);
  readonly available = signal(false);
  readonly record = computed(() => rerangeRecord(this.entries(), this.outcomes()));
  private loaded?: Promise<void>;
  private scoring = false;

  load(): Promise<void> {
    this.loaded ??= (async () => {
      try {
        const [e, o] = await Promise.all([
          getJson<RerangeEntry[]>(`${location.origin}${API}/rerange`),
          getJson<RerangeOutcome[]>(`${location.origin}${API}/rerange-outcomes`),
        ]);
        this.entries.set(Array.isArray(e) ? e : []);
        this.outcomes.set(Array.isArray(o) ? o : []);
        this.available.set(true);
      } catch {
        // An older journal server (restart needed) or none: no logging, no record.
        this.available.set(false);
      }
    })();
    return this.loaded;
  }

  /** Logs a suggestion unless this position had one in the last 30 minutes. */
  async log(e: RerangeEntry): Promise<void> {
    await this.load();
    if (!this.available()) return;
    const recent = this.entries().some((x) => x.key === e.key && e.t - x.t < LOG_EVERY_MIN * 60_000);
    if (recent) return;
    this.entries.update((list) => [...list, e]);
    await postJson(`${location.origin}${API}/rerange`, e).catch(() => undefined);
  }

  /** Scores suggestions whose horizon has passed (a few per call), on 5-minute candles. */
  async score(now = Date.now()): Promise<void> {
    await this.load();
    if (!this.available() || this.scoring) return;
    this.scoring = true;
    try {
      const done = new Set(this.outcomes().map((o) => `${o.id}|${o.horizonMin}`));
      let fetches = 0;
      for (const e of this.entries()) {
        for (const h of HORIZONS) {
          if (done.has(`${e.id}|${h}`) || now < e.t + (h + 10) * 60_000 || fetches >= 6) continue;
          fetches++;
          const t0 = Math.floor(e.t / 1000);
          try {
            const res = await getJson<any>(`https://dlmm.datapi.meteora.ag/pools/${e.pool}/ohlcv?timeframe=5m&start_time=${t0 - 300}&end_time=${t0 + h * 60 + 60}`);
            const candles = ((res.data ?? []) as any[])
              .map((c) => ({ t: Number(c.timestamp), close: Number(c.close), volume: Number(c.volume) || 0 }))
              .filter((c) => c.t >= t0 - 300 && c.t <= t0 + h * 60)
              .sort((a, b) => a.t - b.t);
            const o = scoreRerange(e, h, candles, now, netResult);
            if (!o) continue;
            this.outcomes.update((list) => [...list, o]);
            await postJson(`${location.origin}${API}/rerange-outcomes`, o).catch(() => undefined);
          } catch {
            // Try again on the next round.
          }
        }
      }
    } finally {
      this.scoring = false;
    }
  }
}
