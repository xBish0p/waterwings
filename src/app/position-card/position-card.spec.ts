import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { PositionCard } from './position-card';
import { CardHost } from './card-host';
import { PositionsStore } from '../positions.store';
import { AlertsStore } from '../alerts.store';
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
  toggle: () => undefined,
  toggleWaiting: () => undefined,
  walletText: () => '••••',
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

  it('takes its Close alarm from the alerts store: Acknowledge and Snooze act on it there', async () => {
    const alerts = TestBed.inject(AlertsStore);
    const fixture = TestBed.createComponent(PositionCard);
    fixture.componentRef.setInput('assessment', assessment(1, -3.8));
    fixture.detectChanges();
    await fixture.whenStable();
    const buttons = () => [...(fixture.nativeElement as HTMLElement).querySelectorAll('button')].map((b) => b.textContent?.trim());
    expect(buttons()).not.toContain('Acknowledge');
    alerts.closeAlarms.set(new Map([['W:POOL1', { rowId: 'W:POOL1', pair: 'T1-SOL', reason: 'r', t: Date.now(), plays: 0 }]]));
    fixture.detectChanges();
    await fixture.whenStable();
    expect(buttons()).toContain('Acknowledge');
    const ack = [...(fixture.nativeElement as HTMLElement).querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Acknowledge')!;
    ack.click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(alerts.closeAlarms().size).toBe(0);
    expect(buttons()).not.toContain('Acknowledge');
    fixture.destroy();
  });

  it("shows its latest alert from the alerts store, with the store's label", async () => {
    const alerts = TestBed.inject(AlertsStore);
    const store = TestBed.inject(PositionsStore);
    store.clock.set(Date.now());
    // The Signals part (where the alert shows) is in the opened card.
    store.expanded.set(new Set(['W:POOL1']));
    alerts.pushAlert('W:POOL1', Date.now(), 'returning', 'Volume back: T1-SOL', 'Volume is back above the last hour.');
    const fixture = TestBed.createComponent(PositionCard);
    fixture.componentRef.setInput('assessment', assessment(1, 1));
    fixture.detectChanges();
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('Opportunity');
    fixture.destroy();
  });
});
