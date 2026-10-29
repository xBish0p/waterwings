import { Injectable, inject } from '@angular/core';
import { getJson, postJson } from './http';
import { SettingsService } from './settings.service';
import { DEFAULT_RPC } from './solana.service';
import { GMGN_HELD, GMGN_REST, GmgnCallOpts, GmgnHolder, taggedHolders } from './gmgn';
import { GmgnService } from './gmgn.service';
import { Holder, HolderCluster, LinkedHolders, detectCluster, linkedHolders } from './cluster';
import { ExitSettings, GroupExit, WalletFlow, WatchGroup, addSample, exitOf, newGroup, walletFlows } from './exitwatch';

/** Programs a plain wallet-to-wallet transfer touches; anything else (a DEX) means a sale. */
const TRANSFER_PROGRAMS = new Set([
  'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
  'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
  'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',
  '11111111111111111111111111111111',
  'ComputeBudget111111111111111111111111111111',
  'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr',
  'Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo',
]);
/** Top holders who got the token within this many minutes of its launch count as snipers. */
const SNIPER_WINDOW_MIN = 5;
/** Watch groups this long after a check (held tokens: for as long as they're held). */
const WATCH_MS = 2 * 60 * 60_000;

const SYSTEM_PROGRAM = '11111111111111111111111111111111';
const BURN = new Set(['1nc1nerator11111111111111111111111111111111', '11111111111111111111111111111111']);
const TTL_MS = 30 * 60_000;
/** Holders whose first-buy time is looked up (the biggest), signatures read per holder, and how many at once. */
const HISTORY_HOLDERS = 10;
const HISTORY_SIGS = 200;
const HISTORY_CONCURRENT = 3;

/**
 * Top holders and holder clusters (cluster.ts) for one token. Read-only: the top holders
 * (RugCheck, else the RPC), pools and program accounts left out, and when each first got the token
 * (RPC signatures).
 * With a GMGN key, funding (who first sent each wallet SOL) is merged in. Cached per token for 30
 * minutes; Pool checks call it (in the background, after the first verdict), position cards only
 * read the cache.
 */
@Injectable({ providedIn: 'root' })
export class HoldersService {
  private readonly settings = inject(SettingsService);
  private readonly gmgnService = inject(GmgnService);
  private get gmgn() {
    return this.gmgnService.client;
  }
  private readonly cache = new Map<string, { at: number; value: Promise<HolderCluster | null> }>();
  private readonly done = new Map<string, HolderCluster | null>();
  /** Sell-off watch groups (cluster, snipers) per token, and when each token was last polled. */
  private readonly groups = new Map<string, WatchGroup[]>();
  private readonly polledAt = new Map<string, number>();
  private readonly launch = new Map<string, number>();
  /** RPC calls made by the watcher, for the budget readout. */
  watchCalls = 0;
  private readonly watchedAt = new Map<string, number>();
  /** GMGN-tagged KOL / smart-money holders per token, with when each started holding (epoch s). */
  private readonly kols = new Map<string, { name: string; firstAt?: number }[]>();

  private exitSettings(): ExitSettings {
    const t = this.settings.thresholds();
    return { wallets: t.exitCoordWallets, pct: t.exitCoordPct, bagPct: t.watchedSellBagPct, supplyPct: t.watchedSellSupplyPct };
  }

  /** Watched wallets holding the token, wallet by wallet (names only). */
  flows(mint: string | undefined, now = Date.now()): WalletFlow[] {
    const g = mint ? this.groups.get(mint)?.find((x) => x.kind === 'watched') : undefined;
    return g ? walletFlows(g, now, this.exitSettings()) : [];
  }

  /**
   * Finds which watched wallets hold the token: your list, plus GMGN-tagged KOL / smart-money
   * holders when a GMGN key is set. One getTokenAccountsByOwner call per wallet, every 10 minutes
   * per token at most. New holders join the token's 'watched' group with their current balance.
   */
  async discoverWatched(mint: string, now = Date.now()): Promise<void> {
    if (now - (this.watchedAt.get(mint) ?? 0) < TTL_MS) return;
    this.watchedAt.set(mint, now);
    const wallets = this.settings.watched().map((w) => ({ owner: w.address, name: w.name }));
    if (this.settings.keys().gmgn) {
      try {
        const known = new Set(wallets.map((w) => w.owner));
        const top = await this.gmgn.topHolders(mint, { priority: GMGN_HELD });
        this.rememberKols(mint, top);
        for (const x of taggedHolders(top).slice(0, 10)) if (!known.has(x.owner)) wallets.push(x);
      } catch {
        // GMGN unavailable: your list still counts.
      }
    }
    if (!wallets.length) return;
    let group = this.groups.get(mint)?.find((x) => x.kind === 'watched');
    const supply = group?.supply ?? (Number((await this.call('getTokenSupply', [mint]))?.value?.uiAmount) || undefined);
    for (const w of wallets) {
      try {
        this.watchCalls++;
        const res = await this.call('getTokenAccountsByOwner', [w.owner, { mint }, { encoding: 'jsonParsed' }]);
        for (const acc of res?.value ?? []) {
          const amount = Number(acc.account?.data?.parsed?.info?.tokenAmount?.uiAmount) || 0;
          if (group?.accounts.includes(acc.pubkey)) continue;
          if (!group) {
            group = { ...newGroup('watched', mint, [], [], now), names: [], supply };
            this.groups.set(mint, [...(this.groups.get(mint) ?? []), group]);
          }
          group.accounts.push(acc.pubkey);
          group.base.push(amount);
          group.names!.push(w.name);
          for (const s of group.samples) s.amounts.push(amount);
        }
      } catch {
        // Skip this wallet this time (the shared RPC gate spaces these calls).
      }
    }
  }

  private rememberKols(mint: string, top: GmgnHolder[]): void {
    const tagged = new Map(taggedHolders(top).map((x) => [x.owner, x.name]));
    this.kols.set(mint, top.filter((h) => tagged.has(h.owner)).map((h) => ({ name: tagged.get(h.owner)!, firstAt: h.firstAt })));
  }

  /** KOL / smart-money holders of a token for a check (one GMGN top-holders call, cached 10 min). */
  async loadKols(mint: string, opts: GmgnCallOpts): Promise<void> {
    if (!this.settings.keys().gmgn) return;
    try {
      this.rememberKols(mint, await this.gmgn.topHolders(mint, opts));
    } catch {
      // GMGN unavailable: nothing to show.
    }
  }

  /** KOLs that started holding within the last `withinMin` minutes (fresh KOL buys can be dumped soon). */
  freshKols(mint: string | undefined, now = Date.now(), withinMin = 60): { name: string; minutesAgo: number }[] {
    if (!mint) return [];
    return (this.kols.get(mint) ?? [])
      .filter((k) => k.firstAt !== undefined && now / 1000 - k.firstAt! <= withinMin * 60)
      .map((k) => ({ name: k.name, minutesAgo: Math.max(0, Math.round((now / 1000 - k.firstAt!) / 60)) }));
  }

  /**
   * Starts watching the token's creator wallet (from GMGN token info) for selling: two RPC calls,
   * once per token. A dev holding nothing shows as already out.
   */
  async watchDev(mint: string, creator: string | undefined, now = Date.now()): Promise<void> {
    if (!creator || this.groups.get(mint)?.some((g) => g.kind === 'dev')) return;
    try {
      this.watchCalls += 2;
      const [res, supplyRes] = await Promise.all([
        this.call('getTokenAccountsByOwner', [creator, { mint }, { encoding: 'jsonParsed' }]),
        this.call('getTokenSupply', [mint]),
      ]);
      const accounts = (res?.value ?? []) as any[];
      const group = {
        ...newGroup('dev', mint, accounts.map((a) => a.pubkey), accounts.map((a) => Number(a.account?.data?.parsed?.info?.tokenAmount?.uiAmount) || 0), now),
        supply: Number(supplyRes?.value?.uiAmount) || undefined,
      };
      this.groups.set(mint, [...(this.groups.get(mint) ?? []), group]);
    } catch {
      // Try again on the next check or refresh.
    }
  }

  /** Sell-off state of the token's watched groups. */
  exits(mint: string | undefined, now = Date.now()): GroupExit[] {
    if (!mint) return [];
    const t = this.settings.thresholds();
    const s: ExitSettings = { wallets: t.exitCoordWallets, pct: t.exitCoordPct };
    return (this.groups.get(mint) ?? []).map((g) => exitOf(g, now, { ...s, ...this.exitSettings() }));
  }

  /** The token's launch time (for spotting snipers), when known. */
  setLaunch(mint: string, createdAt: number | undefined): void {
    if (createdAt) this.launch.set(mint, createdAt);
  }

  /** Whether a token has groups being watched. */
  watching(mint: string): boolean {
    return !!this.groups.get(mint)?.length;
  }

  /**
   * One watcher pass: held tokens every 45s (their groups found first if needed, at most one new
   * token per pass), recently checked tokens every 2 minutes for 2 hours. Returns the tokens polled.
   */
  async tick(held: Map<string, number | undefined>, now = Date.now()): Promise<string[]> {
    const polled: string[] = [];
    const due: string[] = [];
    for (const [mint, createdAt] of held) {
      if (createdAt) this.launch.set(mint, createdAt);
      if (!this.cache.has(mint)) {
        await this.cluster(mint, now, createdAt, { priority: GMGN_HELD });
        break;
      }
    }
    // Watched wallets: re-checked every 10 minutes for held tokens (they may have just bought).
    for (const mint of held.keys()) await this.discoverWatched(mint, now).catch(() => undefined);
    for (const mint of [...this.groups.keys()]) {
      const isHeld = held.has(mint);
      const first = Math.min(...this.groups.get(mint)!.map((g) => g.detectedAt));
      if (!isHeld && now - first > WATCH_MS) {
        this.groups.delete(mint);
        continue;
      }
      if (now - (this.polledAt.get(mint) ?? 0) < (isHeld ? 45_000 : 120_000)) continue;
      due.push(mint);
    }
    // Every due token at once: their account reads go out as one getMultipleAccounts (readAmounts).
    const results = await Promise.allSettled(due.map((mint) => this.poll(mint, now)));
    results.forEach((r, i) => r.status === 'fulfilled' && polled.push(due[i]));
    return polled;
  }

  private readonly amountWaiting: { accounts: string[]; ok: (v: Map<string, number>) => void; fail: (e: unknown) => void }[] = [];
  private amountTimer?: ReturnType<typeof setTimeout>;

  /**
   * Token balances of watched accounts. Reads asked for together (one per due token) are merged into
   * one getMultipleAccounts (up to 100 accounts); if a merged read fails, each token's is sent alone.
   */
  private readAmounts(accounts: string[]): Promise<Map<string, number>> {
    return new Promise((ok, fail) => {
      this.amountWaiting.push({ accounts, ok, fail });
      this.amountTimer ??= setTimeout(() => void this.flushAmounts(), 15);
    });
  }

  private async flushAmounts(): Promise<void> {
    this.amountTimer = undefined;
    const waiting = this.amountWaiting.splice(0);
    const read = async (accounts: string[]) => {
      this.watchCalls++;
      const res = await this.call('getMultipleAccounts', [accounts, { encoding: 'jsonParsed' }]);
      return new Map(accounts.map((a, i) => [a, Number(res?.value?.[i]?.data?.parsed?.info?.tokenAmount?.uiAmount) || 0]));
    };
    // Pack whole tokens into reads of at most 100 accounts.
    const packs: (typeof waiting)[] = [];
    let size = 0;
    for (const w of waiting) {
      if (!packs.length || size + w.accounts.length > 100) {
        packs.push([]);
        size = 0;
      }
      packs.at(-1)!.push(w);
      size += w.accounts.length;
    }
    await Promise.all(
      packs.map(async (pack) => {
        try {
          const amounts = await read([...new Set(pack.flatMap((w) => w.accounts))]);
          pack.forEach((w) => w.ok(amounts));
        } catch (e) {
          if (pack.length === 1) return pack[0].fail(e);
          await Promise.all(pack.map((w) => read(w.accounts).then(w.ok, w.fail)));
        }
      }),
    );
  }

  /** Reads every watched account of a token in one call, then classifies any drops (max 3). */
  private async poll(mint: string, now: number): Promise<void> {
    const groups = this.groups.get(mint) ?? [];
    const accounts = [...new Set(groups.flatMap((g) => g.accounts))];
    if (!accounts.length) return;
    this.polledAt.set(mint, now);
    const amount = await this.readAmounts(accounts);
    let classified = 0;
    for (const g of groups) {
      const drops = addSample(g, now, g.accounts.map((a) => amount.get(a) ?? 0));
      for (const i of drops) {
        if (classified >= 3 || g.moved.has(i)) continue;
        classified++;
        if (await this.isTransfer(g.accounts[i])) g.moved.add(i);
      }
    }
  }

  /** Whether the account's latest transaction was a plain transfer (no DEX program involved). */
  private async isTransfer(account: string): Promise<boolean> {
    try {
      this.watchCalls += 2;
      const [sig] = await this.call('getSignaturesForAddress', [account, { limit: 1 }]);
      if (!sig) return false;
      const tx = await this.call('getTransaction', [sig.signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0 }]);
      const programs = (tx?.transaction?.message?.instructions ?? []).map((ix: any) => ix.programId);
      const inner = (tx?.meta?.innerInstructions ?? []).flatMap((x: any) => x.instructions.map((ix: any) => ix.programId));
      return [...programs, ...inner].every((p: string) => TRANSFER_PROGRAMS.has(p));
    } catch {
      return false;
    }
  }

  /** The cached result for a token, without fetching. */
  /** Linked top holders (same buy transaction or same distributor) from the last holder check: show-only. */
  private readonly linkedByMint = new Map<string, LinkedHolders | null>();
  linked(mint: string | undefined): LinkedHolders | null | undefined {
    return mint ? this.linkedByMint.get(mint) : undefined;
  }

  /** Who sent `account` its first tokens, when that was a plain transfer (no swap or other program). */
  private async distributorOf(signature: string, account: string, owner: string): Promise<string | undefined> {
    try {
      const tx = await this.call('getTransaction', [signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0 }]);
      const ixs = [...(tx?.transaction?.message?.instructions ?? []), ...(tx?.meta?.innerInstructions ?? []).flatMap((x: any) => x.instructions)];
      if (!ixs.every((ix: any) => TRANSFER_PROGRAMS.has(ix.programId))) return undefined;
      const t = ixs.find((ix: any) => ['transfer', 'transferChecked'].includes(ix.parsed?.type) && ix.parsed?.info?.destination === account);
      const from = t?.parsed?.info?.authority ?? t?.parsed?.info?.multisigAuthority;
      return from && from !== owner ? from : undefined;
    } catch {
      return undefined;
    }
  }

  peek(mint: string): HolderCluster | null | undefined {
    return this.done.get(mint);
  }

  /** Holder cluster for a token. `gmgn` sets the priority (and tag) of its GMGN funding call. */
  cluster(mint: string, now = Date.now(), createdAt?: number, gmgn: GmgnCallOpts & { skip?: boolean } = {}): Promise<HolderCluster | null> {
    if (createdAt) this.launch.set(mint, createdAt);
    // Without GMGN funding (a check on the Free plan) it's cached apart, so held tokens still get it.
    const key = gmgn.skip ? `${mint}:no-gmgn` : mint;
    const hit = this.cache.get(key) ?? (gmgn.skip ? this.cache.get(mint) : undefined);
    if (hit && now - hit.at < TTL_MS) return hit.value;
    const value = this.compute(mint, now, gmgn)
      .then((c) => {
        this.done.set(mint, c);
        return c;
      })
      .catch(() => {
        this.cache.delete(key);
        return null;
      });
    this.cache.set(key, { at: now, value });
    return value;
  }

  private async call(method: string, params: unknown[]): Promise<any> {
    const res = await postJson<any>(DEFAULT_RPC, { jsonrpc: '2.0', id: 1, method, params });
    if (res.error) throw new Error(`Solana RPC: ${res.error.message ?? 'error'}`);
    return res.result;
  }

  /** Top 20 holders: RugCheck's list (free, pools marked), else the RPC's largest token accounts. */
  private async topAccounts(mint: string): Promise<{ address: string; owner?: string; amount: number; pct?: number }[]> {
    try {
      const r = await getJson<any>(`https://api.rugcheck.xyz/v1/tokens/${mint}/report`);
      const pools = new Set<string>();
      for (const m of r.markets ?? []) for (const k of ['pubkey', 'liquidityA', 'liquidityB']) if (typeof m[k] === 'string') pools.add(m[k]);
      const list = (r.topHolders ?? [])
        .filter((h: any) => !pools.has(h.address) && !pools.has(h.owner))
        .map((h: any) => ({ address: h.address, owner: h.owner, amount: Number(h.uiAmount) || 0, pct: Number(h.pct) }));
      if (list.length) return list;
    } catch {
      // Fall back to the RPC.
    }
    const [largest, supply] = await Promise.all([this.call('getTokenLargestAccounts', [mint]), this.call('getTokenSupply', [mint])]);
    const total = Number(supply?.value?.uiAmount) || 0;
    const accounts = (largest?.value ?? []).map((a: any) => ({ address: a.address, amount: Number(a.uiAmount) || 0, pct: total ? ((Number(a.uiAmount) || 0) / total) * 100 : undefined }));
    const parsed = await this.call('getMultipleAccounts', [accounts.map((a: any) => a.address), { encoding: 'jsonParsed' }]);
    return accounts.map((a: any, i: number) => ({ ...a, owner: parsed?.value?.[i]?.data?.parsed?.info?.owner }));
  }

  private async compute(mint: string, now: number, gmgn: GmgnCallOpts & { skip?: boolean } = {}): Promise<HolderCluster | null> {
    const t = this.settings.thresholds();
    const accounts = await this.topAccounts(mint);
    if (!accounts.length) return null;

    // Plain wallets only: owners that are system-owned (or empty), not program accounts or burns.
    const uniq = [...new Set(accounts.map((a) => a.owner).filter((o): o is string => !!o))];
    let isWallet = (o: string) => !BURN.has(o);
    try {
      const info = await this.call('getMultipleAccounts', [uniq, { encoding: 'base64', dataSlice: { offset: 0, length: 0 } }]);
      const ok = new Map(uniq.map((o, i) => {
        const v = info?.value?.[i];
        return [o, !v || (v.owner === SYSTEM_PROGRAM && !v.executable)];
      }));
      isWallet = (o) => !BURN.has(o) && ok.get(o) !== false;
    } catch {
      // Owner types unknown: keep everything but burns (pools are already left out above).
    }

    const holders: (Holder & { account: string; firstSig?: string; firstSlot?: number; distributor?: string })[] = [];
    for (const a of accounts) {
      if (a.owner && isWallet(a.owner) && a.amount > 0 && a.pct !== undefined) holders.push({ owner: a.owner, account: a.address, amount: a.amount, pct: a.pct });
    }

    // When each of the biggest holders first got the token: the oldest signature on its token
    // account, if it has fewer than HISTORY_SIGS (a long history means it isn't a launch buy to
    // judge). A few at a time through the shared RPC gate.
    const byPct = [...holders].sort((a, b) => b.pct - a.pct).slice(0, HISTORY_HOLDERS);
    for (let i = 0; i < byPct.length; i += HISTORY_CONCURRENT) {
      await Promise.all(
        byPct.slice(i, i + HISTORY_CONCURRENT).map(async (h) => {
          try {
            const sigs: any[] = await this.call('getSignaturesForAddress', [h.account, { limit: HISTORY_SIGS }]);
            if (sigs.length && sigs.length < HISTORY_SIGS) {
              const first = sigs[sigs.length - 1];
              h.firstAt = first?.blockTime ?? undefined;
              // Linked holders (show-only): the first transaction itself, and who sent the token if it
              // was a plain transfer (a distributor) rather than a buy.
              h.firstSig = first?.signature;
              h.firstSlot = typeof first?.slot === 'number' ? first.slot : undefined;
              if (first?.signature) h.distributor = await this.distributorOf(first.signature, h.account, h.owner);
            }
          } catch {
            // Leave this holder's time unknown.
          }
        }),
      );
    }

    // Funding from GMGN, when a key is set.
    if (this.settings.keys().gmgn && !gmgn.skip) {
      try {
        const g = new Map((await this.gmgn.topHolders(mint, { priority: gmgn.priority ?? GMGN_REST, tag: gmgn.tag })).map((x) => [x.owner, x]));
        for (const h of holders) {
          const x = g.get(h.owner);
          if (x) Object.assign(h, { funder: x.funder, fundAmountSol: x.fundAmountSol, fundedAt: x.fundedAt });
        }
      } catch {
        // Funding unknown; amounts and timing still count.
      }
    }
    const cluster = detectCluster(holders, { strongWallets: t.clusterStrongWallets, strongPct: t.clusterStrongPct }) ?? null;
    this.linkedByMint.set(mint, linkedHolders(byPct) ?? null);

    // Groups for the sell-off watch. Kept from an earlier check if already watched, so its history stays.
    if (!this.groups.get(mint)?.some((g) => g.kind !== 'watched')) {
      const groups: WatchGroup[] = [];
      // Supply from any holder's amount and share, so each group can say how much it still holds.
      const ref = holders.find((h) => h.pct > 0 && h.amount > 0);
      const supply = ref ? (ref.amount / ref.pct) * 100 : undefined;
      if (cluster) {
        const m = holders.filter((h) => cluster.members.includes(h.owner));
        groups.push({ ...newGroup('cluster', mint, m.map((h) => h.account), m.map((h) => h.amount), now), supply });
      }
      const launch = this.launch.get(mint);
      if (launch) {
        const snipers = holders.filter((h) => h.firstAt !== undefined && h.firstAt * 1000 <= launch + SNIPER_WINDOW_MIN * 60_000);
        if (snipers.length >= 2) groups.push({ ...newGroup('snipers', mint, snipers.map((h) => h.account), snipers.map((h) => h.amount), now), supply });
      }
      if (groups.length) this.groups.set(mint, [...groups, ...(this.groups.get(mint) ?? []).filter((g) => g.kind === 'watched')]);
    }
    await this.discoverWatched(mint, now).catch(() => undefined);
    return cluster;
  }
}
