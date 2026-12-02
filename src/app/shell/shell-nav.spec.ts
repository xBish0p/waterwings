import { TestBed } from '@angular/core/testing';
import { ShellNav } from './shell-nav';
import { UiPrefsStore } from '../ui-prefs.store';
import { WalletsStore } from '../wallets.store';

describe('ShellNav', () => {
  function make() {
    const ui = { setTab: jasmine.createSpy('setTab') };
    const wallets = { openAdd: jasmine.createSpy('openAdd') };
    TestBed.configureTestingModule({ providers: [{ provide: UiPrefsStore, useValue: ui }, { provide: WalletsStore, useValue: wallets }] });
    return { nav: TestBed.inject(ShellNav), ui, wallets };
  }

  it('opens Settings for the changes waiting', () => {
    const { nav, ui, wallets } = make();
    nav.openChanges();
    expect(ui.setTab).toHaveBeenCalledWith('settings');
    expect(wallets.openAdd).not.toHaveBeenCalled();
  });

  it('opens Settings at the wallets, with the add form only when asked', () => {
    const { nav, ui, wallets } = make();
    nav.manageWallets();
    expect(ui.setTab).toHaveBeenCalledWith('settings');
    expect(wallets.openAdd).not.toHaveBeenCalled();
    nav.manageWallets(true);
    expect(wallets.openAdd).toHaveBeenCalledTimes(1);
  });
});
