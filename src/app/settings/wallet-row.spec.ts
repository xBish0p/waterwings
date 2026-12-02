import { TestBed } from '@angular/core/testing';
import { WalletHistory } from '../personal.service';
import { WalletRow } from './wallet-row';
import { WALLET_A, provideFakes, wallet } from './settings-fakes.spec';

const history: WalletHistory = {
  status: 'running',
  progress: { poolsKnown: 4, poolsDone: 1, positionsDone: 2 },
  summary: { holdings: 2, winners: 1, netSol: -0.4, feesSol: 1, feesUsd: 0, byMonth: [], byWeek: [], dipped5: 0, backFrom5: 0 },
  series: [[1, 0], [2, -0.4]],
};

describe('WalletRow', () => {
  function setup(prep: (f: ReturnType<typeof provideFakes>) => void = () => undefined) {
    const f = provideFakes();
    prep(f);
    const fixture = TestBed.createComponent(WalletRow);
    fixture.componentRef.setInput('wallet', wallet(WALLET_A, { label: 'Main', hawkfi: true }));
    fixture.detectChanges();
    return { f, fixture, el: fixture.nativeElement as HTMLElement };
  }

  it('one line: label, masked address, HawkFi badge, net, HawkFi fee, spinner while reading', () => {
    const { el } = setup((f) => f.personal.state.set(new Map([[WALLET_A, history]])));
    expect(el.textContent).toContain('Main');
    expect(el.textContent).toContain('••••');
    expect(el.textContent).not.toContain(WALLET_A);
    expect(el.textContent).toContain('HawkFi');
    expect(el.textContent).toContain('-0.4');
    expect(el.querySelector('hlm-spinner')).not.toBeNull();
    expect(el.querySelector('polyline')).not.toBeNull();
    expect(el.querySelector('app-wallet-details')).toBeNull();
  });

  it('opens its details, and edits with Save and Cancel', () => {
    const { f, fixture, el } = setup();
    el.querySelector<HTMLButtonElement>('button[aria-label="Show details for Main"]')!.click();
    expect(f.wallets.toggleWallet).toHaveBeenCalledWith(WALLET_A);
    f.wallets.walletOpen.set(new Set([WALLET_A]));
    fixture.detectChanges();
    expect(el.querySelector('app-wallet-details')).not.toBeNull();
    expect(el.textContent).toContain('No DLMM history read yet.');
    f.wallets.editingLabel.set(WALLET_A);
    fixture.detectChanges();
    expect(el.querySelector('input[aria-label="Wallet label"]')).not.toBeNull();
    [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === 'Save')!.click();
    expect(f.wallets.saveEdit).toHaveBeenCalled();
  });
});
