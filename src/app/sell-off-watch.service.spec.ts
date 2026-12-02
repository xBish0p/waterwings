import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { SellOffWatch } from './sell-off-watch.service';
import { HoldersService } from './holders.service';
import { PositionsRefreshService } from './positions-refresh.service';
import { AlertsStore } from './alerts.store';
import { holdingId } from './cards';

describe('SellOffWatch', () => {
  const SOL = 'So11111111111111111111111111111111111111112';
  const holding = { wallet: { address: 'FakeWallet', label: 'W', hawkfi: false }, poolAddress: 'FakePool', tokenX: 'ABC', tokenY: 'SOL', tokenXMint: 'FakeMint', tokenYMint: SOL };
  const a = { holding, verdict: 'Hold' };

  function make(level: string) {
    const exits = [{ kind: 'cluster', level, text: 'A cluster sold 30% of its bag' }];
    const holders = { tick: jasmine.createSpy('tick').and.resolveTo(['FakeMint']), exits: jasmine.createSpy('exits').and.returnValue(exits) };
    const refresh = { raw: { holdings: [holding], risks: new Map([['FakeMint', { tokenCreatedAt: 123 }]]) }, assessments: signal([a]), stEvent: jasmine.createSpy('stEvent'), reassess: jasmine.createSpy('reassess'), whenDue: () => true };
    const alerts = { notify: jasmine.createSpy('notify') };
    TestBed.configureTestingModule({
      providers: [
        { provide: HoldersService, useValue: holders },
        { provide: PositionsRefreshService, useValue: refresh },
        { provide: AlertsStore, useValue: alerts },
      ],
    });
    return { watch: TestBed.inject(SellOffWatch), holders, refresh, alerts };
  }

  it('a group selling: one Close alert per level change, a Solana Tracker refresh and a re-assess', async () => {
    const { watch, holders, refresh, alerts } = make('close');
    const v = watch.exitVersion();
    await watch.tick();
    expect(holders.tick).toHaveBeenCalledWith(new Map([['FakeMint', 123]]));
    expect(watch.exitVersion()).toBe(v + 1);
    expect(alerts.notify).toHaveBeenCalledOnceWith(`${holdingId(holding)}|cluster`, 'close', jasmine.stringContaining('selling: ABC-SOL'), 'A cluster sold 30% of its bag', 'sell-off');
    expect(refresh.stEvent).toHaveBeenCalledTimes(1);
    expect(refresh.reassess).toHaveBeenCalledTimes(1);
    // The same level again: no second alert.
    await watch.tick();
    expect(alerts.notify).toHaveBeenCalledTimes(1);
  });

  it('nothing polled: no alert, no re-assess', async () => {
    const { watch, holders, refresh, alerts } = make('close');
    holders.tick.and.resolveTo([]);
    await watch.tick();
    expect(alerts.notify).not.toHaveBeenCalled();
    expect(refresh.reassess).not.toHaveBeenCalled();
  });

  it('lists only the groups selling, adding or out', () => {
    const { watch, holders } = make('close');
    holders.exits.and.returnValue([{ kind: 'cluster', level: 'close' }, { kind: 'dev', level: 'quiet' }, { kind: 'snipers', level: 'out' }]);
    expect(watch.exitsOf('FakeMint').map((x) => x.kind)).toEqual(['cluster', 'snipers']);
  });
});
