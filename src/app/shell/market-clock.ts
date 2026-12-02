import { MarketRhythm, busyHourAhead, sessionName } from '../rhythm';

/** What the header's market clock shows: the session, how busy this hour usually is, and volume vs normal now. */
export interface MarketClock {
  session: string;
  usual?: 'usually busy' | 'usually quiet' | 'usually average';
  level?: number;
  nowVsNormal?: number;
  busyAhead?: { hourUtc: number; inMin: number; level: number };
}

/** Header market clock: session, and market volume vs normal for the hour (copied from App's `marketClock`). */
export function marketClock(nowMs: number, r: MarketRhythm | undefined): MarketClock {
  const now = new Date(nowMs);
  const level = r?.hours[now.getUTCHours()];
  return {
    session: sessionName(now.getUTCHours(), now.getUTCDay()),
    usual: level === undefined ? undefined : level >= 1.2 ? 'usually busy' : level <= 0.8 ? 'usually quiet' : 'usually average',
    level,
    nowVsNormal: r?.nowVsNormal,
    busyAhead: r ? busyHourAhead(r, nowMs) : undefined,
  };
}
