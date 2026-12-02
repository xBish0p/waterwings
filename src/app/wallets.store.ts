import { whenEl } from './when-el';
import { Injectable, computed, inject, signal } from '@angular/core';
import { TrackedWallet } from './models';
import { SettingsService, isSolanaAddress, parseAddresses } from './settings.service';
import { PersonalService } from './personal.service';
import { JournalService } from './journal.service';
import { ResolvedAddress } from './solana.service';
import { PositionsStore } from './positions.store';

/** A tracked wallet the last refresh couldn't read, and why. */
export interface WalletError {
  wallet: TrackedWallet;
  message: string;
}

/**
 * Settings → Wallets: adding, editing and removing tracked wallets, the per-wallet read errors and
 * hover text, and watched wallets (KOLs, market makers). The wallet lists themselves stay in
 * SettingsService. App keeps one-line aliases so its code and template stay as they were; the
 * positions refresh writes `walletErrors`, `walletCounts`, `resolved` and `duplicates` through them.
 */
@Injectable({ providedIn: 'root' })
export class WalletsStore {
  private readonly settings = inject(SettingsService);
  private readonly personal = inject(PersonalService);
  private readonly journal = inject(JournalService);
  private readonly positions = inject(PositionsStore);

  // ---- Add form (pasted addresses)

  pasteText = '';
  pasteLabel = '';
  pasteHawkfi = false;
  pasteLearn = true;
  readonly pasteMessage = signal('');

  /** The add-wallet form: collapsed behind "+ Add", always open while there are no wallets. */
  private readonly addRequested = signal(false);
  readonly addOpen = computed(() => this.addRequested() || !this.settings.wallets().length);

  openAdd(): void {
    this.pasteMessage.set('');
    this.addRequested.set(true);
    // Settings loads when first opened: wait for the paste box if it isn't there yet.
    setTimeout(() => whenEl('paste', (el) => el.focus()), 0);
  }

  closeAdd(): void {
    this.addRequested.set(false);
  }

  addPasted(): void {
    const { valid, invalid } = parseAddresses(this.pasteText);
    const before = new Set(this.settings.wallets().map((w) => w.address));
    const added = this.settings.addWallets(valid, this.pasteHawkfi, this.pasteLabel.trim(), this.pasteLearn);
    // New wallets with "Learn from this wallet's history" start their backfill in the background.
    if (this.pasteLearn) for (const w of this.settings.wallets().filter((x) => !before.has(x.address))) void this.personal.backfill(w);
    const parts = [`Added ${added} wallet${added === 1 ? '' : 's'}.`];
    if (valid.length > added) parts.push(`${valid.length - added} already in the list.`);
    if (invalid.length) parts.push(`Skipped ${invalid.length} entry that isn't a Solana address: ${invalid.slice(0, 3).join(', ')}.`);
    this.pasteMessage.set(parts.join(' '));
    if (added) {
      this.pasteText = '';
      this.pasteLabel = '';
      this.addRequested.set(false);
    }
  }

  // ---- What the last refresh found per wallet (written by the positions refresh)

  readonly walletErrors = signal<WalletError[]>([]);
  /** Open position count per wallet address from the last check; absent if the lookup failed. */
  readonly walletCounts = signal<Map<string, number>>(new Map());
  /** What each entered address turned out to be, when it isn't a plain wallet. */
  readonly resolved = signal<Map<string, ResolvedAddress>>(new Map());
  /** Entries whose owner is already covered by an earlier entry. */
  readonly duplicates = signal<Set<string>>(new Set());

  walletError(address: string): string | undefined {
    return this.walletErrors().find((e) => e.wallet.address === address)?.message;
  }

  /** When each wallet last had an open position, from the journal. */
  readonly lastSeenWithPositions = computed(() => {
    const m = new Map<string, number>();
    for (const p of this.journal.predictions()) {
      if (p.kind === 'check') continue;
      const w = p.key.split(':')[0];
      m.set(w, Math.max(m.get(w) ?? 0, p.t));
    }
    return m;
  });

  /**
   * Hover text for a wallet row: label, what the address is, and the empty/last-seen note. Privacy mode
   * and its mask come from the caller (App's privacy signal and walletText for now).
   */
  walletTip(w: TrackedWallet, privacy: boolean, walletText: (a: string) => string): string {
    const r = this.resolved().get(w.address);
    const parts = [w.label || 'No label', privacy ? walletText(w.address) : w.address];
    if (r?.kind === 'position') parts.push(`Position account, owned by ${r.hawkfi ? 'HawkFi wallet' : 'wallet'} ${walletText(r.owner)}`);
    else if (r?.kind === 'hawkfi') parts.push('HawkFi wallet (HFI)');
    const n = this.walletCounts().get(w.address);
    if (this.duplicates().has(w.address)) parts.push('Same owner as an entry above; its positions are listed there.');
    else if (n === 0) {
      const seen = this.lastSeenWithPositions().get(w.address);
      parts.push(`No open positions right now.${seen ? ` Last had one ${this.positions.age(seen)} ago.` : ''}`);
    }
    return parts.join('\n');
  }

  // ---- Copy an address

  /** Address just copied to the clipboard (shows "Copied" for a moment). */
  readonly copied = signal<string | null>(null);

  async copyAddress(address: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(address);
    } catch {
      // Older or restricted clipboard: copy through a hidden text box instead.
      const box = document.createElement('textarea');
      box.value = address;
      box.style.position = 'fixed';
      box.style.opacity = '0';
      document.body.appendChild(box);
      box.select();
      document.execCommand('copy');
      box.remove();
    }
    this.copied.set(address);
    setTimeout(() => this.copied() === address && this.copied.set(null), 1500);
  }

  // ---- Inline edit (label, HawkFi / Direct, learn)

  /** Wallet whose label is being edited inline. */
  readonly editingLabel = signal<string | null>(null);
  /** The edit in progress (label and HawkFi / Direct): kept only on Save. */
  readonly draftLabel = signal('');
  readonly draftHawkfi = signal(false);
  readonly draftLearn = signal(true);

  startLabel(w: TrackedWallet): void {
    this.draftLabel.set(w.label);
    this.draftHawkfi.set(w.hawkfi);
    this.draftLearn.set(this.personal.enabled(w));
    this.confirmRemove.set(null);
    this.editingLabel.set(w.address);
    setTimeout(() => document.getElementById('label-' + w.address)?.focus());
  }

  cancelLabel(_w: TrackedWallet): void {
    this.editingLabel.set(null);
  }

  /** Saves the label, and HawkFi / Direct if it changed (the history is then re-read that way). */
  saveEdit(w: TrackedWallet): void {
    this.settings.updateWallet(w.address, { label: this.draftLabel().trim() });
    if (this.draftHawkfi() !== w.hawkfi) void this.personal.setHawkfi(w, this.draftHawkfi());
    if (this.draftLearn() !== this.personal.enabled(w)) this.personal.setEnabled({ ...w, hawkfi: this.draftHawkfi() }, this.draftLearn());
    this.editingLabel.set(null);
  }

  // ---- Wallet rows open / closed

  /** Wallet rows opened in Settings; Expand all / Collapse all is remembered. */
  private readonly walletsOpenKey = 'lp-close-advisor-wallets-open';
  readonly walletOpen = signal<Set<string>>(this.loadWalletsOpen());
  readonly allWalletsOpen = computed(() => {
    const ws = this.settings.wallets();
    return ws.length > 0 && ws.every((w) => this.walletOpen().has(w.address));
  });

  /** Wallet rows: open every one on load when the last choice was Expand all. */
  private loadWalletsOpen(): Set<string> {
    try {
      if (localStorage.getItem(this.walletsOpenKey) === '1') return new Set(this.settings.wallets().map((w) => w.address));
    } catch {}
    return new Set();
  }

  toggleWallet(address: string): void {
    this.walletOpen.update((s) => {
      const n = new Set(s);
      if (n.has(address)) n.delete(address);
      else n.add(address);
      return n;
    });
  }

  setWalletsOpen(open: boolean): void {
    this.walletOpen.set(open ? new Set(this.settings.wallets().map((w) => w.address)) : new Set());
    try {
      localStorage.setItem(this.walletsOpenKey, open ? '1' : '0');
    } catch {}
  }

  // ---- Wallet removal: confirm in place, then Undo

  readonly confirmRemove = signal<string | null>(null);
  readonly undo = signal<{ wallet: TrackedWallet; index: number } | null>(null);
  private confirmTimer?: ReturnType<typeof setTimeout>;
  private undoTimer?: ReturnType<typeof setTimeout>;

  /** First click asks "Remove? Yes / No" in the row (cancels itself after 5s). */
  askRemove(address: string): void {
    this.confirmRemove.set(address);
    clearTimeout(this.confirmTimer);
    this.confirmTimer = setTimeout(() => this.confirmRemove.set(null), 5000);
  }

  /** Removes the wallet and offers Undo for 10 seconds. */
  doRemove(address: string): void {
    const index = this.settings.wallets().findIndex((w) => w.address === address);
    const wallet = this.settings.wallets()[index];
    this.confirmRemove.set(null);
    if (!wallet) return;
    this.settings.removeWallet(address);
    this.undo.set({ wallet, index });
    clearTimeout(this.undoTimer);
    this.undoTimer = setTimeout(() => this.undo.set(null), 10_000);
  }

  /** Puts the removed wallet back where it was. True when it did (the caller then refreshes positions). */
  undoRemove(): boolean {
    const u = this.undo();
    if (!u) return false;
    this.settings.restoreWallet(u.wallet, u.index);
    this.undo.set(null);
    return true;
  }

  // ---- Watched wallets (KOLs, market makers...): stored in this browser, shown by name only.

  readonly watchAddOpen = signal(false);
  watchAddress = '';
  watchName = '';
  readonly watchMessage = signal('');

  addWatched(): void {
    const address = this.watchAddress.trim();
    const name = this.watchName.trim();
    if (!isSolanaAddress(address)) return this.watchMessage.set("That isn't a Solana wallet address.");
    if (!name) return this.watchMessage.set('Give it a name or tag, e.g. KOL or MM.');
    if (this.settings.watched().some((w) => w.address === address)) return this.watchMessage.set('Already watched.');
    this.settings.watched.update((ws) => [...ws, { address, name }]);
    this.watchAddress = '';
    this.watchName = '';
    this.watchMessage.set(`Watching ${name}.`);
    this.watchAddOpen.set(false);
  }

  removeWatched(address: string): void {
    this.settings.watched.update((ws) => ws.filter((w) => w.address !== address));
  }
}
