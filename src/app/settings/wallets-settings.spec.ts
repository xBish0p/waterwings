import { TestBed } from '@angular/core/testing';
import { WalletHistory } from '../personal.service';
import { WalletsSettings } from './wallets-settings';
import { WALLET_A, WALLET_B, headings, provideFakes, wallet } from './settings-fakes.spec';

const history: WalletHistory = {
  status: 'done',
  progress: { poolsKnown: 4, poolsDone: 2, positionsDone: 5 },
  summary: { holdings: 3, winners: 2, netSol: 1.5, feesSol: 0.8, feesUsd: 120, byMonth: [{ period: '2026-11', feesSol: 0.8, netSol: 1.5, holdings: 3 }], byWeek: [], dipped5: 0, backFrom5: 0 },
  series: [[1, 0], [2, 1.5]],
};

describe('WalletsSettings', () => {
  async function setup(prep: (f: ReturnType<typeof provideFakes>) => void = () => undefined) {
    const f = provideFakes();
    prep(f);
    const fixture = TestBed.createComponent(WalletsSettings);
    fixture.detectChanges();
    await fixture.whenStable();
    return { f, fixture, el: fixture.nativeElement as HTMLElement };
  }

  it('with no wallets: the add form, and "No wallets yet."', async () => {
    const { f, fixture, el } = await setup((f) => f.wallets.addOpen.set(true));
    expect(headings(el)).toEqual(['Wallets']);
    expect(el.querySelector('#paste')).not.toBeNull();
    expect(el.textContent).toContain('No wallets yet.');
    const add = [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === 'Add wallets')!;
    expect(add.disabled).toBeTrue();
    f.wallets.pasteText = WALLET_A;
    fixture.componentRef.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    expect(add.disabled).toBeFalse();
    add.click();
    expect(f.wallets.addPasted).toHaveBeenCalled();
  });

  it('lists wallets masked, with their figures, and the stop table once there is history', async () => {
    const { el } = await setup((f) => {
      f.settings.wallets.set([wallet(WALLET_A, { label: 'Main' }), wallet(WALLET_B, { hawkfi: true })]);
      f.personal.state.set(new Map([[WALLET_A, history]]));
      f.personal.all.set({ holdings: [{ pool: 'p', pair: 'A-SOL', open: 1, close: 2, positions: 1, capitalSol: 1, netSol: -0.1, netPct: -10, path: [[2, -10]] }], poolCreated: new Map() });
    });
    const rows = el.querySelectorAll('li[app-wallet-row]');
    expect(rows.length).toBe(2);
    expect(rows[0].textContent).toContain('Main');
    expect(rows[0].textContent).toContain('+1.5');
    expect(rows[1].textContent).toContain('HawkFi');
    expect(el.textContent).not.toContain(WALLET_A);
    expect(el.textContent).toContain('Expand all');
    expect(headings(el)).toEqual(['Wallets', 'Your stop, tested on your history']);
  });

  it('Undo puts the wallet back and refreshes the positions', async () => {
    const { f, el } = await setup((f) => f.wallets.undo.set({ wallet: wallet(WALLET_A, { label: 'Main' }), index: 0 }));
    expect(el.textContent).toContain('Removed Main.');
    [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === 'Undo')!.click();
    expect(f.wallets.undoRemove).toHaveBeenCalled();
    expect(f.refresh.analyze).toHaveBeenCalled();
  });
});
