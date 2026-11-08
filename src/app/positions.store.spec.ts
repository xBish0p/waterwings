import { TestBed } from '@angular/core/testing';
import { PositionsStore, sameDeposit } from './positions.store';
import { PersonalService, closedComplete } from './personal.service';
import { Assessment } from './models';
import { SettingsService } from './settings.service';

const SOL = 'So11111111111111111111111111111111111111112';
const hawkfi = (balancesUsd: number, totalDepositUsd: number): Assessment =>
  ({
    holding: {
      wallet: { address: 'W', label: 'HawkFi', hawkfi: true },
      poolAddress: 'P', tokenX: 'AMD', tokenY: 'SOL', tokenXMint: 'M', tokenYMint: SOL,
      binStep: 100, balancesUsd, unclaimedFeesUsd: 0, totalDepositUsd, pnlUsd: 0, pnlPct: 0, feePerTvl24h: 0,
      positions: ['POS'], positionsOutOfRange: [], pnlReliable: false,
    },
    risks: [],
    verdict: 'Hold',
    reasons: [],
  }) as unknown as Assessment;

describe('PositionsStore HawkFi PnL', () => {
  beforeEach(() => spyOn(window, 'fetch').and.callFake((async () => new Response('[]', { status: 200 })) as typeof fetch));

  it('waits instead of counting money added to the position as profit (AMD +65% at +10%)', () => {
    const store = TestBed.inject(PositionsStore);
    const personal = TestBed.inject(PersonalService);
    store.solUsdNow.set(100);
    // Run read when 1 SOL was in ($100 deposited); the position is worth $110: +10%.
    personal.runs.set(new Map([['POS', { freshSol: 1, leftSol: 0, leftTokens: 0, claimsSol: 0, tokenPriceSol: 0, positions: 1, at: Date.now(), open: 'POS', depositUsd: 100 }]]));
    expect(store.heldPct(hawkfi(110, 100))).toBeCloseTo(10, 5);
    // 0.5 SOL added: Meteora's value and deposit total have it, the run doesn't yet.
    expect(store.heldPct(hawkfi(160, 150))).toBeUndefined();
    // Re-read with the add: +6.7% on 1.5 SOL.
    personal.runs.set(new Map([['POS', { freshSol: 1.5, leftSol: 0, leftTokens: 0, claimsSol: 0, tokenPriceSol: 0, positions: 1, at: Date.now(), open: 'POS', depositUsd: 150 }]]));
    expect(store.heldPct(hawkfi(160, 150))).toBeCloseTo(6.67, 1);
  });

  it('deposit totals agree within a cent or half a percent', () => {
    expect(sameDeposit(100, 100.4)).toBeTrue();
    expect(sameDeposit(100, 101)).toBeFalse();
    expect(sameDeposit(0, 0.005)).toBeTrue();
  });
});

describe('closedComplete', () => {
  it('a closed position counts as read only once its closing remove is in', () => {
    const add = { type: 'add', t: 1_000_000, x: 0, y: 1, xUsd: 0 };
    const remove = { type: 'remove', t: 2_000_000, x: 0, y: 1, xUsd: 0 };
    // Read before it closed: the add only (Diamond's −42%).
    expect(closedComplete([add], 2000)).toBeFalse();
    expect(closedComplete([add, remove], 2000)).toBeTrue();
    // A remove long before the close (a re-range) isn't the closing one.
    expect(closedComplete([add, { ...remove, t: 1_500_000 }], 2000)).toBeFalse();
  });
});

describe('time stop chip', () => {
  beforeEach(() => spyOn(window, 'fetch').and.callFake((async () => new Response('[]', { status: 200 })) as typeof fetch));

  it('names your setting in minutes, not how long the position has been open (PIRATE: "Time stop 2h" at 1h 31m with a 30m stop)', () => {
    const store = TestBed.inject(PositionsStore);
    const settings = TestBed.inject(SettingsService);
    settings.thresholds.update((t) => ({ ...t, personalStopMin: 30 }));
    store.clock.set(Date.now());
    const a = {
      holding: { wallet: { address: 'W', label: 'Main', hawkfi: false }, poolAddress: 'P', tokenX: 'PIRATE', tokenY: 'SOL', tokenXMint: 'M', tokenYMint: SOL, binStep: 100, balancesUsd: 74, unclaimedFeesUsd: 0, totalDepositUsd: 90, pnlUsd: -16.5, pnlPct: -18.3, feePerTvl24h: 0, positions: ['POS'], positionsOutOfRange: [], pnlReliable: true, openedAt: Date.now() - 91 * 60_000 },
      risks: [],
      verdict: 'Watch',
      reasons: [],
    } as unknown as Assessment;
    const chip = store.flagChips(a).find((c) => c.text.startsWith('Time stop'));
    expect(chip?.text).toBe('Time stop 30m');
    settings.thresholds.update((t) => ({ ...t, personalStopMin: 120 }));
    expect(store.flagChips(a).some((c) => c.text.startsWith('Time stop'))).toBeFalse();
  });
});
