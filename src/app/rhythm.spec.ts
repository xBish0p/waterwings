import { momentum } from './advisor';
import { VolumePace } from './models';
import { buildRhythm, busyHourAhead, curveLevel, normalRatio, sessionName, withNormal } from './rhythm';

const DAY0 = Date.UTC(2026, 8, 1) / 1000; // a midnight UTC
/** Hourly [t, volume] for `days`, busy 12-17 UTC (3×) and noisy per pool. */
const pool = (days: number, scale: number, seed: number): [number, number][] =>
  Array.from({ length: days * 24 }, (_, i) => {
    const h = i % 24;
    const noise = 1 + 0.2 * Math.sin(i * 1.7 + seed);
    return [DAY0 + i * 3600, scale * (h >= 12 && h < 17 ? 3 : 1) * noise];
  });

describe('market rhythm', () => {
  const now = (DAY0 + 35 * 86_400) * 1000;
  const r = buildRhythm([pool(35, 1000, 1), pool(35, 50, 2), pool(35, 9000, 3)], now)!;

  it('finds the busy hours whatever the pool sizes', () => {
    expect(r.pools).toBe(3);
    expect(r.hours.reduce((a, b) => a + b, 0) / 24).toBeCloseTo(1, 5);
    expect(r.hours[14] / r.hours[8]).toBeGreaterThan(2.5);
    expect(r.nowVsNormal!).toBeGreaterThan(0.7);
    expect(r.nowVsNormal!).toBeLessThan(1.4);
  });

  it('needs at least 3 pools with a week of history', () => {
    expect(buildRhythm([pool(35, 1, 1), pool(35, 1, 2)], now)).toBeUndefined();
    expect(buildRhythm([pool(5, 1, 1), pool(5, 1, 2), pool(5, 1, 3)], now)).toBeUndefined();
  });

  it('expects a rise going into the busy hours', () => {
    const at13 = DAY0 + 13 * 3600; // an hour into the busy stretch
    expect(curveLevel(r, at13 - 3600, at13)).toBeCloseTo(r.hours[12], 5);
    const pace = { recentMinutes: 60, baseMinutes: 360, staleSec: 0 } as VolumePace;
    expect(normalRatio(r, pace, at13)).toBeGreaterThan(2);
  });

  it('judges hour-plus pace against normal, and leaves short pace raw', () => {
    const at13 = (DAY0 + 13 * 3600) * 1000;
    const long = { source: 't', resolutionSec: 300, recentMinutes: 60, baseMinutes: 360, recentPerMin: 300, basePerMin: 100, staleSec: 0, spark: [], candles: [] } as VolumePace;
    const m = momentum(undefined, withNormal(long, r, at13))!;
    expect(m.adjusted).toBeTrue();
    expect(m.raw).toBe(3);
    expect(m.ratio).toBeLessThan(1.5); // a 3× rise is mostly the time of day
    const short = { ...long, recentMinutes: 2, baseMinutes: 30 };
    const s = momentum(undefined, withNormal(short, r, at13))!;
    expect(s.adjusted).toBeUndefined();
    expect(s.ratio).toBe(3);
    expect(s.normal).toBeDefined();
  });

  it('flags a busy hour starting soon, and names sessions', () => {
    const at1130 = (DAY0 + 11.5 * 3600) * 1000;
    expect(busyHourAhead(r, at1130)?.hourUtc).toBe(12);
    expect(busyHourAhead(r, (DAY0 + 13 * 3600) * 1000)).toBeUndefined();
    expect(sessionName(14, 3)).toBe('US morning / lunch');
    expect(sessionName(2, 6)).toContain('weekend');
  });
});
