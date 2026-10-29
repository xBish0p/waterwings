import { Injectable } from '@angular/core';
import { VolumePace } from './models';
import { Band, Bar, readyBars, rollUp } from './horizon';
import { volumeDrift } from './drift';
import { trendState } from './indicators';
import { HorizonRead } from './monitor';
import { geckoJson } from './gecko';
import { meteoraOhlcv } from './candles.service';
import { PRIORITY_HELD } from './rate-gate';

const G = 'https://api.geckoterminal.com/api/v2/networks/solana/pools/';

const fromGecko = (res: any): Bar[] =>
  ((res?.data?.attributes?.ohlcv_list ?? []) as number[][]).map(([t, o, h, l, c, v]) => ({ t, open: o, high: h, low: l, close: c, volume: v || 0 })).sort((a, b) => a.t - b.t);

/**
 * Candles at a position's band (horizon.ts) and what they say: this pool's volume against its own
 * normal drift, and the Supertrend / 20 EMA trend. All GeckoTerminal calls go through the shared
 * rate gate and its cache (5m bars reused 2 min, 15m 5 min, hourly 30 min), with Meteora as backup.
 */
@Injectable({ providedIn: 'root' })
export class HorizonService {
  /** Bars for a pool at a band (and their candle size): from the pace for band 1, else the band's own candles. */
  async bars(pool: string, band: Band, pace?: VolumePace): Promise<{ bars: Bar[]; res: number }> {
    // Band 1 reads the live pace, which is Meteora 5m candles when GeckoTerminal is unavailable.
    if (band.resolutionSec === 60) return { bars: (pace?.candles ?? []).map((c) => ({ ...c })), res: pace?.resolutionSec ?? 60 };
    return { bars: await this.bandBars(pool, band), res: band.resolutionSec };
  }

  private async bandBars(pool: string, band: Band): Promise<Bar[]> {
    const done = (b: Bar[]) => b.filter((x) => x.t + band.resolutionSec <= Date.now() / 1000);
    try {
      if (band.resolutionSec === 3600) return done(fromGecko(await geckoJson<any>(`${G}${pool}/ohlcv/hour?aggregate=1&limit=200&currency=usd`, PRIORITY_HELD)));
      const agg = band.resolutionSec / 60;
      // Enough bars for the baseline plus the recent window: 5m × 100 = 8h, 15m × 120 = 30h. The 5m
      // request is the same one the established pace makes (160 bars), so the shared cache answers
      // both; only its last 100 are used, as before.
      if (agg === 5) return done(fromGecko(await geckoJson<any>(`${G}${pool}/ohlcv/minute?aggregate=5&limit=160&currency=usd`, PRIORITY_HELD)).slice(-100));
      return done(fromGecko(await geckoJson<any>(`${G}${pool}/ohlcv/minute?aggregate=${agg}&limit=120&currency=usd`, PRIORITY_HELD)));
    } catch {
      // Meteora: 5m candles over 6h (rolled up for 15m), or 1h candles over 2 days.
      const now = Math.floor(Date.now() / 1000);
      const tf = band.resolutionSec === 3600 ? '1h' : '5m';
      const from = now - (band.resolutionSec === 3600 ? 2 * 86400 : 6 * 3600);
      const res = await meteoraOhlcv(pool, tf, from, now).catch(() => undefined);
      const raw: Bar[] = (res?.data ?? []).map((c: any) => ({ t: Number(c.timestamp), open: Number(c.open), high: Number(c.high), low: Number(c.low), close: Number(c.close), volume: Number(c.volume) || 0 }));
      return done(band.resolutionSec === 900 ? rollUp(raw, 300, 900) : raw);
    }
  }

  /** Drift and trend for one position at its band; `prevStreak` carries the quiet streak between reads. */
  async read(pool: string, band: Band, pace: VolumePace | undefined, prev: { streak: number; barT?: number } | undefined, waiting = false): Promise<HorizonRead & { barT?: number }> {
    const raw = await this.bars(pool, band, pace).catch(() => ({ bars: [] as Bar[], res: band.resolutionSec }));
    // On the band's grid, no-trade intervals as zero; nothing assumed past the newest candle, and no
    // reading from coarser candles or stale data (unknown is not zero).
    const ready = readyBars(raw.bars, raw.res, band, Date.now() / 1000);
    const bars = ready.bars;
    const drift = volumeDrift(bars, Math.max(1, Math.round((band.recentMin * 60) / band.resolutionSec)), Math.round((band.baselineMin * 60) / band.resolutionSec));
    const ohlc = bars.filter((b) => b.close).slice(-200).map((b) => ({ t: b.t, high: b.high ?? b.close!, low: b.low ?? b.close!, close: b.close! }));
    const trend = ohlc.length >= 30 ? trendState(ohlc) : undefined;
    // Persistence counts bars, not refreshes: the streak moves only when a new bar has closed.
    const barT = bars.at(-1)?.t;
    let streak = prev?.streak ?? 0;
    if (barT !== undefined && barT !== prev?.barT) streak = drift && drift.z <= -2 ? streak + 1 : 0;
    return { band, drift, trend, quietStreak: streak, waiting, barT, staleMin: ready.staleMin, coarser: ready.coarser };
  }
}
