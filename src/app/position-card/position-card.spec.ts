import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { PositionCard } from './position-card';
import { CardHost } from './card-host';
import { PositionsStore } from '../positions.store';
import { Assessment } from '../models';

const SOL = 'So11111111111111111111111111111111111111112';
const assessment = (n: number, pnlPct: number): Assessment =>
  ({
    holding: {
      wallet: { address: 'W', label: 'Main', hawkfi: false },
      poolAddress: 'POOL' + n, tokenX: 'T' + n, tokenY: 'SOL', tokenXMint: 'M' + n, tokenYMint: SOL,
      binStep: 100, balancesUsd: 100, unclaimedFeesUsd: 1, totalDepositUsd: 100, pnlUsd: pnlPct, pnlPct, feePerTvl24h: 0,
      positions: ['P' + n], positionsOutOfRange: [], pnlReliable: true,
    },
    risks: [],
    verdict: 'Hold',
    reasons: [],
  }) as unknown as Assessment;

const host: CardHost = {
  alarmFor: () => undefined,
  acknowledge: () => undefined,
  snoozeAlarm: () => undefined,
  toggle: () => undefined,
  toggleWaiting: () => undefined,
  walletText: () => '••••',
  cardAlertFor: () => undefined,
  alertLabel: () => '',
  alertTone: () => 'watch',
  heldSmart: signal(new Map()),
};

describe('PositionCard', () => {
  beforeEach(() => {
    spyOn(window, 'fetch').and.callFake((async () => new Response('[]', { status: 200 })) as typeof fetch);
    TestBed.configureTestingModule({ providers: [{ provide: CardHost, useValue: host }] });
  });

  it('shows its PnL, and works it out again only when something it reads changes', async () => {
    const store = TestBed.inject(PositionsStore);
    store.solUsdNow.set(200);
    let runs = 0;
    const orig = store.cardPnl.bind(store);
    store.cardPnl = (a) => (runs++, orig(a));
    const fixture = TestBed.createComponent(PositionCard);
    fixture.componentRef.setInput('assessment', assessment(1, -3.8));
    fixture.detectChanges();
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('-3.8%');
    const first = runs;
    // Another card's live call: not this card's business.
    store.liveByRow.set(new Map([['W:POOL2', { level: 'Watch', reason: 'x', at: Date.now() } as never]]));
    fixture.detectChanges();
    await fixture.whenStable();
    expect(runs).toBe(first);
    // Its own position changed: worked out again.
    fixture.componentRef.setInput('assessment', assessment(1, 2.5));
    fixture.detectChanges();
    await fixture.whenStable();
    expect(runs).toBe(first + 1);
    expect(fixture.nativeElement.textContent).toContain('+2.5%');
    fixture.destroy();
  });
});
