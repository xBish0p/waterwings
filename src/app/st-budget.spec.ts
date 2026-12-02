import { TestBed } from '@angular/core/testing';
import { asOf, nextDay, periodStart, rollPeriod, stDue, stGate, stStopError } from './st-budget';
import { StService } from './st.service';
import { SettingsService } from './settings.service';

const MIN = 60_000;
const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime();

describe('Solana Tracker credit rules', () => {
  it('fetches for a check or a new position after 30 min, hourly when held, 10 min apart on events', () => {
    const now = at(2026, 10, 24);
    expect(stDue(undefined, 'held', now)).toBeTrue();
    expect(stDue(now - 29 * MIN, 'check', now)).toBeFalse();
    expect(stDue(now - 30 * MIN, 'check', now)).toBeTrue();
    expect(stDue(now - 45 * MIN, 'new', now)).toBeTrue();
    expect(stDue(now - 59 * MIN, 'held', now)).toBeFalse();
    expect(stDue(now - 60 * MIN, 'held', now)).toBeTrue();
    expect(stDue(now - 9 * MIN, 'event', now)).toBeFalse();
    expect(stDue(now - 10 * MIN, 'event', now)).toBeTrue();
  });

  it('starts the billing period on the renew day (a short month renews on its last day)', () => {
    expect(periodStart(at(2026, 10, 24), 15)).toBe(new Date(2026, 9, 15).getTime());
    expect(periodStart(at(2026, 10, 10), 15)).toBe(new Date(2026, 8, 15).getTime());
    expect(periodStart(at(2026, 3, 5), 31)).toBe(new Date(2026, 1, 28).getTime());
    expect(periodStart(at(2026, 10, 1, 0), 1)).toBe(new Date(2026, 9, 1).getTime());
  });

  it('resets credits when a new period starts, keeping any pause', () => {
    const u = { periodStart: new Date(2026, 8, 1).getTime(), credits: 900, pausedUntil: 5, pauseReason: 'x' };
    expect(rollPeriod(u, at(2026, 9, 20), 1)).toBe(u);
    expect(rollPeriod(u, at(2026, 10, 2), 1)).toEqual({ periodStart: new Date(2026, 9, 1).getTime(), credits: 0, pausedUntil: 5, pauseReason: 'x' });
  });

  it('pauses at 80% of the budget, and until tomorrow after a 402 or 429', () => {
    const now = at(2026, 10, 24);
    const u = { periodStart: 0, credits: 1999 };
    expect(stGate(u, 2500, now).ok).toBeTrue();
    expect(stGate({ ...u, credits: 2000 }, 2500, now)).toEqual({ ok: false, reason: 'budget', message: 'Solana Tracker paused: budget' });
    expect(stGate({ ...u, pausedUntil: nextDay(now), pauseReason: 'rate limited (429)' }, 2500, now).ok).toBeFalse();
    expect(stGate({ ...u, pausedUntil: nextDay(now) }, 2500, nextDay(now)).ok).toBeTrue();
    expect(nextDay(now)).toBe(new Date(2026, 9, 25).getTime());
    expect(stStopError(new Error('data.solanatracker.io answered 429.'))).toContain('429');
    expect(stStopError(new Error('data.solanatracker.io answered 402.'))).toContain('402');
    expect(stStopError(new Error('data.solanatracker.io answered 404.'))).toBeUndefined();
  });

  it('says how old the data is', () => {
    const now = at(2026, 10, 24);
    expect(asOf(now - 20_000, now)).toBe('as of just now');
    expect(asOf(now - 7 * MIN, now)).toBe('as of 7m ago');
    expect(asOf(now - 75 * MIN, now)).toBe('as of 1h 15m ago');
  });
});

describe('StService', () => {
  let calls: string[];
  let status: number;
  let svc: StService;

  beforeEach(() => {
    calls = [];
    status = 200;
    try {
      localStorage.removeItem('lp-advisor.st-usage');
    } catch {}
    spyOn(window, 'fetch').and.callFake((async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/journal/st-usage')) return new Response(init?.method === 'PUT' ? '{"ok":true}' : '{}', { status: 200 });
      // Only Solana Tracker calls count (not a request left running by an earlier spec).
      if (!url.startsWith('https://data.solanatracker.io/')) return new Response('[]', { status: 200 });
      calls.push(url);
      if (status !== 200) return new Response('{}', { status });
      if (url.endsWith('/bundlers')) return new Response(JSON.stringify({ percentage: 12 }), { status: 200 });
      return new Response(JSON.stringify({ risk: { snipers: { totalPercentage: 8 }, insiders: { totalPercentage: 3 }, dev: { percentage: 1 }, rugged: false } }), { status: 200 });
    }) as typeof fetch);
    TestBed.configureTestingModule({});
    const settings = TestBed.inject(SettingsService);
    settings.keys.update((k) => ({ ...k, solanaTracker: 'k' }));
    settings.thresholds.update((t) => ({ ...t, stBudget: 10, stRenewDay: 1 }));
    svc = TestBed.inject(StService);
    svc.gapMs = 0;
  });

  it('asks once for a token, shares the request in flight, and counts 2 credits', async () => {
    const now = Date.now();
    const [a, b] = await Promise.all([svc.fetch('M', 'check', now), svc.fetch('M', 'held', now)]);
    expect(calls.length).toBe(2);
    expect(a).toBe(b);
    expect(a.ok && a.risk.snipersPct).toBe(8);
    expect(a.ok && a.risk.bundlersPct).toBe(12);
    expect(svc.sessionCredits()).toBe(2);
    // Within 30 min a check reuses it; an event 10 min later fetches again.
    await svc.fetch('M', 'check', now + 20 * MIN);
    expect(calls.length).toBe(2);
    await svc.fetch('M', 'event', now + 10 * MIN);
    expect(calls.length).toBe(4);
  });

  it('stops at 80% of the budget', async () => {
    const now = Date.now();
    for (const m of ['A', 'B', 'C', 'D']) await svc.fetch(m, 'check', now);
    expect(svc.usage().credits).toBe(8);
    const r = await svc.fetch('E', 'check', now);
    expect(calls.length).toBe(8);
    expect(r).toEqual(jasmine.objectContaining({ ok: false, paused: true, message: 'Solana Tracker paused: budget' }));
  });

  it('pauses 15 minutes after a 429 (not all day), and keeps the last data', async () => {
    const now = Date.now();
    await svc.fetch('M', 'check', now);
    status = 429;
    const r = await svc.fetch('M', 'event', now + 15 * MIN);
    expect(r.ok).toBeTrue();
    expect(svc.gate().ok).toBeFalse();
    // The 429 came at now + 15 min: paused until 15 minutes after that, not tomorrow.
    expect(svc.usage().pausedUntil).toBe(now + 30 * MIN);
    await svc.fetch('N', 'check', now + 16 * MIN);
    expect(calls.length).toBe(4);
  });

  it('sends its two requests one after the other, spaced apart', async () => {
    svc.gapMs = 50;
    const times: number[] = [];
    (window.fetch as jasmine.Spy).and.callFake((async (input: RequestInfo | URL) => {
      if (String(input).includes('/api/journal/st-usage')) return new Response('{}', { status: 200 });
      times.push(Date.now());
      return new Response('{}', { status: 200 });
    }) as typeof fetch);
    await svc.fetch('S', 'check', Date.now());
    expect(times.length).toBe(2);
    expect(times[1] - times[0]).toBeGreaterThanOrEqual(45);
  });

  it('a check you started goes ahead of background requests waiting their turn', async () => {
    svc.gapMs = 20;
    const order: string[] = [];
    (window.fetch as jasmine.Spy).and.callFake((async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/journal/st-usage')) return new Response('{}', { status: 200 });
      if (!url.startsWith('https://data.solanatracker.io/')) return new Response('[]', { status: 200 });
      order.push(url.split('/tokens/')[1]);
      return new Response('{}', { status: 200 });
    }) as typeof fetch);
    const now = Date.now();
    const bg = [svc.fetch('B1', 'check', now), svc.fetch('B2', 'check', now)];
    const mine = svc.fetch('U', 'check', now, true);
    await Promise.all([...bg, mine]);
    // B1's first request was already going; then both of yours, then the rest.
    expect(order.slice(0, 3)).toEqual(['B1', 'U', 'U/bundlers']);
    expect(order.length).toBe(6);
  });
});
