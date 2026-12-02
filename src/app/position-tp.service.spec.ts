import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { PositionTpService } from './position-tp.service';
import { SettingsService } from './settings.service';
import { SolanaService } from './solana.service';
import { RerangeService } from './rerange.service';
import { PositionsStore } from './positions.store';
import { PositionsRefreshService } from './positions-refresh.service';
import { PoolCheckService } from './pool-check.service';
import { Assessment, DEFAULT_THRESHOLDS, VolumePace } from './models';
import { TpRow } from './tp-row';
import { holdingId } from './cards';

describe('PositionTpService', () => {
  const SOL = 'So11111111111111111111111111111111111111112';
  const holding = (n: number, yMint = SOL) =>
    ({ wallet: { address: 'FakeWallet', hawkfi: false }, poolAddress: 'FakePool' + n, tokenX: 'T' + n, tokenY: 'SOL', tokenXMint: 'FakeMint' + n, tokenYMint: yMint, binStep: 100, balancesUsd: 100, positions: ['FakePos' + n], positionsOutOfRange: [], pnlReliable: true }) as unknown as Assessment['holding'];

  function make() {
    const positions = { tpByRow: signal(new Map<string, TpRow>()), solUsdNow: signal(0) };
    TestBed.configureTestingModule({
      providers: [
        { provide: SettingsService, useValue: { thresholds: signal(DEFAULT_THRESHOLDS) } },
        { provide: SolanaService, useValue: {} },
        { provide: RerangeService, useValue: {} },
        { provide: PositionsStore, useValue: positions },
        { provide: PositionsRefreshService, useValue: { raw: undefined } },
        { provide: PoolCheckService, useValue: { logShape: () => undefined } },
      ],
    });
    return { tp: TestBed.inject(PositionTpService), positions };
  }

  it('says why there is no TP: no SOL price, a pool not paired with SOL, no candles', async () => {
    const { tp, positions } = make();
    spyOn(tp.solPrice, 'get').and.resolveTo(0);
    await tp.update([holding(1)], new Map(), new Map());
    expect(positions.tpByRow().get(holdingId(holding(1)))?.note).toBe('No SOL price, so no TP.');
    (tp.solPrice.get as jasmine.Spy).and.resolveTo(150);
    await tp.update([holding(1, 'FakeUsdcMint'), holding(2)], new Map(), new Map());
    expect(positions.solUsdNow()).toBe(150);
    expect(positions.tpByRow().get(holdingId(holding(1, 'FakeUsdcMint')))?.note).toBe('TP needs a TOKEN-SOL pool.');
    expect(positions.tpByRow().get(holdingId(holding(2)))?.note).toBe('No candle data, so no TP.');
  });

  it('keeps the last good TP (marked old) when the candles did not arrive this time', async () => {
    const { tp, positions } = make();
    spyOn(tp.solPrice, 'get').and.resolveTo(150);
    const id = holdingId(holding(1));
    positions.tpByRow.set(new Map([[id, { tp: { tpPct: 2 }, solUsd: 150 } as unknown as TpRow]]));
    await tp.update([holding(1)], new Map<string, VolumePace | undefined>(), new Map());
    const row = positions.tpByRow().get(id)!;
    expect(row.stale).toBeTrue();
    expect(row.note).toContain('showing the last good figures');
  });
});
