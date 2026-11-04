import { TestBed } from '@angular/core/testing';
import { PositionsStore, sameDeposit } from './positions.store';
import { PersonalService } from './personal.service';
import { Assessment } from './models';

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
