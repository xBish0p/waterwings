import { TestBed } from '@angular/core/testing';
import { SettingsService, stopMinutes } from './settings.service';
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

describe('settings backup export', () => {
  const KEY = 'lp-close-advisor';
  let saved: string | null;
  beforeEach(() => {
    saved = localStorage.getItem(KEY);
    jasmine.clock().install();
  });
  afterEach(() => {
    TestBed.resetTestingModule();
    jasmine.clock().uninstall();
    if (saved === null) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, saved);
  });

  it('posts the wallets, watched wallets and thresholds (never keys) 5 s after the last change', () => {
    const fetchSpy = spyOn(window, 'fetch').and.resolveTo(new Response('{}', { status: 200 }));
    const settings = TestBed.inject(SettingsService);
    settings.wallets.set([]);
    settings.keys.update((k) => ({ ...k, gmgn: 'fake-key' }));
    TestBed.runInInjectionContext(() => settings.startExport());
    TestBed.tick();
    jasmine.clock().tick(3000);
    settings.wallets.set([{ address: 'FakeWa11et1111111111111111111111111111111111', label: 'Test', hawkfi: true, learn: true }]);
    TestBed.tick();
    jasmine.clock().tick(4999);
    expect(fetchSpy).not.toHaveBeenCalled();
    jasmine.clock().tick(1);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.calls.mostRecent().args as [string, RequestInit];
    expect(url).toContain('/api/journal/settings-export');
    const body = JSON.parse(String(init.body));
    expect(Object.keys(body)).toEqual(['wallets', 'watched', 'thresholds']);
    expect(body.wallets[0].label).toBe('Test');
    expect(String(init.body)).not.toContain('fake-key');
  });
});
