import { geckoJson } from './gecko';
import { Injectable, signal } from '@angular/core';
import { getJson } from './http';
import { MarketRhythm, RHYTHM_BASKET, buildRhythm } from './rhythm';

const KEY = 'lp-close-advisor-rhythm';
/** Rebuilt hourly, so "market volume now vs normal" stays current (9 GeckoTerminal calls). */
const MAX_AGE_MS = 60 * 60_000;

/** Loads the market's hour-of-day volume curve (rhythm.ts), cached in the browser. */
@Injectable({ providedIn: 'root' })
export class RhythmService {
  readonly rhythm = signal<MarketRhythm | undefined>(this.cached());
  readonly error = signal('');
  private loading?: Promise<void>;

  private cached(): MarketRhythm | undefined {
    try {
      const r = JSON.parse(localStorage.getItem(KEY) ?? 'null');
      return r?.hours?.length === 24 ? r : undefined;
    } catch {
      return undefined;
    }
  }

  /** Rebuilds the curve if it's over an hour old. One call per basket pool, spaced for rate limits. */
  refresh(nowMs = Date.now()): Promise<void> {
    const r = this.rhythm();
    if (r && nowMs - r.builtAt < MAX_AGE_MS) return Promise.resolve();
    this.loading ??= (async () => {
      const series: [number, number][][] = [];
      for (const [, pool] of RHYTHM_BASKET) {
        try {
          const res = await geckoJson<any>(`https://api.geckoterminal.com/api/v2/networks/solana/pools/${pool}/ohlcv/hour?aggregate=1&limit=1000&currency=usd`);
          series.push((res.data?.attributes?.ohlcv_list ?? []).map((c: number[]) => [c[0], c[5]] as [number, number]));
        } catch {
          // Skip this pool; the curve needs at least 3.
        }
        await new Promise((ok) => setTimeout(ok, 2500));
      }
      const built = buildRhythm(series, nowMs);
      if (built) {
        this.rhythm.set(built);
        this.error.set('');
        try {
          localStorage.setItem(KEY, JSON.stringify(built));
        } catch {
          // Storage unavailable: kept for this session.
        }
      } else if (!r) {
        this.error.set('Could not build the market volume curve (GeckoTerminal).');
      }
    })().finally(() => (this.loading = undefined));
    return this.loading;
  }
}
