import { PerfService } from './perf';
import { meteoraOhlcv } from './candles.service';
import { geckoJson } from './gecko';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Assessment } from './models';
import {
  CandleLite,
  MIN_EXAMPLES,
  PosModel,
  dueCheckpoint,
  horizonsFor,
  trackByHorizon,
  Model,
  Outcome,
  Prediction,
  checkRecord,
  examples,
  entryExamples,
  PRIOR,
  scoreOutcome,
  trackRecord,
} from './learn';
import { getJson } from './http';
import { holdingId } from './cards';
import { LABEL_H, SHORT_H, TrainedModels, trainAll } from './learn-train';

const API = '/api/journal';
/** A gap this long between sightings starts a new episode for a position. */
const EPISODE_GAP_MS = 2 * 3_600_000;
/** Training labels: the 4h model (recovery) and the 15m model (volume plays). */
/** Models are trained again at most this often (new outcomes arrive every few minutes). */
export const RETRAIN_MS = 30 * 60_000;
/** Candle fetches per check for outcome scoring (one fetch covers many outcomes of a pool). */
/** Outcomes that couldn't be scored are asked for again after this long, doubling up to the max. */
const SCORE_RETRY_MS = 10 * 60_000;
const SCORE_RETRY_MAX_MS = 60 * 60_000;
const FETCH_BUDGET = 8;

export interface ModelState {
  /** Learning ignores predictions made before this (set by Reset learning). */
  since?: number;
  /** Learned weights, fitted on `examples` scored outcomes. */
  model?: Model;
  examples?: number;
  /** The short-horizon (15 minute) model, for volume plays. */
  model15?: Model;
  examples15?: number;
  /** The entry model, trained on Pool check outcomes only (see entryExamples). */
  entry?: Model;
  entryExamples?: number;
  /** Per-horizon entry models: Quick (scored at 15 min) and Hold (4h), and whether each beats the hand-set score on held-out checks. */
  entryQuick?: Model;
  entryQuickN?: number;
  entryQuickBeats?: boolean;
  entryHold?: Model;
  entryHoldN?: number;
  entryHoldBeats?: boolean;
  trainedAt?: number;
}

/** Where the journal lives: the local journal server, or this browser's IndexedDB as a fallback. */
interface Store {
  name: 'server' | 'browser';
  all(): Promise<{ predictions: Prediction[]; outcomes: Outcome[]; model: ModelState }>;
  add(kind: 'predictions' | 'outcomes', rows: object[]): Promise<void>;
  saveModel(m: ModelState): Promise<void>;
}

const server: Store = {
  name: 'server',
  async all() {
    const [predictions, outcomes, model] = await Promise.all([
      getJson<Prediction[]>(`${location.origin}${API}/predictions`),
      getJson<Outcome[]>(`${location.origin}${API}/outcomes`),
      getJson<ModelState>(`${location.origin}${API}/model`),
    ]);
    return { predictions, outcomes, model };
  },
  async add(kind, rows) {
    const res = await fetch(`${API}/${kind}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(rows) });
    if (!res.ok) throw new Error(`journal answered ${res.status}`);
  },
  async saveModel(m) {
    const res = await fetch(`${API}/model`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(m) });
    if (!res.ok) throw new Error(`journal answered ${res.status}`);
  },
};

function idb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('lp-close-advisor-journal', 1);
    req.onupgradeneeded = () => {
      for (const s of ['predictions', 'outcomes', 'model']) req.result.createObjectStore(s, { autoIncrement: true });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function idbAll<T>(db: IDBDatabase, store: string): Promise<T[]> {
  return new Promise((resolve, reject) => {
    const r = db.transaction(store).objectStore(store).getAll();
    r.onsuccess = () => resolve(r.result as T[]);
    r.onerror = () => reject(r.error);
  });
}

const browser: Store = {
  name: 'browser',
  async all() {
    const db = await idb();
    const [predictions, outcomes, models] = await Promise.all([
      idbAll<Prediction>(db, 'predictions'),
      idbAll<Outcome>(db, 'outcomes'),
      idbAll<ModelState>(db, 'model'),
    ]);
    return { predictions, outcomes, model: models.at(-1) ?? {} };
  },
  async add(kind, rows) {
    const db = await idb();
    const tx = db.transaction(kind, 'readwrite');
    for (const r of rows) tx.objectStore(kind).add(r);
    await new Promise((res, rej) => ((tx.oncomplete = res), (tx.onerror = rej)));
  },
  async saveModel(m) {
    const db = await idb();
    const tx = db.transaction('model', 'readwrite');
    tx.objectStore('model').clear();
    tx.objectStore('model').add(m);
    await new Promise((res, rej) => ((tx.oncomplete = res), (tx.onerror = rej)));
  },
};

/**
 * Candles covering [from, to] for outcome scoring. Meteora's 5m candles first (generous rate limit,
 * prices in the quote token, which suits SOL-quoted LPs), then GeckoTerminal 1m in USD.
 */
async function outcomeCandles(pool: string, from: number, to: number, tf: '5m' | '30m' = '5m'): Promise<CandleLite[]> {
  try {
    const res = await meteoraOhlcv(pool, tf, from, to + 60);
    const list: CandleLite[] = (res.data ?? []).map((c: any) => ({ t: Number(c.timestamp), low: Number(c.low), close: Number(c.close), volume: Number(c.volume) || 0 }));
    if (list.length) return list;
  } catch {
    // Fall through to GeckoTerminal.
  }
  if (to - from > 16 * 3600) return [];
  const limit = Math.ceil((to - from) / 60) + 5;
  const res = await geckoJson<any>(`https://api.geckoterminal.com/api/v2/networks/solana/pools/${pool}/ohlcv/minute?aggregate=1&before_timestamp=${to + 60}&limit=${limit}&currency=usd`);
  return (res.data?.attributes?.ohlcv_list ?? []).map(([t, , , l, c, v]: number[]) => ({ t, low: l, close: c, volume: v || 0 }));
}

/** What a Pool check adds to its journal row. */
export interface CheckRecordInput {
  call: string;
  calls?: { quick: string; hold: string };
  reasons?: string[];
  plan?: import('./poolcheck').CheckPlan;
  pos?: PosModel;
  snapshot?: import('./check-log').SavedResult;
  /** Whether GMGN data was in the check: ok, missing, skipped (already Skip) or off (no key). */
  gmgn?: 'ok' | 'missing' | 'skipped' | 'off';
  /** How the fee rate was set: 'base-floor' = never below the pool's base fee (from 1 Nov 2026). */
  feeRule?: 'base-floor';
}

/**
 * Prediction journal and learning loop: records each recovery outlook, scores what happened 1h
 * and 4h later from candles, and refits the outlook weights from those outcomes.
 */
@Injectable({ providedIn: 'root' })
export class JournalService {
  private readonly perf = inject(PerfService);
  private store?: Store;
  /** When each unscored (prediction, horizon) may be asked for again, and the last wait. */
  private readonly scoreRetry = new Map<string, { at: number; wait: number }>();
  readonly where = signal<'server' | 'browser' | 'unavailable'>('unavailable');
  readonly predictions = signal<Prediction[]>([]);
  readonly outcomes = signal<Outcome[]>([]);
  readonly state = signal<ModelState>({});
  readonly error = signal('');

  /** Learned model, only once enough outcomes are scored. */
  readonly activeModel = computed(() => {
    const s = this.state();
    return s.model && (s.examples ?? 0) >= MIN_EXAMPLES ? s.model : undefined;
  });
  readonly activeModel15 = computed(() => {
    const s = this.state();
    return s.model15 && (s.examples15 ?? 0) >= MIN_EXAMPLES ? s.model15 : undefined;
  });
  /** The entry model for Pool checks: always scored, used in the verdict once it has enough outcomes. */
  readonly entryModel = computed(() => {
    const s = this.state();
    return { model: s.entry ?? PRIOR, active: !!s.entry && (s.entryExamples ?? 0) >= MIN_EXAMPLES };
  });
  /** Quick and Hold entry models: always scored, averaged in only with 30+ outcomes and a held-out win over the hand-set score. */
  readonly entryModels = computed(() => {
    const s = this.state();
    return {
      quick: { model: s.entryQuick ?? PRIOR, n: s.entryQuickN ?? 0, active: (s.entryQuickN ?? 0) >= MIN_EXAMPLES && !!s.entryQuickBeats },
      hold: { model: s.entryHold ?? PRIOR, n: s.entryHoldN ?? 0, active: (s.entryHoldN ?? 0) >= MIN_EXAMPLES && !!s.entryHoldBeats },
    };
  });
  readonly entryCount = computed(() => entryExamples(this.predictions(), this.outcomes(), this.state().since ?? 0).length);
  readonly scoredCount = computed(() => {
    const since = this.state().since ?? 0;
    return examples(this.predictions(), this.outcomes(), LABEL_H, since).length;
  });
  readonly scoredCount15 = computed(() => {
    const since = this.state().since ?? 0;
    return examples(this.predictions(), this.outcomes(), SHORT_H, since).length;
  });
  /** Recovery rate per outlook at 15m / 1h / 4h / 8h / 24h. */
  readonly byHorizon = computed(() => {
    const since = this.state().since ?? 0;
    return trackByHorizon(this.predictions().filter((p) => p.t >= since && p.kind !== 'check'), this.outcomes());
  });
  readonly record = computed(() => {
    const since = this.state().since ?? 0;
    const preds = this.predictions().filter((p) => p.t >= since && p.kind !== 'check');
    return trackRecord(preds, this.outcomes());
  });
  readonly checks = computed(() => checkRecord(this.predictions(), this.outcomes()));
  readonly checkCount = computed(() => this.predictions().filter((p) => p.kind === 'check').length);
  /** Pool checks, newest first. */
  /** Row counts in the freeze log's memory samples (the journal is the biggest thing kept in memory). */
  private readonly sized = (this.perf.size('predictions', () => this.predictions().length), this.perf.size('outcomes', () => this.outcomes().length));
  readonly checkRows = computed(() => this.perf.measure('journal checks', () => this.predictions().filter((p) => p.kind === 'check').sort((a, b) => b.t - a.t)));

  private loaded?: Promise<void>;
  /** One recording / scoring pass at a time, so overlapping checks can't write the same row twice. */
  private busy = Promise.resolve();
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.busy.then(fn, fn);
    this.busy = run.then(() => undefined, () => undefined);
    return run;
  }

  load(): Promise<void> {
    this.loaded ??= (async () => {
      for (const s of [server, browser]) {
        try {
          const data = await s.all();
          this.store = s;
          this.where.set(s.name);
          this.predictions.set(data.predictions);
          this.outcomes.set(data.outcomes);
          this.state.set(data.model ?? {});
          // Backfill: train the entry model from checks scored before it existed.
          if ((data.model?.entryExamples === undefined || data.model?.entryHoldN === undefined) && entryExamples(data.predictions, data.outcomes).length) await this.retrain(Date.now(), true);
          return;
        } catch {
          // Try the next store.
        }
      }
    })();
    return this.loaded;
  }

  /**
   * Journals full signal snapshots. A position seen for the first time (or after a 2h gap) starts an
   * episode: that first row is scored at every checkpoint, back-filled from candles if the app was
   * closed. While the app is open, a fresh snapshot is also recorded at each checkpoint it is near,
   * and those are scored at 15m / 1h / 4h / 8h / 24h as training rows. A Pool check is an episode
   * start of its own.
   */
  recordPredictions(assessments: Assessment[], now: number, check?: CheckRecordInput, models?: Map<string, PosModel>): Promise<void> {
    return this.serial(() => this.recordNow(assessments, now, check, models));
  }

  private async recordNow(assessments: Assessment[], now: number, check?: CheckRecordInput, models?: Map<string, PosModel>): Promise<void> {
    await this.load();
    if (!this.store) return;
    const byKey = new Map<string, Prediction[]>();
    for (const p of this.predictions()) {
      const list = byKey.get(p.key) ?? [];
      list.push(p);
      byKey.set(p.key, list);
    }
    const rows: Prediction[] = [];
    for (const a of assessments) {
      const o = a.outlook;
      if (!o) continue;
      const h = a.holding;
      const key = holdingId(h);
      let episodeStart = true;
      let checkpoint: number | undefined;
      if (!check) {
        const prior = (byKey.get(key) ?? []).sort((x, y) => x.t - y.t);
        const last = prior.at(-1);
        if (last && now - last.t < EPISODE_GAP_MS) {
          // Same episode: find its start, then record only if a checkpoint is due now.
          let i = prior.length - 1;
          while (i > 0 && !prior[i].episodeStart && prior[i].t - prior[i - 1].t < EPISODE_GAP_MS) i--;
          const start = prior[i];
          const recorded = new Set(prior.slice(i).map((p) => p.checkpoint).filter((c): c is number => c !== undefined));
          checkpoint = dueCheckpoint(start.t, now, recorded);
          if (checkpoint === undefined) continue;
          episodeStart = false;
        }
      }
      const token = [h.tokenXMint, h.tokenYMint].find((m) => a.risks.some((r) => r.mint === m));
      rows.push({
        id: `${key}:${now}`,
        kind: check ? 'check' : 'position',
        episodeStart: episodeStart || undefined,
        checkpoint,
        t: now,
        key,
        pool: h.poolAddress,
        symbol: `${h.tokenX}-${h.tokenY}`,
        mint: token,
        inRange: h.positionsOutOfRange.length < h.positions.length,
        rangeSide: h.rangeSide,
        label: o.label,
        handScore: o.handScore,
        learnedScore: o.learnedScore,
        entryScore: o.entryScore,
        model: o.scoreFrom === 'hand+entry' ? 'entry' : o.learnedScore !== undefined ? 'learned' : 'hand',
        features: o.features,
        price: a.pace?.candles.at(-1)?.close,
        verdict: check ? check.call : a.verdict,
        plan: check?.plan,
        calls: check?.calls,
        reasons: check?.reasons,
        snapshot: check?.snapshot,
        gmgn: check?.gmgn,
        feeRule: check?.feeRule,
        pos: check ? check.pos : models?.get(key),
      });
    }
    if (!rows.length) return;
    try {
      await this.store.add('predictions', rows);
      this.predictions.update((p) => [...p, ...rows]);
    } catch (e: any) {
      this.error.set(`Could not save predictions: ${e?.message ?? e}`);
    }
  }

  /**
   * Scores every due (prediction, horizon) from historical candles, so checkpoints passed while the
   * app was closed are back-filled on the next run rather than dropped. Candles are fetched once per
   * pool and span: Meteora 5m candles for spans up to 6h, 30m candles up to 48h.
   */
  scoreDue(live: Assessment[], now: number, recoverPct: number): Promise<void> {
    return this.serial(() => this.scoreNow(live, now, recoverPct));
  }

  private async scoreNow(live: Assessment[], now: number, recoverPct: number): Promise<void> {
    await this.load();
    if (!this.store) return;
    const done = new Set(this.outcomes().map((o) => `${o.id}|${o.h}`));
    const due = this.predictions()
      .flatMap((p) => horizonsFor(p).map((h) => ({ p, h })))
      .filter(({ p, h }) => now >= p.t + h * 60_000 + 60_000 && !done.has(`${p.id}|${h}`))
      // Old candles may no longer be served; stop retrying two days past the horizon.
      .filter(({ p, h }) => now - (p.t + h * 60_000) < 48 * 3_600_000)
      // Not scorable last time (no candles yet, a dead pool): wait before asking again.
      .filter(({ p, h }) => now >= (this.scoreRetry.get(`${p.id}|${h}`)?.at ?? 0));
    if (!due.length) return;
    // Group by pool and candle size; each group becomes one fetch covering all of its windows.
    const groups = new Map<string, { pool: string; tf: '5m' | '30m'; from: number; to: number; items: typeof due }>();
    for (const d of due) {
      const from = Math.floor(d.p.t / 1000) - 1800;
      const to = Math.floor(d.p.t / 1000) + d.h * 60;
      const tf = to - from <= 6 * 3600 ? '5m' : '30m';
      // Keep each group's span inside the candle size's limit (6h for 5m, 48h for 30m).
      const limit = tf === '5m' ? 6 * 3600 : 47 * 3600;
      let key: string;
      for (let n = 0; ; n++) {
        key = `${d.p.pool}|${tf}|${n}`;
        const g = groups.get(key);
        if (!g || (Math.max(g.to, to) - Math.min(g.from, from) <= limit)) break;
      }
      const g = groups.get(key) ?? { pool: d.p.pool, tf, from, to, items: [] as typeof due };
      g.from = Math.min(g.from, from);
      g.to = Math.max(g.to, to);
      g.items.push(d);
      groups.set(key, g);
    }
    const rows: Outcome[] = [];
    for (const g of [...groups.values()].sort((a, b) => a.from - b.from).slice(0, FETCH_BUDGET)) {
      let candles: CandleLite[];
      const scored = rows.length;
      const backOff = (items: typeof due) => {
        for (const { p, h } of items) {
          const k = `${p.id}|${h}`;
          const wait = Math.min(SCORE_RETRY_MAX_MS, (this.scoreRetry.get(k)?.wait ?? SCORE_RETRY_MS / 2) * 2);
          this.scoreRetry.set(k, { at: now + wait, wait });
        }
      };
      try {
        candles = await outcomeCandles(g.pool, g.from, g.to, g.tf);
      } catch {
        backOff(g.items); // Rate limited or no data: try again later.
        continue;
      }
      for (const { p, h } of g.items) {
        const t1 = Math.floor(p.t / 1000) + h * 60;
        // Range, presence and value are only known when scoring live, close to the horizon.
        const fresh = p.kind !== 'check' && now - t1 * 1000 < 15 * 60_000;
        const holding = live.find((a) => holdingId(a.holding) === p.key)?.holding;
        const out = scoreOutcome(p, h, candles, {
          recoverPct,
          now,
          resSec: g.tf === '5m' ? 300 : 1800,
          inRangeAtEnd: fresh && holding ? holding.positionsOutOfRange.length < holding.positions.length : undefined,
          gone: fresh ? !holding : undefined,
          valueUsd: fresh && holding ? holding.balancesUsd : undefined,
          pnlUsd: fresh && holding?.pnlReliable ? holding.pnlUsd : undefined,
          pos: p.pos,
        });
        if (out) rows.push(out);
      }
      // Items this group's candles couldn't score yet back off (10 min, doubling to an hour).
      const got = new Set(rows.slice(scored).map((o) => `${o.id}|${o.h}`));
      backOff(g.items.filter(({ p, h }) => !got.has(`${p.id}|${h}`)));
    }
    if (rows.length) {
      try {
        await this.store.add('outcomes', rows);
        this.outcomes.update((o) => [...o, ...rows]);
      } catch (e: any) {
        this.error.set(`Could not save outcomes: ${e?.message ?? e}`);
      }
      await this.retrain(now);
    }
  }

  /**
   * Trains every learned model again (learn-train.ts), in a background worker so the page doesn't
   * freeze (it took about 7.5 s on the main thread). At most every RETRAIN_MS: a few new outcomes
   * barely move the models. `force` (the first load, Reset learning) skips the wait.
   */
  private async retrain(now: number, force = false): Promise<void> {
    const s = this.state();
    if (this.training || (!force && s.trainedAt && now - s.trainedAt < RETRAIN_MS)) return;
    this.training = true;
    try {
      const models = await this.trainOffThread(this.predictions(), this.outcomes(), s.since ?? 0, now);
      // Reset learning while it trained: drop the result.
      if ((this.state().since ?? 0) !== (s.since ?? 0)) return;
      const next: ModelState = { ...this.state(), ...models };
      this.state.set(next);
      await this.store?.saveModel(next).catch(() => undefined);
    } finally {
      this.training = false;
    }
  }

  private training = false;

  /** trainAll in a worker; on the main thread only where workers aren't available (tests, old browsers). */
  private trainOffThread(predictions: Prediction[], outcomes: Outcome[], since: number, now: number): Promise<TrainedModels> {
    if (typeof Worker === 'undefined' || this.noWorker) return Promise.resolve(trainAll(predictions, outcomes, since, now));
    return new Promise((ok) => {
      const w = new Worker(new URL('./learn.worker', import.meta.url), { type: 'module' });
      const done = (m: TrainedModels | undefined) => {
        w.terminate();
        ok(m ?? trainAll(predictions, outcomes, since, now));
      };
      w.onmessage = ({ data }) => done(data?.ok ? data.models : undefined);
      w.onerror = () => {
        this.noWorker = true;
        done(undefined);
      };
      w.postMessage({ predictions, outcomes, since, now });
    });
  }
  /** Set when the worker can't start: train on the main thread from then on. */
  noWorker = false;

  /** Forgets the learned weights and learns again from predictions made from now on. */
  async resetLearning(now: number): Promise<void> {
    const next: ModelState = { since: now };
    this.state.set(next);
    await this.store?.saveModel(next).catch(() => undefined);
  }

  /** The whole journal as JSON, for the Export button. */
  exportJson(): string {
    return JSON.stringify({ predictions: this.predictions(), outcomes: this.outcomes(), model: this.state() }, null, 2);
  }
}
