import { gaveBack, updatePeak } from './giveback';

describe('give-back', () => {
  it('tracks the best result per run and starts over on a new run', () => {
    let s = updatePeak(undefined, 1, 5, 10);
    s = updatePeak(s, 1, 30, 20);
    s = updatePeak(s, 1, 12, 30);
    expect(s.peak).toBe(30);
    expect(s.peakAt).toBe(20);
    expect(updatePeak(s, 41, 3, 45).peak).toBe(3);
    // The run's start found later (earlier than the peak): same run, peak kept.
    expect(updatePeak(s, 0, 3, 50).peak).toBe(30);
  });

  it('alarms once a +20% peak has given back half; never below the minimum peak; 0 turns it off', () => {
    const s = updatePeak(updatePeak(undefined, 1, 0, 0), 1, 88, 1);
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
    expect(s.low).toBe(-3);
    expect(s.peak).toBe(44);
  });
});
