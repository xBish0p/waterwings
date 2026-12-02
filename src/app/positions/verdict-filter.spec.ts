import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { VerdictFilter } from './verdict-filter';
import { PositionsStore } from '../positions.store';
import { PositionsRefreshService } from '../positions-refresh.service';
import { Assessment, Verdict } from '../models';
import { holdingId } from '../cards';
import { CardsStore } from '../cards.store';

const fakeAssessment = (n: number, verdict: Verdict, usd = 100): Assessment =>
  ({ holding: { wallet: { address: 'FakeWallet', label: 'Main', hawkfi: false }, poolAddress: 'FakePool' + n, balancesUsd: usd }, risks: [], verdict, reasons: [] }) as unknown as Assessment;

describe('VerdictFilter', () => {
  function make(open: string[]) {
    const list = [fakeAssessment(1, 'Close', 120), fakeAssessment(2, 'Hold', 80), fakeAssessment(3, 'Hold', 50)];
    const cards = { setCardsOpen: jasmine.createSpy('setCardsOpen') };
    TestBed.configureTestingModule({
      providers: [
        { provide: PositionsStore, useValue: { expanded: signal(new Set(open)) } },
        { provide: PositionsRefreshService, useValue: { assessments: signal(list) } },
        { provide: CardsStore, useValue: cards },
      ],
    });
    const f = TestBed.createComponent(VerdictFilter);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    const button = (t: string) => [...el.querySelectorAll('button')].find((b) => b.textContent?.trim().startsWith(t)) as HTMLButtonElement;
    return { f, el, list, button, cards };
  }

  it('counts each verdict and totals the open positions', () => {
    const { f, el, button } = make([]);
    expect(button('All').textContent).toContain('3');
    expect(button('Close').textContent).toContain('1');
    expect(button('Watch').textContent).toContain('0');
    expect(button('Hold').textContent).toContain('2');
    expect(el.textContent).toContain('in open positions');
    expect(button('All').getAttribute('aria-pressed')).toBe('true');
    f.destroy();
  });

  it('sets the filter, and offers Collapse all once every card is open', () => {
    const { f, button, list } = make([]);
    button('Hold').click();
    f.detectChanges();
    expect(f.componentInstance.filter()).toBe('Hold');
    expect(button('Hold').getAttribute('aria-pressed')).toBe('true');
    expect(button('Expand all')).toBeTruthy();
    f.destroy();
    TestBed.resetTestingModule();
    const again = make(list.map((a) => holdingId(a.holding)));
    again.button('Collapse all').click();
    expect(again.cards.setCardsOpen).toHaveBeenCalledOnceWith(false);
    again.f.destroy();
  });
});
