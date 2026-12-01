import { TestBed } from '@angular/core/testing';
import { WalletsStore } from './wallets.store';
import { SettingsService } from './settings.service';
import { PersonalService } from './personal.service';
import { JournalService } from './journal.service';
import { TrackedWallet } from './models';

// Made-up, address-shaped strings (base58 alphabet), never real addresses.
const A = 'FakeWa11etA111111111111111111111111111111111';
const B = 'FakeWa11etB111111111111111111111111111111111';
const OWNER = 'FakeOwner1111111111111111111111111111111111';

describe('WalletsStore', () => {
  let store: WalletsStore;
  let settings: SettingsService;

  beforeEach(() => {
    spyOn(window, 'fetch').and.callFake((async () => new Response('[]', { status: 200 })) as typeof fetch);
    localStorage.removeItem('lp-close-advisor-wallets-open');
    store = TestBed.inject(WalletsStore);
    settings = TestBed.inject(SettingsService);
    settings.wallets.set([]);
    settings.watched.set([]);
    spyOn(TestBed.inject(PersonalService), 'backfill').and.resolveTo();
  });

  // Leave no made-up wallets behind: PersonalService reads them on a delayed load and would fetch
  // during a later spec.
  afterEach(() => {
    settings.wallets.set([]);
    settings.watched.set([]);
  });

  const wallet = (address: string, label = ''): TrackedWallet => ({ address, label, hawkfi: false });

  it('add form: open while there are no wallets, adds pasted addresses and reports what it skipped', () => {
    expect(store.addOpen()).toBeTrue();
    store.pasteText = `${A}\nnot-an-address`;
    store.pasteLabel = '  Main  ';
    store.pasteLearn = false;
    store.addPasted();
    expect(settings.wallets().map((w) => [w.address, w.label])).toEqual([[A, 'Main']]);
    expect(store.pasteMessage()).toContain('Added 1 wallet.');
    expect(store.pasteMessage()).toContain("Skipped 1 entry that isn't a Solana address");
    expect(store.pasteText).toBe('');
    expect(store.addOpen()).toBeFalse();
    store.openAdd();
    expect(store.addOpen()).toBeTrue();
    expect(store.pasteMessage()).toBe('');
    store.closeAdd();
    expect(store.addOpen()).toBeFalse();
  });

  it('adding a wallet already in the list keeps the form and the text', () => {
    settings.wallets.set([wallet(A)]);
    store.openAdd();
    store.pasteText = A;
    store.addPasted();
    expect(store.pasteMessage()).toBe('Added 0 wallets. 1 already in the list.');
    expect(store.pasteText).toBe(A);
    expect(store.addOpen()).toBeTrue();
  });

  it('wallet rows: toggle one, expand / collapse all, and remembers Expand all', () => {
    settings.wallets.set([wallet(A), wallet(B)]);
    store.toggleWallet(A);
    expect(store.walletOpen().has(A)).toBeTrue();
    expect(store.allWalletsOpen()).toBeFalse();
    store.setWalletsOpen(true);
    expect(store.allWalletsOpen()).toBeTrue();
    expect(localStorage.getItem('lp-close-advisor-wallets-open')).toBe('1');
    store.toggleWallet(A);
    expect(store.walletOpen().has(A)).toBeFalse();
    store.setWalletsOpen(false);
    expect(store.walletOpen().size).toBe(0);
    expect(localStorage.getItem('lp-close-advisor-wallets-open')).toBe('0');
  });

  it('removal: asks first, removes, and Undo puts the wallet back in its place', () => {
    jasmine.clock().install();
    try {
      settings.wallets.set([wallet(A), wallet(B)]);
      store.askRemove(A);
      expect(store.confirmRemove()).toBe(A);
      jasmine.clock().tick(5001);
      expect(store.confirmRemove()).toBeNull();
      store.askRemove(A);
      store.doRemove(A);
      expect(store.confirmRemove()).toBeNull();
      expect(settings.wallets().map((w) => w.address)).toEqual([B]);
      expect(store.undo()?.index).toBe(0);
      expect(store.undoRemove()).toBeTrue();
      expect(settings.wallets().map((w) => w.address)).toEqual([A, B]);
      expect(store.undoRemove()).toBeFalse();
      store.doRemove(B);
      jasmine.clock().tick(10_001);
      expect(store.undo()).toBeNull();
    } finally {
      jasmine.clock().uninstall();
    }
  });

  it('inline edit: Save keeps the trimmed label, Cancel drops the draft', () => {
    settings.wallets.set([wallet(A, 'Old')]);
    const personal = TestBed.inject(PersonalService);
    spyOn(personal, 'enabled').and.returnValue(true);
    spyOn(personal, 'setEnabled');
    store.askRemove(A);
    store.startLabel(settings.wallets()[0]);
    expect(store.editingLabel()).toBe(A);
    expect(store.confirmRemove()).toBeNull();
    expect(store.draftLabel()).toBe('Old');
    store.draftLabel.set('  New ');
    store.saveEdit(settings.wallets()[0]);
    expect(settings.wallets()[0].label).toBe('New');
    expect(store.editingLabel()).toBeNull();
    expect(personal.setEnabled).not.toHaveBeenCalled();
    store.startLabel(settings.wallets()[0]);
    store.draftLabel.set('Dropped');
    store.cancelLabel(settings.wallets()[0]);
    expect(settings.wallets()[0].label).toBe('New');
    expect(store.editingLabel()).toBeNull();
  });

  it('wallet errors and hover text follow privacy mode', () => {
    const w = wallet(A, 'Main');
    store.walletErrors.set([{ wallet: w, message: 'timeout' }]);
    expect(store.walletError(A)).toBe('timeout');
    expect(store.walletError(B)).toBeUndefined();
    const mask = () => '••••';
    store.resolved.set(new Map([[A, { kind: 'position', owner: OWNER, hawkfi: true }]]));
    store.walletCounts.set(new Map([[A, 0]]));
    expect(store.walletTip(w, true, mask)).toBe('Main\n••••\nPosition account, owned by HawkFi wallet ••••\nNo open positions right now.');
    expect(store.walletTip(w, false, (a) => a.slice(0, 4))).toContain(`Main\n${A}\nPosition account, owned by HawkFi wallet Fake`);
    store.duplicates.set(new Set([A]));
    expect(store.walletTip(wallet(A), true, mask)).toContain('No label');
    expect(store.walletTip(wallet(A), true, mask)).toContain('Same owner as an entry above');
  });

  it('hover text says when an empty wallet last had a position, from the journal', () => {
    const journal = TestBed.inject(JournalService);
    journal.predictions.set([{ kind: 'position', key: `${A}:pool`, t: Date.now() - 2 * 3_600_000 - 30_000 } as never, { kind: 'check', key: `${B}:pool`, t: Date.now() } as never]);
    store.walletCounts.set(new Map([[A, 0], [B, 0]]));
    expect(store.lastSeenWithPositions().has(B)).toBeFalse();
    expect(store.walletTip(wallet(A), true, () => '••••')).toContain('Last had one 2h 00m ago.');
    expect(store.walletTip(wallet(B), true, () => '••••')).toMatch(/No open positions right now\.$/);
  });

  it('watched wallets: checks the address and the name, refuses duplicates, removes', () => {
    store.watchAddress = 'nope';
    store.watchName = 'KOL';
    store.addWatched();
    expect(store.watchMessage()).toBe("That isn't a Solana wallet address.");
    store.watchAddress = A;
    store.watchName = ' ';
    store.addWatched();
    expect(store.watchMessage()).toBe('Give it a name or tag, e.g. KOL or MM.');
    store.watchAddOpen.set(true);
    store.watchName = ' KOL ';
    store.addWatched();
    expect(settings.watched()).toEqual([{ address: A, name: 'KOL' }]);
    expect(store.watchMessage()).toBe('Watching KOL.');
    expect(store.watchAddress).toBe('');
    expect(store.watchAddOpen()).toBeFalse();
    store.watchAddress = A;
    store.watchName = 'Again';
    store.addWatched();
    expect(store.watchMessage()).toBe('Already watched.');
    store.removeWatched(A);
    expect(settings.watched()).toEqual([]);
  });
});
