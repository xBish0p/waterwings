import { marketClock } from './market-clock';
import { MarketRhythm } from '../rhythm';

describe('marketClock', () => {
  // 2026-12-01 14:30 UTC, a Tuesday.
  const now = Date.UTC(2026, 11, 1, 14, 30);
  const rhythm = (level: number): MarketRhythm => ({ builtAt: now, hours: Array.from({ length: 24 }, () => level), nowVsNormal: 1.4, pools: 9, days: 21 }) as MarketRhythm;

  it('names the session and leaves the rest out before the curve has loaded', () => {
    const mc = marketClock(now, undefined);
    expect(mc.session).toBeTruthy();
    expect(mc.usual).toBeUndefined();
    expect(mc.nowVsNormal).toBeUndefined();
    expect(mc.busyAhead).toBeUndefined();
  });

  it('says how busy this hour usually is, from the curve', () => {
    expect(marketClock(now, rhythm(1.3)).usual).toBe('usually busy');
    expect(marketClock(now, rhythm(0.7)).usual).toBe('usually quiet');
    expect(marketClock(now, rhythm(1)).usual).toBe('usually average');
    expect(marketClock(now, rhythm(1)).nowVsNormal).toBe(1.4);
  });
});
