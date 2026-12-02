import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { PositionsTab } from './positions-tab';
import { ShellNav } from '../shell/shell-nav';
import { CardsStore } from '../cards.store';
import { PositionsRefreshService } from '../positions-refresh.service';
import { SettingsService } from '../settings.service';
import { Assessment, TrackedWallet, Verdict } from '../models';

const SOL = 'So11111111111111111111111111111111111111112';
const SETTINGS_KEY = 'lp-close-advisor';
const fakeAssessment = (n: number, verdict: Verdict, usd = 100): Assessment =>
  ({
    holding: {
      wallet: { address: 'FakeWallet', label: 'Main', hawkfi: false },
      poolAddress: 'FakePool' + n, tokenX: 'T' + n, tokenY: 'SOL', tokenXMint: 'FakeMint' + n, tokenYMint: SOL,
      binStep: 100, balancesUsd: usd, unclaimedFeesUsd: 1, totalDepositUsd: usd, pnlUsd: 1, pnlPct: 1, feePerTvl24h: 0,
      positions: ['FakePos' + n], positionsOutOfRange: [], pnlReliable: true,
    },
    risks: [],
    verdict,
    reasons: [],
  }) as unknown as Assessment;

describe('PositionsTab', () => {
  let saved: string | null;
  beforeEach(() => {
    saved = localStorage.getItem(SETTINGS_KEY);
    spyOn(window, 'fetch').and.callFake((async () => new Response('[]', { status: 200 })) as typeof fetch);
  });
  afterEach(() => {
    if (saved === null) localStorage.removeItem(SETTINGS_KEY);
    else localStorage.setItem(SETTINGS_KEY, saved);
  });

  function make(list: Assessment[], wallets: TrackedWallet[]) {
    const refresh = { assessments: signal(list), loading: signal(false), lastRun: signal(new Date()) };
    const nav = { manageWallets: jasmine.createSpy('manageWallets'), openChanges: () => undefined };
    const cards = { setCardsOpen: jasmine.createSpy('setCardsOpen'), toggle: () => undefined };
    TestBed.configureTestingModule({
      providers: [
        { provide: PositionsRefreshService, useValue: refresh },
        { provide: ShellNav, useValue: nav },
        { provide: CardsStore, useValue: cards },
      ],
    });
    TestBed.inject(SettingsService).wallets.set(wallets);
    const f = TestBed.createComponent(PositionsTab);
    f.detectChanges();
    return { f, el: f.nativeElement as HTMLElement, nav, refresh, cards };
  }

  it('lists the cards Close first, filters by verdict, and counts the wallets', async () => {
    const { f, el } = make([fakeAssessment(1, 'Hold', 500), fakeAssessment(2, 'Close'), fakeAssessment(3, 'Watch')], [{ address: 'FakeWallet', label: 'Main', hawkfi: true }]);
    await f.whenStable();
    expect(el.textContent).toContain('1 wallet tracked · 1 HawkFi');
    const pairs = () => [...el.querySelectorAll('app-position-card')].map((c) => c.textContent?.match(/T\d/)?.[0]);
    expect(pairs()).toEqual(['T2', 'T3', 'T1']);
    ([...el.querySelectorAll('button')].find((b) => b.textContent?.trim().startsWith('Watch')) as HTMLButtonElement).click();
    f.detectChanges();
    await f.whenStable();
    expect(pairs()).toEqual(['T3']);
    f.destroy();
  });

  it('asks for a wallet when there is none, and opens Settings with the add form', () => {
    const { f, el, nav } = make([], []);
    expect(el.textContent).toContain('Add a wallet to see its positions here.');
    expect(el.querySelectorAll('app-position-card').length).toBe(0);
    ([...el.querySelectorAll('button')].find((b) => b.textContent?.includes('Add wallets in Settings')) as HTMLButtonElement).click();
    expect(nav.manageWallets).toHaveBeenCalledWith(true);
    f.destroy();
  });

  it('Expand all goes to the cards store (remembered there for new positions)', () => {
    const { f, el, cards } = make([fakeAssessment(1, 'Hold')], [{ address: 'FakeWallet', label: 'Main', hawkfi: false }]);
    ([...el.querySelectorAll('button')].find((b) => b.textContent?.includes('Expand all')) as HTMLButtonElement).click();
    expect(cards.setCardsOpen).toHaveBeenCalledOnceWith(true);
    f.destroy();
  });
});
