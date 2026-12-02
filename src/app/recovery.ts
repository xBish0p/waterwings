import { MarketStats, RecoveryOutlook, RecoverySignal, VolumePace } from './models';
import { Model, featurize, predict } from './learn';
import { EARLY_WINDOWS, TierWindows } from './tier';
import { Candle as FibCandle, Leg, RefLevel, legOf, nearestLevels, readFib } from './fib';

/**
 * Recovery outlook for a token that has dipped: will price come back while the position waits?
 * A heuristic score (0-100, 50 = no view) from price action on the pool's candles and Jupiter's
 * holder and order-flow stats. Pure: everything is passed in, so it can be unit-tested.
 */

type Candle = VolumePace['candles'][number];
type Priced = Candle & { close: number };

function withClose(candles: Candle[]): Priced[] {
  return candles.filter((c): c is Priced => !!c.close && c.close > 0);
}

/** Slope of ln(close) against time over the last `minutes`, as % change per hour. */
export function trendPctPerHour(candles: Candle[], minutes: number): number | undefined {
  const pts = withClose(candles);
  if (!pts.length) return undefined;
  const end = pts[pts.length - 1].t;
  const win = pts.filter((c) => c.t > end - minutes * 60);
  if (win.length < 5) return undefined;
  const xs = win.map((c) => (c.t - end) / 3600);
  const ys = win.map((c) => Math.log(c.close));
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = ys.reduce((a, b) => a + b, 0) / ys.length;
  const sxx = xs.reduce((s, x) => s + (x - mx) ** 2, 0);
  if (!sxx) return undefined;
  const slope = xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0) / sxx;
  return (Math.exp(slope) - 1) * 100;
}

export interface PriceAction {
  trend60?: number;
  trend180?: number;
  /** % below the high of the window (negative). */
  drawdownPct?: number;
  /** Share (0-1) of the fall from that high to the low since, that has been won back. */
  retraced?: number;
  /** Low of the last 45 minutes is above the low of the 45 minutes before. */
  higherLow?: boolean;
  /** Return over the last 30 minutes, %. */
  return30?: number;
}

/**
 * Price action over the tier's windows. Field names keep the short-window names: trend60 is the
 * short trend (1h, or 3h for established tokens), trend180 the long one (3h, or 12h), return30 the
 * recent move (30m, or 2h).
 */
export function priceAction(candles: Candle[], w: TierWindows = EARLY_WINDOWS): PriceAction {
  const pts = withClose(candles);
  if (pts.length < 10) return {};
  const end = pts[pts.length - 1].t;
  const last = pts[pts.length - 1].close;
  let hiIdx = 0;
  pts.forEach((c, i) => {
    if (c.close > pts[hiIdx].close) hiIdx = i;
  });
  const high = pts[hiIdx].close;
  const low = Math.min(...pts.slice(hiIdx).map((c) => c.close));
  const lowIn = (fromMin: number, toMin: number) => {
    const w = pts.filter((c) => c.t > end - fromMin * 60 && c.t <= end - toMin * 60).map((c) => c.close);
    return w.length ? Math.min(...w) : undefined;
  };
  const recentLow = lowIn(w.lowRecentMin, 0);
  const priorLow = lowIn(w.lowRecentMin + w.lowPriorMin, w.lowRecentMin);
  const ago30 = pts.filter((c) => c.t <= end - w.returnMin * 60).at(-1)?.close;
  return {
    trend60: trendPctPerHour(pts, w.trendShortMin),
    trend180: trendPctPerHour(pts, w.trendLongMin),
    drawdownPct: (last / high - 1) * 100,
    retraced: high > low ? (last - low) / (high - low) : undefined,
    higherLow: recentLow !== undefined && priorLow !== undefined ? recentLow > priorLow : undefined,
    return30: ago30 ? (last / ago30 - 1) * 100 : undefined,
  };
}

export interface RecoveryInputs {
  candles: Candle[];
  market?: MarketStats;
  /** Serious token risk already found (high RugCheck score, rugged flag). */
  seriousRisk: boolean;
  likelyScore: number;
  unlikelyScore: number;
  /** 1h trending rank (1 = hottest), from GMGN when available, else Jupiter. */
  trendRank?: number;
  trendSource?: string;
  /** Smart-money wallets holding the token (GMGN). */
  smartWallets?: number;
  /** Whether the position is in range now (a feature for the learned model). */
  inRange?: boolean;
  /** Learned weights, once there are enough scored outcomes; the label then comes from them. */
  learned?: Model;
  /** The short-horizon (15 minute) model, shown alongside once it has learned. */
  learned15?: Model;
  /**
   * Pool checks: the entry model (trained on check outcomes). Its score is shown while it learns
   * and, once active, averaged with the hand-set score.
   */
  entry?: { model: Model; active: boolean };
  /** Volume pace against what's normal for the time of day, and the market's volume vs normal now. */
  paceVsNormal?: number;
  marketNow?: number;
  /** Top-holder cluster (cluster.ts), a learning input. */
  holderCluster?: import('./cluster').HolderCluster;
  /** Most of a watched group's (cluster / snipers) holding sold in the last 10 minutes, %. */
  groupSold10m?: number;
  /** Net change of watched wallets' holdings over 30 minutes, % of supply. */
  watchedFlow?: number;
  /** Minutes in the position, for the learning input. */
  ageMin?: number;
  /** Hourly USD candles since launch (for the ATH leg). */
  hourly?: FibCandle[];
  /** Windows for the token's tier (established tokens: longer). */
  windows?: TierWindows;
  /** Market cap (USD) and token age (days), as learning inputs. */
  mcapUsd?: number;
  tokenAgeDays?: number;
  /** False when `hourly` only covers the Meteora pool's life, so its high may not be the true ATH. */
  hourlySinceLaunch?: boolean;
}

const pct = (n: number, d = 1) => `${n > 0 ? '+' : ''}${n.toFixed(d)}%`;

export function recoveryOutlook(i: RecoveryInputs): RecoveryOutlook | undefined {
  const w = i.windows ?? EARLY_WINDOWS;
  const pa = priceAction(i.candles, w);
  const span = (m: number) => (m % 60 === 0 ? `${m / 60}h` : `${m}m`);
  const signals: RecoverySignal[] = [];
  const add = (name: string, value: string, points: number, source: string) =>
    signals.push({ name, value, points, source });
  const chart = 'Pool candles';

  if (pa.trend60 !== undefined) add(`Price trend ${span(w.trendShortMin)}`, `${pct(pa.trend60)}/h`, pa.trend60 > 2 ? 10 : pa.trend60 < -2 ? -10 : 0, chart);
  if (pa.trend180 !== undefined) add(`Price trend ${span(w.trendLongMin)}`, `${pct(pa.trend180)}/h`, pa.trend180 > 1 ? 8 : pa.trend180 < -1 ? -8 : 0, chart);
  if (pa.higherLow !== undefined) add('Lows', pa.higherLow ? 'higher low (basing)' : 'lower low', pa.higherLow ? 12 : -12, chart);
  if (pa.return30 !== undefined) add(`Last ${span(w.returnMin)}`, pct(pa.return30), pa.return30 > 3 ? 6 : pa.return30 < -3 ? -6 : 0, chart);
  if (pa.drawdownPct !== undefined && pa.retraced !== undefined && pa.drawdownPct < -15) {
    const r = pa.retraced * 100;
    add('Off the 6h high', `${pct(pa.drawdownPct, 0)}, ${r.toFixed(0)}% of the fall won back`, r >= 30 ? 8 : r < 10 ? -8 : 0, chart);
  }

  // ATH and Fibonacci: the ATH leg from hourly history, the 6h leg from the 1m candles.
  const hourly = i.hourly ?? [];
  const athLeg = legOf(hourly);
  const athPrice = hourly.at(-1)?.close;
  const sixCandles: FibCandle[] = i.candles
    .filter((c) => c.close && c.close > 0)
    .map((c) => ({ t: c.t, high: c.high ?? c.close!, low: c.low ?? c.close!, close: c.close! }));
  const sixLeg = legOf(sixCandles);
  const sixPrice = sixCandles.at(-1)?.close;
  let athDistance: number | undefined;
  let fibRetrace: number | undefined;
  let fibHold = 0;
  if (athLeg && athPrice) {
    athDistance = athPrice / athLeg.high;
    const athName = i.hourlySinceLaunch === false ? 'pool high' : 'ATH';
    add(i.hourlySinceLaunch === false ? 'From pool high' : 'From ATH', `${pct((athDistance - 1) * 100, 0)} (${athName} ${hoursAgo(athLeg.highAgoSec)})`, 0, i.hourlySinceLaunch === false ? 'Meteora hourly, since the pool opened' : 'GeckoTerminal hourly, since launch');
    const f = readFib(athLeg, athPrice, hourly.slice(-3));
    fibRetrace = f.retrace;
    if (f.held !== undefined) fibHold = 1;
    else if (f.rejected !== undefined) fibHold = -1;
    add(i.hourlySinceLaunch === false ? 'Fib, pool-high leg' : 'Fib, ATH leg', f.text, f.held !== undefined ? 3 : f.rejected !== undefined ? -3 : 0, 'GeckoTerminal hourly');
  }
  if (sixLeg && sixPrice && sixLeg.highAgoSec > 0) {
    const f = readFib(sixLeg, sixPrice, sixCandles.slice(-30));
    if (f.held !== undefined) fibHold = 1;
    else if (f.rejected !== undefined && fibHold === 0) fibHold = -1;
    add('Fib, 6h leg', f.text, f.held !== undefined ? 3 : f.rejected !== undefined ? -3 : 0, chart);
  }
  const refLegs: { leg: Leg; name: string; price: number }[] = [];
  if (athLeg && athPrice) refLegs.push({ leg: athLeg, name: i.hourlySinceLaunch === false ? 'pool-high' : 'ATH', price: athPrice });
  if (sixLeg && sixPrice) refLegs.push({ leg: sixLeg, name: '6h', price: sixPrice });
  // Ratios are taken against each leg's own latest price, so USD and SOL candles can be mixed.
  const refsByLeg = refLegs.map((l) => nearestLevels([{ leg: l.leg, name: l.name }], l.price));
  const above = refsByLeg.map((r) => r.above).filter((x): x is RefLevel => !!x).sort((a, b) => a.ratio - b.ratio)[0];
  const below = refsByLeg.map((r) => r.below).filter((x): x is RefLevel => !!x).sort((a, b) => b.ratio - a.ratio)[0];

  let buySell1h: number | undefined;
  let buySell6h: number | undefined;
  let holders1h: number | undefined;
  let holders6h: number | undefined;
  let holdersShrinking = false;
  let holdersGrowing = false;
  let netSellers = false;
  let netBuyers = false;
  const m = i.market;
  if (m) {
    const s1 = m.stats['1h'];
    const s6 = m.stats['6h'];
    const jup = 'Jupiter';
    if (s1?.buyVolume !== undefined && s1.sellVolume) {
      const r = s1.buyVolume / s1.sellVolume;
      buySell1h = r;
      netSellers = r < 0.85;
      netBuyers = r > 1.15;
      add('Buy/sell 1h', `${r.toFixed(2)}×`, netBuyers ? 8 : netSellers ? -8 : 0, jup);
    }
    if (s6?.buyVolume !== undefined && s6.sellVolume) {
      const r = s6.buyVolume / s6.sellVolume;
      buySell6h = r;
      add('Buy/sell 6h', `${r.toFixed(2)}×`, r > 1.15 ? 5 : r < 0.85 ? -5 : 0, jup);
    }
    if (s1?.numNetBuyers !== undefined) add('Net buyers 1h', `${s1.numNetBuyers}`, s1.numNetBuyers > 0 ? 4 : -4, jup);
    // Jupiter sometimes reports nonsense holder changes for new tokens (e.g. +4900%): ignore them.
    const sane = (c?: number) => (c !== undefined && Math.abs(c) <= 100 ? c : undefined);
    if (sane(s1?.holderChange) !== undefined) {
      const c = s1!.holderChange!;
      holders1h = c;
      holdersShrinking ||= c < -0.5;
      holdersGrowing ||= c > 0.2;
      add('Holders 1h', pct(c, 2), c > 0.2 ? 6 : c < -0.5 ? -6 : 0, jup);
    }
    if (sane(s6?.holderChange) !== undefined) {
      const c = s6!.holderChange!;
      holders6h = c;
      holdersShrinking ||= c < -1;
      add('Holders 6h', pct(c, 2), c > 0.5 ? 6 : c < -1 ? -8 : 0, jup);
    }
    if (m.holderCount !== undefined) add('Holders', m.holderCount.toLocaleString('en-US'), 0, jup);
  }
  // Accumulation: holders and net buyers rising while dollar volume leans to selling, i.e. many new
  // buyers absorbing a few big sellers. A moderate positive that offsets the dollar sell-side
  // penalty (and stops it counting as "sellers outweigh buyers"), not enough to force an Open alone.
  const netBuyerCount = m?.stats['1h']?.numNetBuyers;
  const accumulation =
    (holdersGrowing || (holders6h ?? 0) > 0.5) && (netBuyerCount ?? 0) > 0 && buySell1h !== undefined && buySell1h < 1;
  let accumulationText: string | undefined;
  if (accumulation) {
    netSellers = false;
    accumulationText = `holders ${pct(holders1h ?? holders6h ?? 0, 2)} with ${netBuyerCount} net buyers absorbing dollar selling (buy/sell ${buySell1h!.toFixed(2)}×)`;
    add('Accumulation', accumulationText, 8, 'Jupiter');
  }
  if (i.trendRank !== undefined) add('Trending 1h', `#${i.trendRank}`, i.trendRank <= 20 ? 4 : 2, i.trendSource ?? 'Jupiter');
  if (i.smartWallets !== undefined) add('Smart money', `${i.smartWallets} wallets`, i.smartWallets >= 3 ? 6 : i.smartWallets >= 1 ? 2 : 0, 'GMGN');
  if (i.seriousRisk) add('Token risk', 'serious (RugCheck score or rugged flag)', -25, 'RugCheck / Solana Tracker');

  if (!signals.length) return undefined;
  const handScore = Math.max(0, Math.min(100, 50 + signals.reduce((s, x) => s + x.points, 0)));
  const features = featurize({
    ...pa,
    buySell1h,
    buySell6h,
    netBuyers1h: m?.stats['1h']?.numNetBuyers,
    holders1h,
    holders6h,
    seriousRisk: i.seriousRisk,
    inRange: !!i.inRange,
    trendRank: i.trendRank,
    smartWallets: i.smartWallets,
    athDistance,
    fibRetrace,
    fibHold,
    ageMin: i.ageMin,
    accumulation,
    established: w.tier === 'established',
    mcapUsd: i.mcapUsd,
    tokenAgeDays: i.tokenAgeDays,
    paceVsNormal: i.paceVsNormal,
    marketNow: i.marketNow,
    clusterPct: i.holderCluster?.pct,
    clusterStrong: i.holderCluster?.strong,
    groupSold10m: i.groupSold10m,
    watchedFlow: i.watchedFlow,
  });
  const learnedScore = i.learned ? Math.round(predict(i.learned, features) * 100) : undefined;
  const learnedScore15 = i.learned15 ? Math.round(predict(i.learned15, features) * 100) : undefined;
  const entryScore = i.entry ? Math.round(predict(i.entry.model, features) * 100) : undefined;
  const scoreFrom: RecoveryOutlook['scoreFrom'] =
    i.entry?.active && entryScore !== undefined ? 'hand+entry' : learnedScore !== undefined ? 'learned' : 'hand';
  const score = scoreFrom === 'hand+entry' ? Math.round((handScore + entryScore!) / 2) : (learnedScore ?? handScore);
  const label = score >= i.likelyScore ? 'Likely' : score <= i.unlikelyScore ? 'Unlikely' : 'Uncertain';
  const basing = pa.higherLow === true || (pa.trend60 ?? 0) > 2;
  return {
    score,
    handScore,
    learnedScore,
    learnedScore15,
    entryScore,
    entryActive: i.entry?.active,
    scoreFrom,
    features,
    label,
    signals,
    downtrend: (pa.trend60 ?? 0) < -2 && pa.higherLow !== true,
    holdersShrinking,
    netSellers,
    recovering: basing && (holdersGrowing || netBuyers),
    seriousRisk: i.seriousRisk,
    accumulation: accumulationText,
    windows: w,
    refs: { above, below, athRatio: athDistance !== undefined ? 1 / athDistance : undefined },
  };
}

const hoursAgo = (sec: number) => (sec < 5400 ? `${Math.round(sec / 60)}m ago` : sec < 172800 ? `${Math.round(sec / 3600)}h ago` : `${Math.round(sec / 86400)}d ago`);

/** Recent drift (last 30 minutes) as log price change per minute, for the simulations (0 without a trend). */
export function trendPerMin(pace: Pick<VolumePace, 'candles'>): number {
  const pct = trendPctPerHour(pace.candles, 30);
  return pct === undefined ? 0 : Math.log(1 + pct / 100) / 60;
}
