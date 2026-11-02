import { volumePerMin, vsEntry } from './entry-volume';

describe('entry volume', () => {
  const bars: [number, number][] = [[0, 600], [300, 900], [600, 1200], [900, 300], [1200, 300], [1500, 300]];
  it('averages the 15 minutes before a time, per minute', () => {
    expect(volumePerMin(bars, 600)).toBeCloseTo((600 + 900 + 1200) / 15, 9);
    expect(volumePerMin(bars, 1500)).toBeCloseTo(60, 9);
    expect(volumePerMin([], 600)).toBeUndefined();
  });
  it('compares now with entry', () => {
    expect(vsEntry(180, 60)).toBeCloseTo(1 / 3, 9);
    expect(vsEntry(undefined, 60)).toBeUndefined();
  });
});
