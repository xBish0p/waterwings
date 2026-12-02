import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { WalletErrors } from './wallet-errors';
import { WalletsStore } from '../wallets.store';
import { UiPrefsStore } from '../ui-prefs.store';

describe('WalletErrors', () => {
  it('names each wallet that failed by its label, or its masked address', () => {
    const walletErrors = signal([
      { wallet: { address: 'FakeWalletA', label: 'Main' }, message: 'Meteora not answering' },
      { wallet: { address: 'FakeWalletB', label: '' }, message: 'timed out' },
    ]);
    TestBed.configureTestingModule({
      providers: [
        { provide: WalletsStore, useValue: { walletErrors } },
        { provide: UiPrefsStore, useValue: { walletText: () => '••••' } },
      ],
    });
    const f = TestBed.createComponent(WalletErrors);
    f.detectChanges();
    const lines = [...(f.nativeElement as HTMLElement).querySelectorAll('p')].map((p) => p.textContent);
    expect(lines).toEqual(['Main: Meteora not answering', '••••: timed out']);
    f.destroy();
  });
});
