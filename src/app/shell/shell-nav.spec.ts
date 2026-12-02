import { TestBed } from '@angular/core/testing';
import { ShellNav } from './shell-nav';
import { UiPrefsStore } from '../ui-prefs.store';
import { WalletsStore } from '../wallets.store';
import { ChecksFeedStore } from '../checks-feed.store';

describe('ShellNav', () => {
  function make() {
    const ui = { setTab: jasmine.createSpy('setTab') };
    const wallets = { openAdd: jasmine.createSpy('openAdd') };
    const feed = { refreshReplays: jasmine.createSpy('refreshReplays').and.resolveTo() };
    TestBed.configureTestingModule({ providers: [{ provide: UiPrefsStore, useValue: ui }, { provide: WalletsStore, useValue: wallets }, { provide: ChecksFeedStore, useValue: feed }] });
    return { nav: TestBed.inject(ShellNav), ui, wallets, feed };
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

  it('switches tabs; opening Track record re-scores past checks at once', () => {
    const { nav, ui, feed } = make();
    nav.setTab('check');
    expect(ui.setTab).toHaveBeenCalledWith('check');
    expect(feed.refreshReplays).not.toHaveBeenCalled();
    nav.setTab('record');
    expect(ui.setTab).toHaveBeenCalledWith('record');
    expect(feed.refreshReplays).toHaveBeenCalledOnceWith(true);
  });
});
