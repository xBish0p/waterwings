import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ApiKeys, DEFAULT_THRESHOLDS, Thresholds, TrackedWallet, WatchedWallet } from '../models';
import { WalletHistory, PersonalService } from '../personal.service';
import { PositionsRefreshService } from '../positions-refresh.service';
import { RpcBudgetService } from '../rpc-budget.service';
import { SettingsService } from '../settings.service';
import { StService } from '../st.service';
import { TokenRiskService } from '../token-risk.service';
import { BASE_COLORS, BaseColor, THEMES, Theme, UiPrefsStore } from '../ui-prefs.store';
import { UsageRow } from '../usage';
import { UsageStore } from '../usage.store';
import { WalletsStore } from '../wallets.store';

/**
 * Fakes for the Settings tab's specs: plain signals and spies in place of the stores, so the specs
 * write nothing to localStorage, start no timers and send no requests.
 */

// Made-up, address-shaped strings (base58 alphabet), never real addresses.
export const WALLET_A = 'FakeWa11etA111111111111111111111111111111111';
export const WALLET_B = 'FakeWa11etB111111111111111111111111111111111';

export const wallet = (address: string, o: Partial<TrackedWallet> = {}): TrackedWallet => ({ address, label: '', hawkfi: false, ...o });

export function makeFakes() {
  const settings = {
    wallets: signal<TrackedWallet[]>([]),
    watched: signal<WatchedWallet[]>([]),
    thresholds: signal<Thresholds>({ ...DEFAULT_THRESHOLDS }),
    keys: signal<ApiKeys>({ jupiter: '', solanaTracker: '', solanaRpc: '', gmgn: '' }),
  };
  const wallets = {
    pasteText: '',
    pasteLabel: '',
    pasteHawkfi: false,
    pasteLearn: true,
    pasteMessage: signal(''),
    addOpen: signal(false),
    openAdd: jasmine.createSpy('openAdd'),
    closeAdd: jasmine.createSpy('closeAdd'),
    addPasted: jasmine.createSpy('addPasted'),
    undo: signal<{ wallet: TrackedWallet; index: number } | null>(null),
    undoRemove: jasmine.createSpy('undoRemove').and.returnValue(true),
    walletOpen: signal<Set<string>>(new Set()),
    allWalletsOpen: signal(false),
    toggleWallet: jasmine.createSpy('toggleWallet'),
    setWalletsOpen: jasmine.createSpy('setWalletsOpen'),
    editingLabel: signal<string | null>(null),
    draftLabel: signal(''),
    draftHawkfi: signal(false),
    draftLearn: signal(true),
    startLabel: jasmine.createSpy('startLabel'),
    cancelLabel: jasmine.createSpy('cancelLabel'),
    saveEdit: jasmine.createSpy('saveEdit'),
    copied: signal<string | null>(null),
    copyAddress: jasmine.createSpy('copyAddress'),
    walletCounts: signal<Map<string, number>>(new Map()),
    duplicates: signal<Set<string>>(new Set()),
    walletError: (_a: string): string | undefined => undefined,
    walletTip: (w: TrackedWallet, privacy: boolean, mask: (a: string) => string) => (privacy ? mask(w.address) : w.address),
    confirmRemove: signal<string | null>(null),
    askRemove: jasmine.createSpy('askRemove'),
    doRemove: jasmine.createSpy('doRemove'),
    watchAddOpen: signal(false),
    watchAddress: '',
    watchName: '',
    watchMessage: signal(''),
    addWatched: jasmine.createSpy('addWatched'),
    removeWatched: jasmine.createSpy('removeWatched'),
  };
  const personal = {
    state: signal<Map<string, WalletHistory>>(new Map()),
    all: signal<{ holdings: { pool: string; pair: string; open: number; close: number; positions: number; capitalSol: number; netSol: number; netPct: number; path: [number, number][] }[]; poolCreated: Map<string, number> }>({ holdings: [], poolCreated: new Map() }),
    enabled: (w: TrackedWallet) => w.learn !== false,
    stop: jasmine.createSpy('stop'),
    backfill: jasmine.createSpy('backfill').and.resolveTo(),
  };
  const uiPrefs = {
    themes: THEMES,
    theme: signal<Theme>('dark'),
    baseColors: BASE_COLORS,
    baseColor: signal<BaseColor>('neutral'),
    setTheme: jasmine.createSpy('setTheme'),
    setBaseColor: jasmine.createSpy('setBaseColor'),
    privacy: signal(true),
    walletText: (a: string) => (a ? '••••' : ''),
  };
  const usage = {
    stPauseShare: 0.8,
    rpcStats: { public: 3, backup: 1, failovers: 1 },
    stPeriodStart: () => '1 Dec',
    rpcPeriodStart: () => '1 Dec',
    gmgnUsage: () => '2 calls',
    usageRows: signal<UsageRow[]>([]),
    usageSpan: signal(60),
    usageOpen: signal<Set<string>>(new Set()),
    gtServer: signal<{ sent: number; cached: number; limited: number; busy?: number } | undefined>(undefined),
    toggleUsage: jasmine.createSpy('toggleUsage'),
    perHour: (n: number) => String(n),
  };
  const st = { sessionCredits: signal(4), usage: signal({ credits: 12 }), gate: signal<{ ok: boolean; message?: string }>({ ok: true }) };
  const rpcBudget = { configured: true, name: signal('Helius'), sessionCredits: signal(10), sessionCalls: signal(2), usage: signal({ credits: 100 }), gate: signal<{ ok: boolean; message?: string }>({ ok: true }) };
  const refresh = { reassess: jasmine.createSpy('reassess'), analyze: jasmine.createSpy('analyze').and.resolveTo() };
  const tokenRisk = { clearCache: jasmine.createSpy('clearCache') };
  return { settings, wallets, personal, uiPrefs, usage, st, rpcBudget, refresh, tokenRisk };
}

export type Fakes = ReturnType<typeof makeFakes>;

/** Provides every fake in place of its store; returns them for the spec to drive. */
export function provideFakes(): Fakes {
  const f = makeFakes();
  TestBed.configureTestingModule({
    providers: [
      { provide: SettingsService, useValue: f.settings },
      { provide: WalletsStore, useValue: f.wallets },
      { provide: PersonalService, useValue: f.personal },
      { provide: UiPrefsStore, useValue: f.uiPrefs },
      { provide: UsageStore, useValue: f.usage },
      { provide: StService, useValue: f.st },
      { provide: RpcBudgetService, useValue: f.rpcBudget },
      { provide: PositionsRefreshService, useValue: f.refresh },
      { provide: TokenRiskService, useValue: f.tokenRisk },
    ],
  });
  return f;
}

/** Headings shown (h2, h3), trimmed. */
export const headings = (el: HTMLElement) => [...el.querySelectorAll('h2, h3')].map((h) => h.textContent?.trim() ?? '');
