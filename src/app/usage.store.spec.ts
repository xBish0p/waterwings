import { geckoGate } from './gecko';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { UsageStore } from './usage.store';
import { GmgnService } from './gmgn.service';
import { rpcGate } from './http';
import { usage } from './usage';

/** A fetch answer whose body resolves at once (a real Response's json() can take several ticks). */
const answer = (body: unknown, ok = true) => (async () => ({ ok, json: async () => body }) as Response) as typeof fetch;
const settle = () => new Promise((r) => setTimeout(r));

describe('UsageStore', () => {
  let fetchSpy: jasmine.Spy;
  beforeEach(() => {
    fetchSpy = spyOn(window, 'fetch').and.callFake(answer({ sent: 3, cached: 2, limited: 1 }));
  });

  it('toggles a source open and shut in the usage table', () => {
    const store = TestBed.inject(UsageStore);
    store.toggleUsage('Meteora');
    store.toggleUsage('Jupiter');
    expect([...store.usageOpen()]).toEqual(['Meteora', 'Jupiter']);
    const before = store.usageOpen();
    store.toggleUsage('Meteora');
    expect([...store.usageOpen()]).toEqual(['Jupiter']);
    // A new set each time, so the template sees the change.
    expect(store.usageOpen()).not.toBe(before);
  });

  it('scales counts to an hour when less than an hour has been seen', () => {
    const store = TestBed.inject(UsageStore);
    store.usageSpan.set(15);
    expect(store.perHour(5)).toBe('20');
    store.usageSpan.set(60);
    expect(store.perHour(5)).toBe('5');
    store.usageSpan.set(90);
    expect(store.perHour(7)).toBe('7');
  });

  it('refreshUsage reads the ledger and the journal server GeckoTerminal budget', async () => {
    const store = TestBed.inject(UsageStore);
    store.refreshUsage();
    expect(store.usageRows()).toEqual(usage.report());
    expect(store.usageSpan()).toBe(usage.hourSpanMin());
    expect(fetchSpy).toHaveBeenCalledWith('/api/journal/gt-stats');
    await settle();
    expect(store.gtServer()).toEqual({ sent: 3, cached: 2, limited: 1 });
  });

  it('clears the server budget when the journal server is down or answers junk', async () => {
    const store = TestBed.inject(UsageStore);
    store.gtServer.set({ sent: 1, cached: 0, limited: 0 });
    fetchSpy.and.callFake(answer({ nope: 1 }));
    store.refreshUsage();
    await settle();
    expect(store.gtServer()).toBeUndefined();
    store.gtServer.set({ sent: 1, cached: 0, limited: 0 });
    fetchSpy.and.callFake((async () => { throw new Error('down'); }) as typeof fetch);
    store.refreshUsage();
    await settle();
    expect(store.gtServer()).toBeUndefined();
  });

  it('says when the Solana RPC is rate limited, and nothing when no gate is paused', () => {
    const store = TestBed.inject(UsageStore);
    const saved = rpcGate.pausedUntil;
    // GeckoTerminal's gate is shared too: another spec may have left it paused.
    const savedGecko = geckoGate.pausedUntil;
    try {
      rpcGate.pausedUntil = 0;
      geckoGate.pausedUntil = 0;
      expect(store.limitNote()).toBeUndefined();
      rpcGate.pausedUntil = Date.now() + 60_000;
      expect(store.limitNote()).toMatch(/RPC rate limited/);
    } finally {
      rpcGate.pausedUntil = saved;
      geckoGate.pausedUntil = savedGecko;
    }
  });

  it('reports GMGN calls this session and endpoints not on the plan', () => {
    const store = TestBed.inject(UsageStore);
    const c = TestBed.inject(GmgnService).client;
    expect(store.gmgnUsage()).toBe(`${c.sent} calls (weight ${c.sentWeight}) this session`);
    c.unavailable.set('/v1/x', 'x-endpoint');
    try {
      expect(store.gmgnUsage()).toContain('; not on your plan: x-endpoint');
    } finally {
      c.unavailable.delete('/v1/x');
    }
  });

  it('shows the budget periods as a short date', () => {
    const store = TestBed.inject(UsageStore);
    expect(store.stPeriodStart()).toMatch(/\d/);
    expect(store.rpcPeriodStart()).toMatch(/\d/);
  });

  it('auto-refreshes when the tab opens and every 10 s while open, and stops with its component', () => {
    const open = signal(false);
    @Component({ template: '', changeDetection: ChangeDetectionStrategy.OnPush })
    class Host {
      readonly store = inject(UsageStore);
      constructor() {
        this.store.startAutoRefresh(() => open());
      }
    }
    const store = TestBed.inject(UsageStore);
    const spy = spyOn(store, 'refreshUsage');
    jasmine.clock().install();
    try {
      const fixture = TestBed.createComponent(Host);
      fixture.detectChanges();
      jasmine.clock().tick(10_000);
      expect(spy).not.toHaveBeenCalled();
      open.set(true);
      fixture.detectChanges();
      expect(spy).toHaveBeenCalledTimes(1);
      jasmine.clock().tick(10_000);
      expect(spy).toHaveBeenCalledTimes(2);
      fixture.destroy();
      jasmine.clock().tick(10_000);
      expect(spy).toHaveBeenCalledTimes(2);
    } finally {
      jasmine.clock().uninstall();
    }
  });
});
