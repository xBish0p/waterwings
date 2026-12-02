import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { Assessment } from './models';
import { MeteoraService } from './meteora.service';
import { SettingsService } from './settings.service';
import { TingAlert, TingService } from './ting.service';
import { tingLine, tingName } from './ting-fields';
import { SmartLpSummary, smartLine, smartSummary } from './smart-lp';
import { TING_CHECK_TIMEOUT_MS, TingDedupe, TingResult, backfillIds, checkOrder, heldMatch, isExpired, nextPoolLookup, withTimeout } from './ting-queue';
import { PoolSummary } from './poolcheck';
import { geckoJson } from './gecko';
import { getJson } from './http';
import { holdingId } from './cards';
import { JournalService } from './journal.service';
import { AlertsStore } from './alerts.store';
import { UiPrefsStore } from './ui-prefs.store';
import { ChecksFeedStore } from './checks-feed.store';
import { PositionsRefreshService } from './positions-refresh.service';
import { PoolCheckService, tokenMint } from './pool-check.service';

const TING_SEEN_KEY = 'lp-close-advisor-ting-seen';
const SMART_SEEN_KEY = 'lp-close-advisor-smartlp-seen';
/** Results by alert id, kept in this browser so a reload doesn't lose them (last 50). */
const TING_RESULTS_KEY = 'lp-close-advisor-ting-results';

/**
 * Ting (@tiiding_bot) and Smart LP alerts coming in: the reader's switches, new and missed alerts
 * turned into background Pool checks (one per pool or token at a time, later alerts share its
 * result), the alert queue and no-pool-yet retries, alerts about pools you hold (on the position
 * card, no check), and what each alert turned into. App keeps one-line aliases so its code and
 * template stay as they were; the Pools sidebar and the position card read it directly.
 */
@Injectable({ providedIn: 'root' })
export class IncomingAlertsService {
  private readonly settings = inject(SettingsService);
  private readonly meteora = inject(MeteoraService);
  private readonly journal = inject(JournalService);
  private readonly ting = inject(TingService);
  private readonly alerts = inject(AlertsStore);
  private readonly uiPrefs = inject(UiPrefsStore);
  private readonly feed = inject(ChecksFeedStore);
  private readonly refresh = inject(PositionsRefreshService);
  private readonly pc = inject(PoolCheckService);

  /** Polls the Ting reader every 10 s, and once as soon as the journal has loaded. */
  start(destroyRef: DestroyRef): void {
    const tingTimer = setInterval(() => this.tingTick().catch(() => undefined), 10_000);
    destroyRef.onDestroy(() => clearInterval(tingTimer));
    this.journal.load().then(() => this.tingTick()).catch(() => undefined);
  }

  // ---- Ting alerts (@tiiding_bot)

  private tingBusy = false;
  /** What each processed alert turned into, for the sidebar. */
  readonly tingResults = signal<Map<number, TingResult>>(this.loadTingResults());

  tingState(): string {
    const s = this.ting.status();
    if (s.state === 'unavailable') return 'journal server not running';
    if (!s.enabled) return 'off';
    return s.state === 'connected' ? 'connected' : s.state === 'not-signed-in' ? 'not signed in' : s.state === 'error' ? 'error' : 'stopped';
  }

  async toggleTing(): Promise<void> {
    await this.ting.setEnabled(!this.ting.status().enabled);
  }

  async toggleSmartLp(): Promise<void> {
    await this.ting.setSmartLp(this.ting.status().smartLp?.enabled === false);
  }

  /** Icon, name and hover text for an alert in the sidebar. */
  alertName(al: TingAlert): { icon: string; name: string; title: string } {
    if (al.source === 'smartlp') {
      const n = al.smart?.walletCount;
      return { icon: '🧠', name: (al.smart?.name ?? 'Smart LP alert').replace(/ - (Wrapped SOL|USDC)$/, ''), title: `Smart LP alert${n ? `: ${n} proven wallet${n === 1 ? '' : 's'} LPing here` : ''}` };
    }
    const tn = tingName(al.text);
    return { icon: tn.icon, name: tn.name, title: tn.call ? 'LP Army call' : 'Ting volume alert' };
  }

  /** The token mint of an alert target, if we know it, to flag tokens you already hold. */
  heldMint(mint: string | undefined): boolean {
    return !!mint && this.refresh.assessments().some((a) => a.holding.tokenXMint === mint || a.holding.tokenYMint === mint);
  }

  /**
   * Polls the Ting reader and turns each new alert into a Pool check (your last-used size, bins and
   * shape), tagged "Ting". The first time, existing alerts are only marked as seen, so a backlog
   * isn't checked all at once. Repeats of the same token/pool within 15 minutes are skipped.
   */
  async tingTick(): Promise<void> {
    if (this.tingBusy) return;
    this.tingBusy = true;
    try {
      const s = await this.ting.refresh();
      await this.newAlerts(s.alerts, TING_SEEN_KEY);
      // Smart LP topic alerts: the same auto-check, tagged Smart LP (their ids are kept apart).
      if (s.smartLp?.enabled !== false) await this.newAlerts(s.smartLp?.alerts ?? [], SMART_SEEN_KEY);
      this.bgRetrying.set(this.tingRetries.size + this.pc.gmgnRetries.size);
      // Alerts whose token had no Meteora pool yet: look again when due (one per tick).
      const now = Date.now();
      const due = [...this.tingRetries.values()].filter((r) => r.at <= now).sort((a, b) => a.at - b.at)[0];
      if (due) {
        this.tingRetries.delete(due.alert.id);
        await this.handleTingAlert(due.alert, due.tries);
      }
    } finally {
      this.tingBusy = false;
    }
  }

  /** Sources whose missed alerts (last hour) were already checked after this page load. */
  private readonly backfilled = new Set<string>();

  /**
   * Checks a source's new alerts (after the last one seen in this browser), and once per page load
   * the ones from the last hour that came in while the app was closed or reloading.
   */
  private async newAlerts(alerts: TingAlert[], seenKey: string): Promise<void> {
    if (!alerts.length) return;
    let seen = -1;
    try {
      seen = Number(localStorage.getItem(seenKey) ?? -1);
    } catch {}
    const newest = Math.max(...alerts.map((a) => a.id));
    if (seen < 0) {
      try {
        localStorage.setItem(seenKey, String(newest));
      } catch {}
      return;
    }
    // Alerts older than the cutoff when their turn comes are expired, not checked (Settings → Alerts).
    const maxAge = this.settings.thresholds().alertMaxAgeMin;
    if (!this.backfilled.has(seenKey)) {
      this.backfilled.add(seenKey);
      const ids = new Set(backfillIds(alerts.filter((a) => a.id <= seen), this.tingResults(), Date.now(), 10, maxAge > 0 ? Math.min(60, maxAge) : 60));
      const missed = alerts.filter((a) => ids.has(a.id)).sort((a, b) => b.id - a.id);
      this.queueAlerts(missed);
      for (const alert of missed) {
        this.unqueueAlert(alert.id);
        if (!isExpired(alert.t, Date.now(), maxAge)) await this.handleTingAlert(alert);
      }
    }
    // New ones newest first (the freshest is the one worth acting on); the old ones were seen as expired.
    const fresh = checkOrder(alerts.filter((a) => a.id > seen), Date.now(), maxAge).check;
    try {
      localStorage.setItem(seenKey, String(newest));
    } catch {}
    this.queueAlerts(fresh);
    for (const alert of fresh) {
      this.unqueueAlert(alert.id);
      if (!isExpired(alert.t, Date.now(), maxAge)) await this.handleTingAlert(alert);
    }
  }

  /** Background checks: alerts waiting their turn (ids), and alerts or checks waiting to retry. */
  readonly bgQueued = signal<Set<number>>(new Set());
  readonly bgRetrying = signal(0);
  private queueAlerts(alerts: TingAlert[]): void {
    this.bgQueued.update((s) => new Set([...s, ...alerts.map((a) => a.id)]));
  }
  private unqueueAlert(id: number): void {
    this.bgQueued.update((s) => {
      const n = new Set(s);
      n.delete(id);
      return n;
    });
  }

  /** An alert without a check (failed, or came in while the app was closed): check it now, as your own check. */
  checkAlertNow(alertId: number): void {
    const al = this.feed.feedAlerts().find((a) => a.id === alertId)?.raw;
    const address = this.tingResults().get(alertId)?.pool ?? al?.addresses[0]?.address;
    if (!address) return;
    this.uiPrefs.setTab('check');
    this.pc.checkInput = address;
    void this.pc.poolCheck();
  }

  /** Your holdings, for matching alerts to them. */
  heldList() {
    return this.refresh.assessments().map((a) => ({ pool: a.holding.poolAddress, mint: tokenMint(a.holding), a }));
  }

  /** An alert about the pool you hold: on the position card, no check, not scored. */
  private skipHeld(alert: TingAlert, a: Assessment): TingResult {
    this.attachHeldAlert(alert, a);
    return { heldSkip: true, held: true, pool: a.holding.poolAddress, symbol: `${a.holding.tokenX}-${a.holding.tokenY}`, note: 'You hold this pool: no Pool check; see the position card.' };
  }

  /** Smart LP wallet counts last seen per pool or token (a change re-checks within the cooldown). */
  private readonly smartCount = new Map<string, number>();
  /** Smart LP info for pools you hold, from alerts that didn't start a check (shown on the card). */
  readonly heldSmart = signal<Map<string, { summary: SmartLpSummary; t: number }>>(new Map());

  /** An alert about a held pool or token: on the card's latest-alert line (and its Smart LP info). */
  private attachHeldAlert(alert: TingAlert, a: Assessment): void {
    const pair = `${a.holding.tokenX}-${a.holding.tokenY}`;
    const smart = alert.source === 'smartlp' ? smartSummary(alert.smart) : undefined;
    if (smart) this.heldSmart.update((m) => new Map(m).set(a.holding.poolAddress, { summary: smart, t: alert.t }));
    const from = alert.source === 'smartlp' ? 'Smart LP alert' : tingName(alert.text).call ? 'LP Army call' : 'Ting alert';
    const body = smart ? smartLine(smart) : alert.fields ? tingLine(alert.fields) : (alert.text.split('\n')[0] ?? '');
    this.alerts.pushAlert(holdingId(a.holding), alert.t, 'returning', `${from} on ${pair} (you hold it)`, body, 'ting');
  }

  /** One Pool check per pool or token at a time; later alerts share its result (ting-queue.ts). */
  readonly tingDedupe = new TingDedupe();
  /** Alerts whose check is running now (only these show "checking…"). */
  readonly tingPending = signal<Set<number>>(new Set());

  /** Alerts waiting to look for their token's Meteora pool again (it often appears minutes later). */
  private readonly tingRetries = new Map<number, { alert: TingAlert; tries: number; at: number }>();

  async handleTingAlert(alert: TingAlert, tries = 0): Promise<void> {
    const set = (r: TingResult) => {
      if (r.noPool) {
        // No pool yet: say when it looks again, or that it stopped looking.
        const retryAt = nextPoolLookup(alert.t, tries);
        if (retryAt) this.tingRetries.set(alert.id, { alert, tries: tries + 1, at: retryAt });
        r = { ...r, noPool: { tries: tries + 1, retryAt }, note: retryAt ? `No Meteora DLMM pool for this token yet; looking again at ${new Date(retryAt).toLocaleTimeString()}.` : 'No Meteora DLMM pool for this token (looked for 20 minutes).' };
      }
      this.setTingResult(alert.id, r);
    };
    const keys = alert.addresses.map((a) => a.address);
    if (!keys.length) return set({ note: 'No token or pool address in this alert.' });
    const th = this.settings.thresholds();
    // A pool or token you hold: no "should I open" check (the position is monitored already). The
    // alert goes on the position card instead, and isn't scored as a check.
    // Another pool of a token you hold: its first alert is checked (checkForTing skips it if that turns
    // out to be the pool you hold, e.g. a token-only alert whose busiest pool is yours).
    if (th.skipHeldAlerts) {
      const hit = heldMatch(alert.addresses, this.heldList());
      if (hit?.samePool) return set(this.skipHeld(alert, hit.holding.a));
    }
    // A pool checked within the last few minutes shares that check, unless a Smart LP alert's wallet
    // count changed (something new to look at).
    this.tingDedupe.reuseMs = Math.max(0, th.alertRecheckMin) * 60_000;
    if (alert.source === 'smartlp' && alert.smart?.walletCount !== undefined) {
      const before = keys.map((k) => this.smartCount.get(k)).find((n) => n !== undefined);
      if (before !== undefined && before !== alert.smart.walletCount) this.tingDedupe.forget(keys);
      keys.forEach((k) => this.smartCount.set(k, alert.smart!.walletCount!));
    }
    this.tingPending.update((p) => new Set(p).add(alert.id));
    try {
      const { result } = this.tingDedupe.run(keys, Date.now(), () => this.checkForTing(alert));
      // A slow check (rate limits) stops holding up the next alert after 90 s and fills in later.
      const r = await withTimeout(result, TING_CHECK_TIMEOUT_MS, () => set({ pending: true, note: 'Still checking (slow APIs); the result shows here when it lands.' }));
      if (r) set(r);
      else result.then(set, (e) => set({ note: `Couldn't check this alert: ${e?.message ?? e}` }));
    } catch (e: any) {
      set({ note: `Couldn't check this alert: ${e?.message ?? e}` });
    } finally {
      this.tingPending.update((p) => {
        const n = new Set(p);
        n.delete(alert.id);
        return n;
      });
    }
  }

  /** The Pool check for a Ting alert's pool (its token's busiest Meteora pool), shown in the Pool check panel. */
  private async checkForTing(alert: TingAlert): Promise<TingResult> {
    let target: PoolSummary | undefined;
    for (const a of alert.addresses) {
      if (a.kind !== 'token') {
        const d = await this.meteora.poolDetail(a.address);
        if (d) {
          target = d.summary;
          break;
        }
      }
      if (a.kind !== 'pool') {
        // Token: its busiest Meteora DLMM pool.
        const pools = await this.meteora.poolsForToken(a.address);
        const best = [...pools].sort((x, y) => y.volume24h - x.volume24h)[0];
        if (best) {
          target = best;
          break;
        }
      }
    }
    // Meteora's search can lag behind a new pool: GeckoTerminal's list of the token's pools as backup.
    if (!target) target = await this.dlmmPoolViaGecko(alert.addresses.filter((a) => a.kind !== 'pool').map((a) => a.address));
    if (!target) return { note: 'No Meteora DLMM pool for this token yet.', noPool: { tries: 0 } };
    let heldTokenNewPool = false;
    if (this.settings.thresholds().skipHeldAlerts) {
      const hit = heldMatch([{ address: target.address }, ...alert.addresses], this.heldList());
      if (hit?.samePool && hit.holding.pool === target.address) return this.skipHeld(alert, hit.holding.a);
      heldTokenNewPool = !!hit && !hit.samePool;
    }
    const key = target.address;
    const mint = tokenMint(target);
    const held = this.heldMint(mint);
    // A background check: it waits while a check you started is running, never touches the Pool
    // check panel (it shows in Recent checks and the alerts list), and queues behind your checks.
    while (this.pc.userChecks() > 0 || this.pc.checkBusy()) await new Promise((r) => setTimeout(r, 500));
    const v =
      alert.source === 'smartlp'
        ? await this.pc.runCheck(target, { silent: true, source: 'smartlp', smart: smartSummary(alert.smart), heldTokenNewPool })
        : await this.pc.runCheck(target, { silent: true, source: 'ting', ting: alert.fields ? { fields: alert.fields, fee: alert.fee, call: tingName(alert.text).call } : undefined, heldTokenNewPool });
    if (v.call === 'Go') {
      const from = alert.source === 'smartlp' ? 'Smart LP' : 'Ting';
      this.alerts.notify(`ting:${key}`, 'returning', `${from}: ${target.tokenX}-${target.tokenY} looks like an Open`, `${v.reasons[0] ?? ''}${held ? ' (you already hold this token)' : ''}`, 'ting');
    }
    return { pool: target.address, symbol: `${target.tokenX}-${target.tokenY}`, call: v.call, held };
  }

  /** The token's busiest Meteora DLMM pool from GeckoTerminal's list of its pools (dex "meteora"). */
  private async dlmmPoolViaGecko(mints: string[]): Promise<PoolSummary | undefined> {
    for (const m of mints) {
      try {
        const res = await geckoJson<any>(`https://api.geckoterminal.com/api/v2/networks/solana/tokens/${m}/pools?page=1`);
        const dlmm = (res.data ?? [])
          .filter((p: any) => p.relationships?.dex?.data?.id === 'meteora')
          .sort((a: any, b: any) => Number(b.attributes?.reserve_in_usd ?? 0) - Number(a.attributes?.reserve_in_usd ?? 0))[0];
        const d = dlmm ? await this.meteora.poolDetail(String(dlmm.attributes.address)) : undefined;
        if (d) return d.summary;
      } catch {
        // Next token, or none.
      }
    }
    return undefined;
  }

  /** A token's market price in USD: Jupiter, else GeckoTerminal. */
  async marketPrice(mint: string): Promise<{ usd: number; source: 'Jupiter' | 'GeckoTerminal' } | undefined> {
    try {
      const j = await getJson<any>(`https://lite-api.jup.ag/price/v3?ids=${mint}`);
      const usd = Number(j?.[mint]?.usdPrice);
      if (usd > 0) return { usd, source: 'Jupiter' };
    } catch {}
    try {
      const g = await geckoJson<any>(`https://api.geckoterminal.com/api/v2/networks/solana/tokens/${mint}`);
      const usd = Number(g?.data?.attributes?.price_usd);
      if (usd > 0) return { usd, source: 'GeckoTerminal' };
    } catch {}
    return undefined;
  }

  private loadTingResults(): Map<number, TingResult> {
    try {
      return new Map(JSON.parse(localStorage.getItem(TING_RESULTS_KEY) ?? '[]'));
    } catch {
      return new Map();
    }
  }
  private setTingResult(id: number, r: TingResult): void {
    this.tingResults.update((m) => new Map(m).set(id, r));
    try {
      localStorage.setItem(TING_RESULTS_KEY, JSON.stringify([...this.tingResults()].filter(([, x]) => !x.pending).slice(-50)));
    } catch {}
  }

  /** Runs a Pool check for a Ting alert's target, shown in the Pool check panel. */
  async checkTingAlert(pool: string): Promise<void> {
    this.uiPrefs.setTab('check');
    this.pc.checkInput = pool;
    await this.pc.poolCheck();
  }
}
