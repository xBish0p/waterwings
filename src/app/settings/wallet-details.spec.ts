import { TestBed } from '@angular/core/testing';
import { WalletHistory } from '../personal.service';
import { WalletDetails } from './wallet-details';
import { WALLET_A, provideFakes, wallet } from './settings-fakes.spec';

const history: WalletHistory = {
  status: 'done',
  progress: { poolsKnown: 4, poolsDone: 2, positionsDone: 5 },
  summary: { holdings: 3, winners: 2, netSol: 1.5, feesSol: 0.8, feesUsd: 0, byMonth: [{ period: '2026-11', feesSol: 0.8, netSol: 1.5, holdings: 3 }], byWeek: [], dipped5: 0, backFrom5: 0 },
  series: [],
  damm: { positions: 2, flagged: 0, flaggedNetSol: 0, flaggedRows: [], revalued: [], feesSol: 0.2, feesUsd: 0, netSol: 0.1, byMonth: [] },
};

describe('WalletDetails', () => {
  function setup(prep: (f: ReturnType<typeof provideFakes>) => void = () => undefined) {
    const f = provideFakes();
    prep(f);
    const fixture = TestBed.createComponent(WalletDetails);
    fixture.componentRef.setInput('wallet', wallet(WALLET_A, { hawkfi: true }));
    fixture.componentRef.setInput('history', history);
    fixture.componentRef.setInput('hawkfiFee', 0.1);
    fixture.detectChanges();
    return { f, fixture, el: fixture.nativeElement as HTMLElement };
  }

  it('shows the result, the HawkFi fee, DAMM v2 totals and how far the history is read', () => {
    const { el } = setup();
    expect(el.textContent).toContain('3 closed holdings · 2 winners · 1 losers');
    expect(el.textContent).toContain('−0.10 SOL');
    expect(el.textContent).toContain('+1.40 SOL');
    expect(el.textContent).toContain('DAMM v2');
    expect(el.textContent).toContain('= +1.60 SOL');
    expect(el.textContent).toContain('50% caught up: 2 of 4 pools');
    expect(el.textContent).toContain('2026-11');
  });

  it('asks before removing', () => {
    const { f, fixture, el } = setup();
    [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === 'Remove')!.click();
    expect(f.wallets.askRemove).toHaveBeenCalledWith(WALLET_A);
    f.wallets.confirmRemove.set(WALLET_A);
    fixture.detectChanges();
    [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === 'Yes')!.click();
    expect(f.wallets.doRemove).toHaveBeenCalledWith(WALLET_A);
  });
});
