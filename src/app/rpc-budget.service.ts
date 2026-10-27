import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { SettingsService } from './settings.service';
import { getJson, setRpcBackup } from './http';
import { StGate, StUsage, rollPeriod, stGate } from './st-budget';

const API = '/api/journal/rpc-usage';
const LOCAL = 'lp-advisor.rpc-usage';

/** Credits per call on Helius: 1 for standard calls, 10 for getProgramAccounts (the pool-bins read). */
export function rpcCredits(method: string): number {
  return method === 'getProgramAccounts' ? 10 : 1;
}

/**
 * The backup RPC from Settings (e.g. Helius): used only when the public RPC refuses (http.ts), and
 * only while under 80% of its monthly credit budget. Counts its credits per method; the counts are
 * kept in data/ through the journal server (the browser's storage if it isn't running). The URL
 * and key are never stored there, logged or shown.
 */
@Injectable({ providedIn: 'root' })
export class RpcBudgetService {
  private readonly settings = inject(SettingsService);
  readonly sessionCredits = signal(0);
  readonly sessionCalls = signal(0);
  readonly usage = signal<StUsage>(rollPeriod(undefined, Date.now(), 1));
  private readonly tick = signal(0);
  /** "Helius" for a Helius URL, else "Backup RPC" (from the host name only). */
  readonly name = computed(() => {
    try {
      return /helius/i.test(new URL(this.settings.keys().solanaRpc).host) ? 'Helius' : 'Backup RPC';
    } catch {
      return 'Backup RPC';
    }
  });
  /** Budget gate: paused at 80% of the monthly budget ("Helius paused: budget"). */
  readonly gate = computed<StGate>(() => {
    this.tick();
    const g = stGate(this.usage(), this.settings.thresholds().rpcBudget, Date.now());
    return g.ok ? g : { ...g, message: g.message.replace('Solana Tracker', this.name()) };
  });
  private saveTimer?: ReturnType<typeof setTimeout>;

  get configured(): boolean {
    return !!this.settings.keys().solanaRpc;
  }

  constructor() {
    void this.load();
    setInterval(() => {
      this.roll();
      this.tick.update((v) => v + 1);
    }, 60_000);
    effect(() => {
      const url = this.settings.keys().solanaRpc;
      setRpcBackup(url ? { url: () => this.settings.keys().solanaRpc, allowed: () => this.gate().ok, spend: (m) => this.spend(m) } : undefined);
    });
  }

  private spend(method: string): void {
    const c = rpcCredits(method);
    this.sessionCredits.update((x) => x + c);
    this.sessionCalls.update((x) => x + 1);
    this.roll();
    this.usage.update((u) => ({ ...u, credits: u.credits + c }));
    // Saved at most every 10 seconds (calls come in bursts).
    this.saveTimer ??= setTimeout(() => {
      this.saveTimer = undefined;
      void this.save();
    }, 10_000);
  }

  private roll(): void {
    const u = rollPeriod(this.usage(), Date.now(), this.settings.thresholds().rpcRenewDay);
    if (u !== this.usage()) this.usage.set(u);
  }

  private async load(): Promise<void> {
    let stored: StUsage | undefined;
    try {
      const r = await getJson<Partial<StUsage>>(`${location.origin}${API}`);
      if (typeof r.periodStart === 'number') stored = r as StUsage;
    } catch {
      try {
        stored = JSON.parse(localStorage.getItem(LOCAL) ?? 'null') ?? undefined;
      } catch {}
    }
    const spentHere = this.sessionCredits();
    const u = rollPeriod(stored, Date.now(), this.settings.thresholds().rpcRenewDay);
    this.usage.set({ ...u, credits: u.credits + spentHere });
  }

  private async save(): Promise<void> {
    const u = this.usage();
    try {
      localStorage.setItem(LOCAL, JSON.stringify(u));
    } catch {}
    try {
      await fetch(API, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(u) });
    } catch {}
  }
}
