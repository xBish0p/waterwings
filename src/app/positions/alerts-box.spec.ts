import { TestBed } from '@angular/core/testing';
import { AlertsBox } from './alerts-box';
import { AlertsStore } from '../alerts.store';
import { AlertRow } from '../alerts';

const row = (id: number, o: Partial<AlertRow> = {}): AlertRow => ({
  id, key: 'FakeWallet:FakePool' + id, t: Date.now() - 60_000, kind: 'watch', latestKind: 'watch', title: 'T' + id + '-SOL', body: 'Volume fading', count: 1, earlier: [], ...o,
});

describe('AlertsBox', () => {
  beforeEach(() => spyOn(window, 'fetch').and.callFake((async () => new Response('[]', { status: 200 })) as typeof fetch));

  function make(rows: AlertRow[]) {
    const store = TestBed.inject(AlertsStore);
    store.alerts.set(rows);
    const f = TestBed.createComponent(AlertsBox);
    f.detectChanges();
    return { f, el: f.nativeElement as HTMLElement, store };
  }

  it('shows nothing without alerts', () => {
    const { f, el } = make([]);
    expect(el.querySelector('section[aria-label=Alerts]')).toBeNull();
    f.destroy();
  });

  it('lists the alerts with a count, opens earlier repeats, and clears them', () => {
    const earlier = { t: Date.now() - 120_000, kind: 'watch' as const, title: 'T1-SOL', body: 'first' };
    const { f, el, store } = make([row(1, { count: 2, earlier: [earlier] }), row(2, { kind: 'close', latestKind: 'close' })]);
    expect(el.querySelector('section[aria-label=Alerts] h2')?.textContent).toContain('Alerts · 2');
    expect(el.textContent).toContain('Close');
    const badge = [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === '×2') as HTMLButtonElement;
    badge.click();
    f.detectChanges();
    expect(el.textContent).toContain('first');
    ([...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Clear all') as HTMLButtonElement).click();
    f.detectChanges();
    expect(store.alerts().length).toBe(0);
    expect(el.querySelector('section[aria-label=Alerts]')).toBeNull();
    f.destroy();
  });

  it('folds the list', () => {
    const { f, el } = make([row(1)]);
    (el.querySelector('button[aria-expanded]') as HTMLButtonElement).click();
    f.detectChanges();
    expect(el.querySelector('ul')).toBeNull();
    f.destroy();
  });
});
