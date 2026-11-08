import { stopMinutes } from './settings.service';
import { DEFAULT_THRESHOLDS } from './models';

describe('time stop moved to minutes', () => {
  it('a stored value in hours moves over, never lost (2h becomes 120)', () => {
    expect(stopMinutes({ ...DEFAULT_THRESHOLDS, personalStopHours: 2 } as never, { personalStopHours: 2 }).personalStopMin).toBe(120);
    expect(stopMinutes({ ...DEFAULT_THRESHOLDS } as never, { personalStopHours: 0 }).personalStopMin).toBe(0);
    expect(stopMinutes({ ...DEFAULT_THRESHOLDS } as never, { personalStopHours: 1.5 }).personalStopMin).toBe(90);
  });

  it('a value already in minutes stays, and the old field is dropped', () => {
    const t = stopMinutes({ ...DEFAULT_THRESHOLDS, personalStopMin: 30, personalStopHours: 2 } as never, { personalStopHours: 2, personalStopMin: 30 });
    expect(t.personalStopMin).toBe(30);
    expect('personalStopHours' in t).toBeFalse();
    expect(stopMinutes({ ...DEFAULT_THRESHOLDS } as never, undefined).personalStopMin).toBe(120);
  });
});
