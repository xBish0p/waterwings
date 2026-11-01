/**
 * Learning for the recovery outlook. Pure functions only: feature encoding, an L2-regularised
 * logistic regression that starts from (and is pulled towards) the hand-set weights, outcome
 * scoring from candles, and calibration stats for the Track record panel.
 */

/** Feature order. Each feature is roughly in [-1, 1]; 0 means no information. */
export const FEATURES = [
  'trend1h',
  'trend3h',
  'higherLow',
  'last30m',
  'retraced',
  'buySell1h',
  'buySell6h',
  'netBuyers1h',
  'holders1h',
  'holders6h',
  'seriousRisk',
  'inRange',
  'trending',
  'smartMoney',
  'athDistance',
  'fibRetrace',
  'fibHold',
  'ageInPool',
  'accumulation',
  'established',
  'mcapSize',
  'tokenAge',
  'paceVsNormal',
  'marketNow',
  'clusterPct',
  'clusterStrong',
  'groupSold10m',
  'watchedFlow',
] as const;
export type FeatureName = (typeof FEATURES)[number];
export type Features = Record<FeatureName, number>;

export const FEATURE_LABELS: Record<FeatureName, string> = {
  trend1h: 'Price trend 1h',
  trend3h: 'Price trend 3h',
  higherLow: 'Higher low',
  last30m: 'Last 30m',
  retraced: 'Fall won back',
  buySell1h: 'Buy/sell 1h',
  buySell6h: 'Buy/sell 6h',
  netBuyers1h: 'Net buyers 1h',
  holders1h: 'Holders 1h',
  holders6h: 'Holders 6h',
  seriousRisk: 'Token risk',
  inRange: 'In range',
  trending: 'Trending',
  smartMoney: 'Smart money',
  athDistance: 'Near ATH',
  fibRetrace: 'Fib retrace (ATH leg)',
  fibHold: 'Held / rejected a Fib level',
  ageInPool: 'Time in position',
  accumulation: 'Accumulation',
  established: 'Established token',
  mcapSize: 'Market cap size',
  tokenAge: 'Token age',
  paceVsNormal: 'Volume vs normal for the hour',
  marketNow: 'Market volume vs normal',
  clusterPct: 'Holder cluster share',
  clusterStrong: 'Strong holder cluster',
  groupSold10m: 'Cluster / sniper selling (10m)',
  watchedFlow: 'Watched wallets net flow (30m)',
};

export interface Model {
  bias: number;
  weights: Features;
}

/**
 * Hand-set prior, matching the point weights in recovery.ts: a signal worth 10 points there is
 * worth 0.4 here (a full-strength signal moves the probability about as far as 10 points of score).
 */
export const PRIOR: Model = {
  bias: 0,
  weights: {
    trend1h: 0.4,
    trend3h: 0.32,
    higherLow: 0.48,
    last30m: 0.24,
    retraced: 0.32,
    buySell1h: 0.32,
    buySell6h: 0.2,
    netBuyers1h: 0.16,
    holders1h: 0.24,
    holders6h: 0.32,
    seriousRisk: -1,
    inRange: 0,
    // New inputs start modest; learning decides whether they matter.
    trending: 0.12,
    smartMoney: 0.24,
    // Unproven signals start small; the track record decides.
    athDistance: 0.05,
    fibRetrace: 0.05,
    fibHold: 0.1,
    ageInPool: 0.05,
    // New inputs: accumulation starts moderate (it's a positive by design), size/age neutral-small.
    accumulation: 0.32,
    established: 0.05,
    mcapSize: 0.05,
    tokenAge: 0.05,
    // Time-of-day inputs (rhythm.ts): small until the track record says otherwise.
    paceVsNormal: 0.1,
    marketNow: 0.05,
    // Clusters can dump together: negative from the start.
    clusterPct: -0.2,
    clusterStrong: -0.4,
    // A group dumping is the strongest warning of the three.
    groupSold10m: -0.6,
    // Watched wallets (KOLs, smart money) buying is a mild positive, selling a mild negative.
    watchedFlow: 0.2,
  },
};

export interface FeatureInputs {
  trend60?: number;
  trend180?: number;
  higherLow?: boolean;
  return30?: number;
  drawdownPct?: number;
  retraced?: number;
  buySell1h?: number;
  buySell6h?: number;
  netBuyers1h?: number;
  holders1h?: number;
  holders6h?: number;
  seriousRisk: boolean;
  inRange: boolean;
  /** 1h trending rank, 1 = hottest; undefined when not listed. */
  trendRank?: number;
  smartWallets?: number;
  /** Price / ATH (0-1). */
  athDistance?: number;
  /** Share of the ATH leg's fall won back. */
  fibRetrace?: number;
  /** +1 held a Fib level, -1 rejected at one, 0 neither. */
  fibHold?: number;
  /** Minutes in the position (HawkFi: since the run of rebalanced positions began). */
  ageMin?: number;
  accumulation?: boolean;
  established?: boolean;
  mcapUsd?: number;
  tokenAgeDays?: number;
  paceVsNormal?: number;
  marketNow?: number;
  clusterPct?: number;
  clusterStrong?: boolean;
  groupSold10m?: number;
  watchedFlow?: number;
}

const t = (x: number | undefined, scale: number) => (x === undefined || !Number.isFinite(x) ? 0 : Math.tanh(x / scale));

export function featurize(i: FeatureInputs): Features {
  return {
    trend1h: t(i.trend60, 10),
    trend3h: t(i.trend180, 5),
    higherLow: i.higherLow === undefined ? 0 : i.higherLow ? 1 : -1,
    last30m: t(i.return30, 10),
    // Only meaningful after a real drop; 20% won back is neutral.
    retraced: i.drawdownPct !== undefined && i.drawdownPct < -15 && i.retraced !== undefined ? t(i.retraced - 0.2, 0.2) : 0,
    buySell1h: i.buySell1h && i.buySell1h > 0 ? t(Math.log(i.buySell1h), 0.3) : 0,
    buySell6h: i.buySell6h && i.buySell6h > 0 ? t(Math.log(i.buySell6h), 0.3) : 0,
    netBuyers1h: t(i.netBuyers1h, 50),
    holders1h: t(i.holders1h, 0.5),
    holders6h: t(i.holders6h, 1.5),
    seriousRisk: i.seriousRisk ? 1 : 0,
    inRange: i.inRange ? 1 : 0,
    // Listed = 0.5..1 by rank (top of a 100 list = 1); not listed or unknown = 0.
    trending: i.trendRank === undefined ? 0 : 0.5 + 0.5 * Math.max(0, 1 - (i.trendRank - 1) / 100),
    smartMoney: t(i.smartWallets, 3),
    athDistance: i.athDistance === undefined ? 0 : Math.max(-1, Math.min(1, 2 * i.athDistance - 1)),
    fibRetrace: i.fibRetrace === undefined ? 0 : Math.max(-1, Math.min(1, 2 * i.fibRetrace - 1)),
    fibHold: i.fibHold ?? 0,
    // 0 = just opened, about 0.5 after 1h, about 0.96 after 4h.
    ageInPool: i.ageMin === undefined ? 0 : Math.tanh(i.ageMin / 120),
    accumulation: i.accumulation ? 1 : 0,
    established: i.established ? 1 : 0,
    // $1M market cap = 0; $30M about +0.75; $100K about -0.58.
    mcapSize: i.mcapUsd ? Math.tanh((Math.log10(i.mcapUsd) - 6) / 1.5) : 0,
    // 0 at launch, about 0.76 after a week.
    tokenAge: i.tokenAgeDays === undefined ? 0 : Math.tanh(i.tokenAgeDays / 7),
    // log ratios: 2× normal about +0.6, half of normal about -0.6.
    paceVsNormal: i.paceVsNormal && i.paceVsNormal > 0 ? t(Math.log(i.paceVsNormal), 1) : 0,
    marketNow: i.marketNow && i.marketNow > 0 ? t(Math.log(i.marketNow), 1) : 0,
    // 15% of supply in a cluster about 0.76.
    clusterPct: t(i.clusterPct, 15),
    clusterStrong: i.clusterStrong ? 1 : 0,
    // 10% of the group's holding sold in 10 minutes about 0.76.
    groupSold10m: t(i.groupSold10m, 10),
    // 1% of supply bought by watched wallets in 30 minutes about +0.76.
    watchedFlow: t(i.watchedFlow, 1),
  };
}

const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));

export function predict(m: Model, x: Features): number {
  return sigmoid(m.bias + FEATURES.reduce((s, f) => s + m.weights[f] * (x[f] ?? 0), 0));
}

export interface Example {
  x: Features;
  /** 1 = recovered, 0 = did not. */
  y: 0 | 1;
}

/**
 * Logistic regression by gradient descent, starting at the prior and penalising distance from it
 * (L2 towards the prior), so few examples barely move it and many examples can.
 */
export function train(examples: Example[], prior: Model = PRIOR, opts = { lr: 0.1, l2: 0.05, epochs: 300 }): Model {
  const w: Features = { ...prior.weights };
  let b = prior.bias;
  const n = examples.length;
  if (!n) return { bias: b, weights: w };
  for (let e = 0; e < opts.epochs; e++) {
    const g: Record<string, number> = Object.fromEntries(FEATURES.map((f) => [f, 0]));
    let gb = 0;
    for (const ex of examples) {
      const err = predict({ bias: b, weights: w }, ex.x) - ex.y;
      gb += err;
      for (const f of FEATURES) g[f] += err * (ex.x[f] ?? 0);
    }
    b -= opts.lr * (gb / n + opts.l2 * (b - prior.bias));
    for (const f of FEATURES) w[f] -= opts.lr * (g[f] / n + opts.l2 * (w[f] - prior.weights[f]));
  }
  return { bias: b, weights: w };
}

/** Minimum scored outcomes before learned weights are used. */
export const MIN_EXAMPLES = 30;

// ---- Journal records -------------------------------------------------------------------------

export type OutlookLabel = 'Likely' | 'Uncertain' | 'Unlikely';

export interface Prediction {
  id: string;
  /**
   * First sighting of this position (or a Pool check): its outcomes are scored at every checkpoint
   * (5, 10, 15, 30 min, every 30 min to 8h, hourly 9h-32h), back-filled from candles if missed.
   */
  episodeStart?: boolean;
  /** Minutes after the episode start at which this live snapshot was taken. */
  checkpoint?: number;
  /** Pool checks: what was planned (size, bins, shape, TP/SL, shares), for replay and re-checks. */
  plan?: import('./poolcheck').CheckPlan;
  /** The position's bins at snapshot time, so outcomes can include fees (see netResult). */
  pos?: PosModel;
  /** A held position, or a pre-entry Pool check (kept apart in the track record and training). */
  kind?: 'position' | 'check';
  /** Prediction time, epoch ms. */
  t: number;
  /** wallet:pool, stable across HawkFi rebalances. */
  key: string;
  pool: string;
  symbol: string;
  mint?: string;
  inRange: boolean;
  rangeSide?: 'below' | 'above';
  label: OutlookLabel;
  /** Hand-set score, 0-100. */
  handScore: number;
  /** Learned probability × 100, when a learned model was active. */
  learnedScore?: number;
  /** Which model decided the label ('entry': hand-set blended with the entry model, Pool checks). */
  model: 'hand' | 'learned' | 'entry';
  /** Pool checks: the entry model's score, shown while it learns and blended once active. */
  entryScore?: number;
  /** Pool checks: the Quick (20 min) and Hold (1-4h) calls, and the reasons shown. */
  calls?: { quick: string; hold: string };
  reasons?: string[];
  /** Pool checks since the check log: a compact copy of the result as shown (check-log.ts). */
  snapshot?: import('./check-log').SavedResult;
  /** Pool checks: whether GMGN data was in it (ok / missing / skipped / off). */
  gmgn?: 'ok' | 'missing' | 'skipped' | 'off';
  /** Fee rate rule: 'base-floor' = never below the pool's base fee (Pool checks from 1 Nov 2026; earlier ones could use less). */
  feeRule?: 'base-floor';
  features: Features;
  price?: number;
  verdict: string;
}

export interface Outcome {
  id: string;
  /** Horizon in minutes (60 or 240). */
  h: number;
  /** When it was scored, epoch ms. */
  scoredAt: number;
  /** Price return over the horizon, %. */
  returnPct: number;
  /** Worst point within the horizon vs the start price, %. */
  maxDrawdownPct: number;
  /** Volume in the last 30 minutes of the horizon vs the 30 minutes before the prediction. */
  volumeRatio?: number;
  /** Back in range when scored (only known when scored live, close to the horizon). */
  inRangeAtEnd?: boolean;
  /** Position no longer in the wallet when scored (closed by hand or by a HawkFi TP/SL). */
  gone?: boolean;
  /** Position value and PnL when scored live (PnL only where reliable, so not for HawkFi). */
  valueUsd?: number;
  pnlUsd?: number;
  /** Fee-inclusive result since the snapshot: fees earned, and net = fees + value change (SOL, %). */
  feesSol?: number;
  netSol?: number;
  netPct?: number;
  /** Whether "recovered" was judged on the net result or on price alone. */
  basis?: 'net' | 'price';
  /** Price-only verdict, kept for comparison. */
  priceRecovered?: boolean;
  recovered: boolean;
}

export interface CandleLite {
  t: number;
  close?: number;
  low?: number;
  volume: number;
}

/**
 * Scores one prediction from 1m candles covering [t - 30m, t + h]. Returns undefined when the
 * candles don't cover the start and end.
 */
export function scoreOutcome(
  p: Prediction,
  h: number,
  candles: CandleLite[],
  opts: { recoverPct: number; inRangeAtEnd?: boolean; gone?: boolean; now: number; resSec?: number; valueUsd?: number; pnlUsd?: number; pos?: PosModel },
): Outcome | undefined {
  const t0 = p.t / 1000;
  const t1 = t0 + h * 60;
  // Candles must bracket the start and end to within one candle (min 5 minutes).
  const tol = Math.max(300, opts.resSec ?? 60);
  const priced = candles.filter((c) => c.close && c.close > 0).sort((a, b) => a.t - b.t);
  const start = priced.find((c) => c.t >= t0 - tol);
  const end = [...priced].reverse().find((c) => c.t <= t1);
  if (!start || !end || end.t < t1 - tol || start.t > t0 + tol || end.t <= start.t) return undefined;
  const within = priced.filter((c) => c.t >= start.t && c.t <= end.t);
  const worst = Math.min(...within.map((c) => c.low ?? c.close!));
  const returnPct = (end.close! / start.close! - 1) * 100;
  const vol = (a: number, b: number) => candles.filter((c) => c.t >= a && c.t < b).reduce((s, c) => s + c.volume, 0);
  const before = vol(t0 - 1800, t0);
  const after = vol(t1 - 1800, t1);
  const priceRecovered = returnPct >= opts.recoverPct || opts.inRangeAtEnd === true;
  const net = opts.pos ? netResult(opts.pos, within.map((c) => ({ close: c.close!, volume: c.volume }))) : undefined;
  return {
    id: p.id,
    h,
    scoredAt: opts.now,
    returnPct,
    maxDrawdownPct: (worst / start.close! - 1) * 100,
    volumeRatio: before > 0 ? after / before : undefined,
    inRangeAtEnd: opts.inRangeAtEnd,
    gone: opts.gone,
    valueUsd: opts.valueUsd,
    pnlUsd: opts.pnlUsd,
    feesSol: net?.feesSol,
    netSol: net?.netSol,
    netPct: net?.netPct,
    basis: net ? 'net' : 'price',
    priceRecovered,
    // Judged on fees minus value change when the position's bins are known, else on price.
    recovered: net ? net.netPct >= opts.recoverPct : priceRecovered,
  };
}

/**
 * Entry model training set: Pool checks only, labelled by the fee-inclusive result of the planned
 * position (net > 0), at 24h when scored, else at 4h. Checks without a 4h outcome are left out.
 */
export function entryExamples(preds: Prediction[], outcomes: Outcome[], since = 0): Example[] {
  const at = (h: number) => new Map(outcomes.filter((o) => o.h === h).map((o) => [o.id, o]));
  const h24 = at(1440);
  const h4 = at(240);
  const won = (o: Outcome) => (o.basis === 'net' && o.netPct !== undefined ? o.netPct > 0 : o.returnPct > 0);
  return preds
    .filter((p) => p.kind === 'check' && p.t >= since && (h24.has(p.id) || h4.has(p.id)))
    .map((p) => ({ x: p.features, y: won(h24.get(p.id) ?? h4.get(p.id)!) ? 1 : 0 }));
}

/**
 * Entry model training set for one horizon: Pool checks with a scored outcome at `h` minutes,
 * labelled by the fee-inclusive net result (> 0), with the hand-set score kept for comparison.
 */
export function entryExamplesAt(preds: Prediction[], outcomes: Outcome[], h: number, since = 0): (Example & { hand: number; t: number })[] {
  const at = new Map(outcomes.filter((o) => o.h === h).map((o) => [o.id, o]));
  const won = (o: Outcome) => (o.basis === 'net' && o.netPct !== undefined ? o.netPct > 0 : o.returnPct > 0);
  return preds
    .filter((p) => p.kind === 'check' && p.t >= since && at.has(p.id))
    .sort((a, b) => a.t - b.t)
    .map((p) => ({ x: p.features, y: won(at.get(p.id)!) ? 1 : 0, hand: p.handScore, t: p.t }));
}

/**
 * Whether a model trained on the older 70% of examples beats the hand-set score on the newest 30%
 * (Brier score, lower is better). Needs at least 10 held-out examples.
 */
export function beatsHand(ex: (Example & { hand: number })[]): { beats: boolean; model?: number; hand?: number; n: number } {
  const cut = Math.floor(ex.length * 0.7);
  const test = ex.slice(cut);
  if (test.length < 10) return { beats: false, n: test.length };
  const m = train(ex.slice(0, cut));
  const brier = (f: (e: Example & { hand: number }) => number) => test.reduce((s, e) => s + (f(e) - e.y) ** 2, 0) / test.length;
  const model = brier((e) => predict(m, e.x));
  const hand = brier((e) => e.hand / 100);
  return { beats: model < hand, model, hand, n: test.length };
}

/** Training set: predictions with a scored outcome at `h` minutes. */
export function examples(preds: Prediction[], outcomes: Outcome[], h: number, since = 0): Example[] {
  const byId = new Map(outcomes.filter((o) => o.h === h).map((o) => [o.id, o]));
  return preds
    .filter((p) => p.kind !== 'check' && p.t >= since && byId.has(p.id))
    .map((p) => ({ x: p.features, y: byId.get(p.id)!.recovered ? 1 : 0 }));
}

// ---- Track record --------------------------------------------------------------------------

export interface BucketStats {
  label: OutlookLabel;
  count1h: number;
  recovered1h: number;
  count4h: number;
  recovered4h: number;
}

export interface TrackRecord {
  buckets: BucketStats[];
  /** Mean squared error of the predicted probability vs the 4h outcome (0 = perfect, 0.25 = coin flip). */
  brier4h?: number;
  /** Close verdicts scored at 1h, and how many saw price fall further (a correct call). */
  closeCalls: number;
  closeCorrect: number;
  scored4h: number;
}

export function trackRecord(preds: Prediction[], outcomes: Outcome[]): TrackRecord {
  const o1 = new Map(outcomes.filter((o) => o.h === 60).map((o) => [o.id, o]));
  const o4 = new Map(outcomes.filter((o) => o.h === 240).map((o) => [o.id, o]));
  const buckets: BucketStats[] = (['Likely', 'Uncertain', 'Unlikely'] as const).map((label) => {
    const ps = preds.filter((p) => p.label === label);
    const a = ps.filter((p) => o1.has(p.id));
    const b = ps.filter((p) => o4.has(p.id));
    return {
      label,
      count1h: a.length,
      recovered1h: a.filter((p) => o1.get(p.id)!.recovered).length,
      count4h: b.length,
      recovered4h: b.filter((p) => o4.get(p.id)!.recovered).length,
    };
  });
  const scored = preds.filter((p) => o4.has(p.id));
  const prob = (p: Prediction) => (p.model === 'learned' && p.learnedScore !== undefined ? p.learnedScore : p.handScore) / 100;
  const brier4h = scored.length
    ? scored.reduce((s, p) => s + (prob(p) - (o4.get(p.id)!.recovered ? 1 : 0)) ** 2, 0) / scored.length
    : undefined;
  const closes = preds.filter((p) => p.verdict === 'Close' && o1.has(p.id));
  return {
    buckets,
    brier4h,
    closeCalls: closes.length,
    closeCorrect: closes.filter((p) => o1.get(p.id)!.returnPct < 0).length,
    scored4h: scored.length,
  };
}

/** Features ranked by how much they move the learned model, strongest first. */
export function weightRanking(m: Model): { name: string; weight: number }[] {
  return FEATURES.map((f) => ({ name: FEATURE_LABELS[f], weight: m.weights[f] })).sort(
    (a, b) => Math.abs(b.weight) - Math.abs(a.weight),
  );
}

export interface CheckRecord {
  call: string;
  count4h: number;
  /** Price at or above the check price after 4h. */
  up4h: number;
}

/** Pool checks: how each call (Go / Caution / Skip) turned out 4 hours later. */
export function checkRecord(preds: Prediction[], outcomes: Outcome[]): CheckRecord[] {
  const o4 = new Map(outcomes.filter((o) => o.h === 240).map((o) => [o.id, o]));
  return ['Go', 'Caution', 'Skip'].map((call) => {
    const ps = preds.filter((p) => p.kind === 'check' && p.verdict === call && o4.has(p.id));
    return { call, count4h: ps.length, up4h: ps.filter((p) => o4.get(p.id)!.returnPct >= 0).length };
  });
}

/** Episode checkpoints, minutes after first sighting. */
export const CHECKPOINTS: number[] = [
  5, 10, 15, 30,
  ...Array.from({ length: 15 }, (_, i) => 60 + i * 30), // 1h ... 8h every 30 min
  ...Array.from({ length: 24 }, (_, i) => 540 + i * 60), // 9h ... 32h hourly
];

/** Horizons each live snapshot is scored at, minutes (the track record's columns). */
export const SCORE_HORIZONS = [15, 60, 240, 480, 1440];

/** Horizons a prediction is scored at: every checkpoint for an episode start, else the track-record set. */
export function horizonsFor(p: Prediction): number[] {
  return p.episodeStart || p.kind === 'check' ? [...new Set([...CHECKPOINTS, ...SCORE_HORIZONS])].sort((a, b) => a - b) : SCORE_HORIZONS;
}

/**
 * The checkpoint (if any) a live snapshot should be recorded for now: the latest checkpoint that has
 * passed, if we're still close enough to it (half its spacing, at least 2.5 minutes) and it hasn't
 * been recorded. Earlier missed checkpoints are covered by the episode start's back-filled outcomes.
 */
export function dueCheckpoint(episodeStartMs: number, nowMs: number, recorded: Set<number>): number | undefined {
  const elapsed = (nowMs - episodeStartMs) / 60_000;
  const passed = CHECKPOINTS.filter((c) => c <= elapsed);
  const c = passed.at(-1);
  if (c === undefined || recorded.has(c)) return undefined;
  const i = CHECKPOINTS.indexOf(c);
  const spacing = i > 0 ? c - CHECKPOINTS[i - 1] : c;
  return elapsed - c <= Math.max(2.5, spacing / 2) ? c : undefined;
}

export interface HorizonStats {
  h: number;
  count: number;
  recovered: number;
}

/** Recovery rate per outlook bucket at each horizon (live snapshots only, not episode back-fills). */
export function trackByHorizon(preds: Prediction[], outcomes: Outcome[], horizons = SCORE_HORIZONS): { label: OutlookLabel; cells: HorizonStats[] }[] {
  const byKey = new Map(outcomes.map((o) => [`${o.id}|${o.h}`, o]));
  return (['Likely', 'Uncertain', 'Unlikely'] as const).map((label) => ({
    label,
    cells: horizons.map((h) => {
      const os = preds.filter((p) => p.label === label).map((p) => byKey.get(`${p.id}|${h}`)).filter((o): o is Outcome => !!o);
      return { h, count: os.length, recovered: os.filter((o) => o.recovered).length };
    }),
  }));
}

/**
 * A position's liquidity at snapshot time, compact: each bin as [offset from the active bin,
 * liquidity in SOL at the bin's price, share of the bin's liquidity (0-1)].
 */
export interface PosModel {
  bins: [number, number, number][];
  binStep: number;
  /** LP fee % and SOL price at snapshot time (candle volumes are in USD). */
  lpFeePct: number;
  solUsd: number;
  /** HawkFi: liquidity re-centred on the price when it moves this many bins. */
  followBins?: number;
}

/**
 * Fee-inclusive result over candles from the snapshot onwards (first candle = start price). Fees per
 * candle = volume (USD) / SOL price × LP fee × your share of the bin the price closed in, counted
 * only while price is inside your bins. Value follows DLMM bins: a bin above the price holds the
 * token, at or below holds SOL. HawkFi positions re-centre (value kept) when price moves
 * `followBins`. An estimate: other LPs' liquidity changes after the snapshot aren't known.
 */
export function netResult(m: PosModel, candles: { close: number; volume: number }[]): { feesSol: number; netSol: number; netPct: number } | undefined {
  if (candles.length < 2 || !m.bins.length || !(m.solUsd > 0)) return undefined;
  const step = 1 + m.binStep / 10000;
  const lnStep = Math.log(step);
  const byOffset = new Map(m.bins.map(([o, sol, share]) => [o, { ratio: Math.pow(step, o), sol, share }]));
  const value = (r: number) => {
    let v = 0;
    for (const b of byOffset.values()) v += r >= b.ratio ? b.sol : (b.sol * r) / b.ratio;
    return v;
  };
  const v0 = value(1);
  if (!(v0 > 0)) return undefined;
  const p0 = candles[0].close;
  let fees = 0;
  let c = 0; // log price the liquidity is centred on (moves only in follow mode)
  let scale = 1;
  let x = 0;
  for (const k of candles.slice(1)) {
    x = Math.log(k.close / p0);
    if (m.followBins && Math.abs(x - c) / lnStep >= m.followBins) {
      scale = (scale * value(Math.exp(x - c))) / v0;
      c = x;
    }
    const bin = byOffset.get(Math.round((x - c) / lnStep));
    if (bin) fees += (k.volume / m.solUsd) * (m.lpFeePct / 100) * bin.share * scale;
  }
  const end = scale * value(Math.exp(x - c));
  const netSol = end + fees - v0;
  return { feesSol: fees, netSol, netPct: (netSol / v0) * 100 };
}

/** Builds a PosModel from bins with price ratios (to today's price), liquidity and share. */
export function posModel(bins: { ratio: number; liquiditySol: number; share: number }[], binStep: number, lpFeePct: number, solUsd: number, followBins?: number): PosModel {
  const lnStep = Math.log(1 + binStep / 10000);
  return {
    bins: bins.map((b) => [Math.round(Math.log(b.ratio) / lnStep), Math.round(b.liquiditySol * 1e6) / 1e6, Math.round(b.share * 1e5) / 1e5]),
    binStep,
    lpFeePct,
    solUsd,
    followBins,
  };
}
