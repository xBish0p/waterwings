import { Injectable, effect, signal } from '@angular/core';
import { ApiKeys, DEFAULT_THRESHOLDS, Thresholds, TrackedWallet, WatchedWallet } from './models';
import { postJson } from './http';

const KEY = 'lp-close-advisor';

interface Stored {
  wallets: TrackedWallet[];
  watched: WatchedWallet[];
  keys: ApiKeys;
  thresholds: Thresholds;
  /** position address -> epoch ms when first seen out of range */
  outOfRangeSince: Record<string, number>;
}

function load(): Partial<Stored> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}');
  } catch {
    return {};
  }
}

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function isSolanaAddress(s: string): boolean {
  return BASE58.test(s);
}

/** Splits pasted text on commas, whitespace or newlines into candidate addresses. */
export function parseAddresses(text: string): { valid: string[]; invalid: string[] } {
  const parts = text.split(/[\s,;]+/).map((p) => p.trim()).filter(Boolean);
  const valid = [...new Set(parts.filter(isSolanaAddress))];
  return { valid, invalid: parts.filter((p) => !isSolanaAddress(p)) };
}

/** "Your stop" started at 5%; its default moved to 8% (1 Nov 2026). A 5% still at the old default moves once; a value you set stays. */
function stopDefault(t: Thresholds): Thresholds {
  const flag = 'lp-close-advisor-stop-v2';
  try {
    if (localStorage.getItem(flag)) return t;
    localStorage.setItem(flag, '1');
  } catch {
    return t;
  }
  return t.personalStopPct === 5 ? { ...t, personalStopPct: 8 } : t;
}

/**
 * Your time stop was whole hours (`personalStopHours`); it's minutes now (8 Nov 2026), so 30 can be set.
 * A stored value in hours moves over once, never lost: 2h becomes 120.
 */
export function stopMinutes(t: Thresholds & { personalStopHours?: number }, stored: { personalStopHours?: number; personalStopMin?: number } | undefined): Thresholds {
  const { personalStopHours: _old, ...rest } = t;
  if (stored?.personalStopMin === undefined && typeof stored?.personalStopHours === 'number') return { ...rest, personalStopMin: Math.round(stored.personalStopHours * 60) };
  return rest;
}

/** Your time stop set to 30 minutes once, as you asked (8 Nov 2026, after the hold-time test); change it any time in Settings → Exit. */
function stop30(t: Thresholds): Thresholds {
  const flag = 'lp-close-advisor-timestop-30';
  try {
    if (localStorage.getItem(flag)) return t;
    localStorage.setItem(flag, '1');
  } catch {
    return t;
  }
  return { ...t, personalStopMin: 30 };
}

/** The give-back alarm's minimum peak moved from 20% to 10% (1 Nov 2026): an untouched 20 moves once. */
function giveBackDefault(t: Thresholds): Thresholds {
  const flag = 'lp-close-advisor-giveback-v2';
  try {
    if (localStorage.getItem(flag)) return t;
    localStorage.setItem(flag, '1');
  } catch {
    return t;
  }
  return t.giveBackMinPct === 20 ? { ...t, giveBackMinPct: 10 } : t;
}

/** Everything is kept in this browser only. Nothing is sent anywhere except the data APIs. */
@Injectable({ providedIn: 'root' })
export class SettingsService {
  private readonly stored = load();

  readonly wallets = signal<TrackedWallet[]>(this.stored.wallets ?? []);
  readonly watched = signal<WatchedWallet[]>(this.stored.watched ?? []);
  readonly keys = signal<ApiKeys>({ jupiter: '', solanaTracker: '', solanaRpc: '', gmgn: '', ...this.stored.keys });
  readonly thresholds = signal<Thresholds>(stop30(stopMinutes(giveBackDefault(stopDefault({ ...DEFAULT_THRESHOLDS, ...this.stored.thresholds })), this.stored.thresholds as never)));
  readonly outOfRangeSince = signal<Record<string, number>>(this.stored.outOfRangeSince ?? {});

  constructor() {
    effect(() => {
      const data: Stored = {
        wallets: this.wallets(),
        watched: this.watched(),
        keys: this.keys(),
        thresholds: this.thresholds(),
        outOfRangeSince: this.outOfRangeSince(),
      };
      try {
        localStorage.setItem(KEY, JSON.stringify(data));
      } catch {
        // Storage can be unavailable (private mode); the app still works for this session.
      }
    });
  }

  private exportTimer?: ReturnType<typeof setTimeout>;
  /**
   * The wallet list and settings (never API keys) go to data/ for the daily backup, a few seconds
   * after a change. Call from a component's constructor: the effect belongs to it (App's, via AppStartup).
   */
  startExport(): void {
    effect(() => {
      const payload = {
        wallets: this.wallets().map((w) => ({ address: w.address, label: w.label, hawkfi: w.hawkfi, learn: w.learn })),
        watched: this.watched(),
        thresholds: this.thresholds(),
      };
      clearTimeout(this.exportTimer);
      this.exportTimer = setTimeout(() => void postJson(`${location.origin}/api/journal/settings-export`, payload).catch(() => undefined), 5000);
    });
  }

  addWallets(addresses: string[], hawkfi: boolean, label: string, learn = true): number {
    const existing = new Set(this.wallets().map((w) => w.address));
    const fresh = addresses.filter((a) => !existing.has(a));
    this.wallets.update((ws) => [
      ...ws,
      ...fresh.map((address, i) => ({
        address,
        hawkfi,
        label: label && fresh.length > 1 ? `${label} ${i + 1}` : label,
        learn,
      })),
    ]);
    return fresh.length;
  }

  /** Puts a wallet back exactly as it was (label, HawkFi flag, remembered owner), e.g. for Undo. */
  restoreWallet(w: TrackedWallet, index?: number): void {
    if (this.wallets().some((x) => x.address === w.address)) return;
    this.wallets.update((ws) => {
      const next = [...ws];
      next.splice(index === undefined ? next.length : Math.min(index, next.length), 0, w);
      return next;
    });
  }

  removeWallet(address: string): void {
    this.wallets.update((ws) => ws.filter((w) => w.address !== address));
  }

  updateWallet(address: string, patch: Partial<TrackedWallet>): void {
    this.wallets.update((ws) => ws.map((w) => (w.address === address ? { ...w, ...patch } : w)));
  }

  /** Records first-seen times for out-of-range positions and forgets ones back in range. */
  trackOutOfRange(outOfRange: string[], seen: string[], now: number): void {
    this.outOfRangeSince.update((prev) => {
      const next = { ...prev };
      for (const p of seen) if (!outOfRange.includes(p)) delete next[p];
      for (const p of outOfRange) next[p] ??= now;
      return next;
    });
  }
}
