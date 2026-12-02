import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { CardsStore } from './cards.store';
import { PositionsStore } from './positions.store';
import { PositionsRefreshService } from './positions-refresh.service';
import { UiPrefsStore } from './ui-prefs.store';
import { AlertsStore } from './alerts.store';
import { Assessment } from './models';
import { holdingId } from './cards';

const fake = (n: number) => ({ holding: { wallet: { address: 'FakeWallet', label: 'W' }, poolAddress: 'FakePool' + n }, verdict: 'Hold' }) as unknown as Assessment;

describe('CardsStore', () => {
  function make(defaultOpen: boolean) {
    const assessments = signal<Assessment[]>([fake(1), fake(2)]);
    const expanded = signal<Set<string>>(new Set());
    const ui = { cardsOpenDefault: signal(defaultOpen), setCardsOpenDefault: jasmine.createSpy('setCardsOpenDefault'), setTab: jasmine.createSpy('setTab') };
    const alerts = { acknowledge: jasmine.createSpy('acknowledge') };
    TestBed.configureTestingModule({
      providers: [
        { provide: PositionsStore, useValue: { expanded } },
        { provide: PositionsRefreshService, useValue: { assessments } },
        { provide: UiPrefsStore, useValue: ui },
        { provide: AlertsStore, useValue: alerts },
      ],
    });
    return { store: TestBed.inject(CardsStore), assessments, expanded, ui, alerts };
  }
  const id = (n: number) => holdingId(fake(n).holding);

  it('Expand all opens every card and is remembered; Collapse all closes them', () => {
    const { store, expanded, ui } = make(false);
    store.setCardsOpen(true);
    expect([...expanded()]).toEqual([id(1), id(2)]);
    expect(ui.setCardsOpenDefault).toHaveBeenCalledWith(true);
    store.setCardsOpen(false);
    expect(expanded().size).toBe(0);
    expect(ui.setCardsOpenDefault).toHaveBeenCalledWith(false);
  });

  it('opens new positions only when the default is open, and never re-opens one closed by hand', () => {
    const { store, assessments, expanded } = make(true);
    store.openNewCards();
    expect(expanded().size).toBe(2);
    store.toggle(id(1));
    expect(expanded().has(id(1))).toBeFalse();
    assessments.set([fake(1), fake(2), fake(3)]);
    store.openNewCards();
    expect([...expanded()].sort()).toEqual([id(2), id(3)].sort());
  });

  it('leaves new positions closed when the default is closed', () => {
    const { store, expanded } = make(false);
    store.openNewCards();
    expect(expanded().size).toBe(0);
  });

  it('a toggle acknowledges the card’s alarm; bringing a card up opens it on the Positions tab', () => {
    const { store, expanded, ui, alerts } = make(false);
    store.toggle(id(1));
    expect(alerts.acknowledge).toHaveBeenCalledWith(id(1));
    expect(expanded().has(id(1))).toBeTrue();
    store.openCard(id(2));
    expect(ui.setTab).toHaveBeenCalledWith('positions');
    expect(expanded().has(id(2))).toBeTrue();
    expect(alerts.acknowledge).toHaveBeenCalledWith(id(2));
  });
});
