import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DecimalPipe } from '@angular/common';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmSpinnerImports } from '@spartan-ng/helm/spinner';
import { SettingsService, isSolanaAddress } from '../settings.service';
import { checkPoolLink, gmgnUrl } from '../links';
import { usdShort } from '../poolcheck';
import { ChecksFeedStore } from '../checks-feed.store';
import { CheckActions, CheckRef } from '../check-actions.service';
import { PoolCheckService } from '../pool-check.service';
import { CheckCardService } from '../check-card.service';

/**
 * Pool search from anywhere: "/" or Ctrl+K (or the header's Check pool button, or the floating button
 * on a phone) opens a box with the address on your clipboard filled in, Missed Opens and recent
 * checks. Enter runs the same Pool check as the tab, and the result shows in the box in compact form
 * (the 10-30 min call, its confidence and summary); Full check opens the tab. A sheet from the bottom on a phone, a box in the middle on a wider screen.
 */
@Component({
  selector: 'app-quick-check',
  templateUrl: './quick-check.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, DecimalPipe, HlmButton, HlmInput, HlmSpinnerImports],
  host: {
    class: 'contents',
    '(document:keydown)': 'onKey($event)',
  },
})
export class QuickCheck {
  /** The Pool check (the same as the tab's). */
  protected readonly check = inject(PoolCheckService);
  /** The Pools feed: Missed Opens and recent checks. */
  protected readonly feed = inject(ChecksFeedStore);
  private readonly checkActions = inject(CheckActions);
  private readonly settings = inject(SettingsService);
  private readonly cards = inject(CheckCardService);
  private readonly input = viewChild<ElementRef<HTMLInputElement>>('search');

  protected readonly open = signal(false);
  protected readonly text = signal('');
  /** The address came from the clipboard (shown next to it). */
  protected readonly fromClipboard = signal(false);
  /** A check started from this box: its result shows here until another one starts. */
  protected readonly started = signal(false);
  protected readonly result = computed(() => (this.started() ? this.check.quickView() : undefined));
  /** The compact card (call, confidence, summary) of the check shown here. */
  protected readonly card = computed(() => {
    const cr = this.result() ? this.check.checkResult() : undefined;
    return cr ? this.cards.card(cr) : undefined;
  });
  protected readonly recent = computed(() => this.feed.feedRows().slice(0, 5));
  protected readonly link = computed(() => {
    const r = this.result();
    return r ? checkPoolLink(r.pool, this.settings.wallets()) : undefined;
  });
  protected readonly gmgnUrl = gmgnUrl;
  protected readonly usdShort = usdShort;

  async show(): Promise<void> {
    this.open.set(true);
    this.started.set(false);
    this.fromClipboard.set(false);
    this.text.set('');
    setTimeout(() => this.input()?.nativeElement.focus(), 0);
    // The clipboard's address, if it holds one (the browser may ask once, or refuse: then it's left empty).
    try {
      const clip = (await navigator.clipboard?.readText())?.trim();
      if (clip && isSolanaAddress(clip) && !this.text()) {
        this.text.set(clip);
        this.fromClipboard.set(true);
        setTimeout(() => this.input()?.nativeElement.select(), 0);
      }
    } catch {
      // No clipboard access: type or paste.
    }
  }

  close(): void {
    this.open.set(false);
  }

  /** "/" or Ctrl+K opens it (not while typing in a field); Esc closes it. */
  protected onKey(e: KeyboardEvent): void {
    if (this.open()) {
      if (e.key === 'Escape') {
        e.preventDefault();
        this.close();
      }
      return;
    }
    const t = e.target as HTMLElement | null;
    const typing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
    if ((e.key === 'k' && (e.ctrlKey || e.metaKey)) || (e.key === '/' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey)) {
      e.preventDefault();
      void this.show();
    }
  }

  /** The address of the check this box started and is still running (Enter after a paste doesn't run it twice). */
  private running?: string;

  protected async run(): Promise<void> {
    const a = this.text().trim();
    if (!a || this.running === a) return;
    this.running = a;
    this.started.set(true);
    try {
      await this.check.quickCheck(a);
    } finally {
      this.running = undefined;
    }
  }

  /** Pasting an address checks it at once (no need to press Check). */
  protected onPaste(e: ClipboardEvent): void {
    const pasted = e.clipboardData?.getData('text')?.trim();
    if (!pasted || !isSolanaAddress(pasted)) return;
    e.preventDefault();
    this.text.set(pasted);
    this.fromClipboard.set(false);
    void this.run();
  }

  protected another(): void {
    this.started.set(false);
    this.fromClipboard.set(false);
    this.text.set('');
    setTimeout(() => this.input()?.nativeElement.focus(), 0);
  }

  protected openCheck(p: CheckRef): void {
    this.checkActions.openCheck(p);
    this.close();
  }

  protected fullCheck(): void {
    this.check.openFullCheck();
    this.close();
  }
}
