import { gaveBack, updatePeak } from './giveback';

describe('give-back', () => {
  it('tracks the best result per run and starts over on a new run', () => {
    let s = updatePeak(undefined, 1, 5, 10);
    s = updatePeak(s, 1, 8, 15);
    s = updatePeak(s, 1, 30, 20); // a jump: waits for confirmation
    expect(s.peak).toBe(8);
    s = updatePeak(s, 1, 31, 25); // confirmed
    s = updatePeak(s, 1, 27, 30);
    expect(s.peak).toBe(30);
    expect(s.peakAt).toBe(25);
    expect(updatePeak(s, 3_600_001, 3, 45).peak).toBe(3);
    // The run's start found later (earlier than the peak): same run, peak kept.
    expect(updatePeak(s, 0, 3, 50).peak).toBe(30);
  });

  it('a start that moves later (positions that were never part of this run) starts the peak and low over', () => {
    // scamsem #1: traced from 01:24 through two earlier closed positions (+25% peak); with the 10 s rule its run starts at 02:25.
    let s = updatePeak(undefined, 100, 0, 1000);
    for (const [i, p] of [4, 8, 12, 16, 20, 24, 25, 25].entries()) s = updatePeak(s, 100, p, 1100 + i);
    expect(s.peak).toBe(25);
    // The same start a second later (read from another source): same run.
    expect(updatePeak(s, 1100, 24, 1250).peak).toBe(25);
    s = updatePeak(s, 100 + 3_660_000, -33, 1300);
    expect(s.peak).toBe(0);
    expect(s.low).toBe(-33);
  });

  it('alarms once a +20% peak has given back half; never below the minimum peak; 0 turns it off', () => {
    const s = updatePeak(updatePeak(updatePeak(undefined, 1, 0, 0), 1, 88, 1), 1, 88, 2);
    expect(gaveBack(s, 50, 20, 50)).toBeFalse();
    expect(gaveBack(s, 44, 20, 50)).toBeTrue();
    expect(gaveBack(s, -50, 20, 50)).toBeTrue();
    expect(gaveBack(updatePeak(undefined, 1, 15, 0), 5, 20, 50)).toBeFalse();
    expect(gaveBack(s, 10, 0, 50)).toBeFalse();
  });

  it('a new high well above the old peak re-arms the alarm', () => {
    const s = { since: 1, peak: 30, peakAt: 0, alarmedAt: 5 };
    expect(updatePeak(s, 1, 32, 6).alarmedAt).toBe(5);
    expect(updatePeak(s, 1, 40, 6).alarmedAt).toBeUndefined();
  });

  it('keeps the low as well', () => {
    let s = updatePeak(undefined, 1, 2, 0);
    s = updatePeak(s, 1, -3, 1);
    s = updatePeak(s, 1, 44, 2);
    s = updatePeak(s, 1, 44, 3);
    expect(s.low).toBe(-3);
    expect(s.peak).toBe(44);
  });

  it('a single odd reading mid-rebalance never becomes the peak', () => {
    let s = updatePeak(undefined, 1, 1, 0);
    s = updatePeak(s, 1, 2, 1);
    s = updatePeak(s, 1, 50.6, 2); // PEACE: one read at +50.6%
    s = updatePeak(s, 1, 1.6, 3); // back to +1.6% five seconds later
    expect(s.peak).toBe(2);
  });
});
