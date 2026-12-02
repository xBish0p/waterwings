import { TestBed } from '@angular/core/testing';
import { WatchedWallets } from './watched-wallets';
import { WALLET_A, headings, provideFakes } from './settings-fakes.spec';

describe('WatchedWallets', () => {
  it('explains itself when empty, opens the add form, and lists watched wallets by name, masked', () => {
    const f = provideFakes();
    const fixture = TestBed.createComponent(WatchedWallets);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(headings(el)).toEqual(['Watched wallets']);
    expect(el.textContent).toContain('KOLs or market makers you follow');
    el.querySelector<HTMLButtonElement>('button[aria-label="Add a watched wallet"]')!.click();
    expect(f.wallets.watchAddOpen()).toBeTrue();
    fixture.detectChanges();
    expect(el.querySelector('#watch-addr')).not.toBeNull();
    f.wallets.watchAddOpen.set(false);
    f.settings.watched.set([{ address: WALLET_A, name: 'Some KOL' }]);
    fixture.detectChanges();
    expect(el.textContent).toContain('Some KOL');
    expect(el.textContent).not.toContain(WALLET_A);
    el.querySelector<HTMLButtonElement>('button[aria-label="Stop watching Some KOL"]')!.click();
    expect(f.wallets.removeWatched).toHaveBeenCalledWith(WALLET_A);
  });
});
