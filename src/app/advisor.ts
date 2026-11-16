import { LEAVING_Z, QUIET_BARS, QUIET_Z, horizonWhere, noVolumeRead } from './monitor';
import { projectTp } from './tp';
import { recoveryOutlook } from './recovery';
import { Model } from './learn';
import { RHYTHM_MIN_WINDOW_MIN } from './rhythm';
import { TokenVolume } from './models';
import { Assessment, RecoveryOutlook, VolumePace, PoolHolding, PoolStats, Reason, Thresholds, TokenRisk, Verdict, WINDOW_MINUTES, Window } from './models';

const RANK: Record<Verdict, number> = { Hold: 0, Watch: 1, Close: 2 };

/**
 * Applies the close criteria to one pool holding. Pure: every input is passed in, so it can be
 * tested without network access. `outOfRangeSince` is when this tool first saw the holding out of
 * range (epoch ms), since Meteora's API only says whether it is out of range now.
 */
export function assess(
  holding: PoolHolding,
  pool: PoolStats | undefined,
  risks: TokenRisk[],
  t: Thresholds,
  outOfRangeSince: number | undefined,
  now: number,
  pace?: VolumePace,
  learned?: Model,
  long?: { hourly: import('./fib').Candle[]; sinceLaunch: boolean },
  learned15?: Model,
  entry?: { model: Model; active: boolean },
  /** Market volume now vs normal for the hour (rhythm.ts), a learning input. */
  marketNow?: number,
  /** Sliding horizon read for this position (horizon.ts): when given, volume is judged on it instead of the fixed windows. */
  horizon?: import('./monitor').HorizonRead,
): Assessment {
  const tp =
    pool && pace
      ? projectTp({
          positionUsd: holding.balancesUsd,
          outOfRange: holding.positions.length > 0 && holding.positionsOutOfRange.length === holding.positions.length,
          poolTvlUsd: pool.tvl,
          lpFeePct: pool.lpFeePct,
          pace,
          horizonMin: t.tpHorizonHours * 60,
        })
      : undefined;
  const seriousRisk = risks.some(
    (r) => (r.rugScore !== undefined && r.rugScore >= t.rugScoreClose) || r.flags.some((f) => /rugged/i.test(f)),
  );
  const outlook = recoveryOutlook({
    candles: pace?.candles ?? [],
    market: risks.find((r) => r.market)?.market,
    trendRank: risks.map((r) => r.gmgn?.trendRank ?? r.jupTrendRank).find((x) => x !== undefined),
    trendSource: risks.some((r) => r.gmgn?.trendRank !== undefined) ? 'GMGN' : 'Jupiter',
    smartWallets: risks.map((r) => r.gmgn?.smartWallets).find((x) => x !== undefined),
    seriousRisk,
    likelyScore: t.recoveryLikelyScore,
    unlikelyScore: t.recoveryUnlikelyScore,
    inRange: holding.positionsOutOfRange.length < holding.positions.length,
    learned,
    learned15,
    entry,
    holderCluster: risks.map((r) => r.holderCluster).find((c) => !!c) ?? undefined,
    watchedFlow: risks.flatMap((r) => r.watchedFlows ?? []).reduce((s, f) => s + (f.change30mPct ?? 0), 0) || undefined,
    groupSold10m: Math.max(0, ...risks.flatMap((r) => (r.groupExits ?? []).map((x) => x.sold10mPct))),
    paceVsNormal: pace?.normal && pace.basePerMin > 0 ? pace.recentPerMin / pace.basePerMin / pace.normal : undefined,
    marketNow,
    windows: pace?.windows,
    mcapUsd: risks.map((r) => r.mcapUsd).find((x) => x !== undefined),
    tokenAgeDays: (() => {
      const c = risks.map((r) => r.tokenCreatedAt).find((x) => x !== undefined);
      return c ? (now - c) / 86_400_000 : undefined;
    })(),
    ageMin: (holding.runStart ?? holding.openedAt) !== undefined ? (now - (holding.runStart ?? holding.openedAt)!) / 60_000 : undefined,
    hourly: long?.hourly,
    hourlySinceLaunch: long?.sinceLaunch,
  });
  const tokenVolume = tokenVolumeOf(risks, pool, pace, t, now);
  const planned = holding.positions.length === 1 && holding.positions[0] === 'planned';
  // Positions under minAlertAgeMin keep the fixed windows; older ones use the horizon when it's on.
  const ageMin = (holding.runStart ?? holding.openedAt) !== undefined ? (now - (holding.runStart ?? holding.openedAt)!) / 60_000 : undefined;
  const useHorizon = !planned && !!horizon && (ageMin === undefined || ageMin >= t.minAlertAgeMin);
  const reasons: Reason[] = [
    ...(useHorizon ? horizonVolumeReasons(horizon!, outlook) : volumeReasons(pool, pace, t, outlook, tokenVolume, planned)),
    ...rangeReasons(holding, t, outOfRangeSince, now, outlook),
    ...feeReasons(holding, pool, t, now),
    ...poolReasons(pool),
    ...risks.flatMap((r) => riskReasons(r, t, outlook)),
    ...bookkeepingReasons(holding),
  ];
  let verdict = reasons.reduce<Verdict>(
    (worst, r) => (RANK[r.level] > RANK[worst] ? r.level : worst),
    'Hold',
  );
  // A dip that is basing or rising, with holders growing or net buying, may recover: cap at Watch
  // unless something is seriously wrong with the token or pool.
  if (verdict === 'Close' && outlook?.recovering && outlook.label !== 'Unlikely' && !seriousRisk && !pool?.isBlacklisted) {
    verdict = 'Watch';
    reasons.unshift({ level: 'Watch', criterion: 'Recovery', text: `Dip may recover: ${strongest(outlook, 1)}. Close signals above are held at Watch.` });
  } else if (outlook) {
    if (outlook.accumulation) reasons.push({ level: 'Hold', criterion: 'Recovery', text: `Accumulation: ${outlook.accumulation}.` });
    reasons.push({
      level: 'Hold',
      criterion: 'Recovery',
      text: `Outlook ${outlook.label} (${outlook.score}/100): ${strongest(outlook, outlook.label === 'Unlikely' ? -1 : 1)}.`,
    });
  }
  return { holding, pool, pace, risks, verdict, reasons, tp, outlook, tokenVolume };
}

/** The two signals pushing hardest in a direction (1 = towards recovery, -1 = against). */
function strongest(o: RecoveryOutlook, dir: 1 | -1): string {
  const picked = o.signals
    .filter((s) => s.points * dir > 0)
    .sort((a, b) => b.points * dir - a.points * dir)
    .slice(0, 2);
  return picked.length ? picked.map((s) => `${s.name.toLowerCase()} ${s.value}`).join(', ') : 'no strong signals';
}

/** What, besides volume, says the token is still going down. */
function confirmsDecline(o: RecoveryOutlook | undefined): string | undefined {
  if (!o) return undefined;
  const why = [
    o.downtrend && 'price still falling with no higher low',
    o.holdersShrinking && 'holders are leaving',
    o.netSellers && 'sellers outweigh buyers',
    o.seriousRisk && 'serious token risk',
  ].filter(Boolean);
  return why.length ? why.join(', ') : undefined;
}

const SOL_MINT = 'So11111111111111111111111111111111111111112';
/** Minutes idle above the range before the note suggests re-ranging. */
const IDLE_NUDGE_MIN = 30;

function rangeReasons(h: PoolHolding, t: Thresholds, since: number | undefined, now: number, o?: RecoveryOutlook): Reason[] {
  const out = h.positionsOutOfRange.length;
  if (out === 0) return [];
  const all = out === h.positions.length;
  const hours = since === undefined ? 0 : (now - since) / 3_600_000;
  const which = all ? 'All positions are' : `${out} of ${h.positions.length} positions are`;
  const ago = hours < 1 ? `${Math.max(1, Math.round(hours * 60))}m` : `${hours.toFixed(1)}h`;
  const age = since === undefined ? '' : ` (first seen ${ago} ago)`;
  // Price above a TOKEN-SOL range: the position is all SOL, nothing at risk, just no fees. Not a Watch.
  if (all && h.rangeSide === 'above' && h.tokenYMint === SOL_MINT) {
    const nudge = hours * 60 >= IDLE_NUDGE_MIN ? ` Idle ${ago}: consider re-ranging.` : '';
    return [{ level: 'Hold', criterion: 'Range', text: `Idle: price above your range, all SOL, earning no fees${h.wallet.hawkfi ? '; HawkFi should rebalance' : ''}.${nudge}` }];
  }
  const side = h.rangeSide === 'below' ? ', price below the range' : h.rangeSide === 'above' ? ', price above the range' : '';
  if (all && hours >= t.outOfRangeHours) {
    if (h.rangeSide === 'below' && o?.label === 'Likely') {
      return [{ level: 'Watch', criterion: 'Range', text: `${which} out of range${side}${age}. Waiting for price to return: recovery outlook is Likely.` }];
    }
    return [{ level: 'Close', criterion: 'Range', text: `${which} out of range${side} and earning no fees${age}. Close or re-range.` }];
  }
  return [{ level: 'Watch', criterion: 'Range', text: `${which} out of range${side}${age}.` }];
}

/** The pool's own age (since Meteora created it), minutes, and whether it's new (under an hour). */
export function poolAge(pool: PoolStats | undefined, now: number): { min: number; isNew: boolean } | undefined {
  if (!pool?.createdAt || pool.createdAt > now) return undefined;
  const min = (now - pool.createdAt) / 60_000;
  return { min, isNew: min < 60 };
}

/** Minutes since the position (HawkFi: its run of rebalanced positions) was opened, if known. */
export function positionAgeMin(h: PoolHolding, now: number): number | undefined {
  const since = h.runStart ?? h.openedAt;
  return since === undefined ? undefined : (now - since) / 60_000;
}

/**
 * The fee APR to judge a position on, or undefined when it's too early to say. The pool's own fees
 * vs TVL over 24h when the pool is known (a lower bound while the pool is under a day old, so only
 * trusted when it clears the bar); otherwise the position's own 24h figure, once it has lived a day.
 */
export function feeApr(h: PoolHolding, pool: PoolStats | undefined, t: Thresholds, now: number): { apr: number; from: 'pool' | 'position' } | undefined {
  if (pool && pool.feeTvl['24h'] > 0) {
    const apr = pool.feeTvl['24h'] * 365;
    const poolAgeH = pool.createdAt ? (now - pool.createdAt) / 3_600_000 : undefined;
    if (poolAgeH !== undefined && poolAgeH < 24 && apr < t.minFeeApr) return undefined;
    return { apr, from: 'pool' };
  }
  const age = positionAgeMin(h, now);
  return age !== undefined && age >= 24 * 60 ? { apr: h.feePerTvl24h * 365, from: 'position' } : undefined;
}

/** Time for fees to earn a loss back, in sensible units ("under 5 min", "about 25 min", "about 3 h", "about 2 days"); undefined with no fees coming in. */
export function recoveryText(days: number): string | undefined {
  if (!Number.isFinite(days) || days < 0) return undefined;
  const min = days * 1440;
  if (min < 5) return 'under 5 min';
  if (min < 60) return `about ${Math.round(min / 5) * 5} min`;
  if (min < 36 * 60) return `about ${Math.round(min / 60)} h`;
  return `about ${days < 10 ? days.toFixed(1).replace(/\.0$/, '') : Math.round(days)} days`;
}

function feeReasons(h: PoolHolding, pool: PoolStats | undefined, t: Thresholds, now: number): Reason[] {
  if (h.balancesUsd <= 0) return [];
  // feePerTvl24h is a percentage of TVL earned in fees over the last 24h.
  const dailyFeesUsd = (h.feePerTvl24h / 100) * h.balancesUsd;
  const reasons: Reason[] = [];
  // HawkFi holdings: Meteora's PnL is wrong for them (HawkFi rebalances into new positions), so
  // it stays out of the verdict. PnL is read on the HawkFi dashboard instead.
  // In SOL when Meteora sent it (results are judged in SOL); in USD otherwise.
  const inSol = h.pnlSol !== undefined && h.pnlSolPct !== undefined && (h.balancesSol ?? 0) > 0;
  if (h.pnlReliable && (inSol ? h.pnlSol! < 0 : h.pnlUsd < 0)) {
    const dailyFees = inSol ? (h.feePerTvl24h / 100) * h.balancesSol! : dailyFeesUsd;
    const lost = inSol ? -h.pnlSol! : -h.pnlUsd;
    const days = dailyFees > 0 ? lost / dailyFees : Infinity;
    const recover = recoveryText(days);
    const loss = inSol ? `Down ${lost.toFixed(3)} SOL (${h.pnlSolPct!.toFixed(1)}%) including fees` : `Down ${usd(-h.pnlUsd)} (${h.pnlPct.toFixed(1)}%) including fees`;
    reasons.push(
      days > t.maxRecoveryDays
        ? { level: 'Close', criterion: 'Fees vs IL', text: recover ? `${loss}. Earning it back takes ${recover} at today's fee rate.` : `${loss}.` }
        : // Fees win it back fast: information only (a Watch there was noise: 3 of 3 such alerts read under an hour).
          { level: days * 24 > t.feeRecoveryWatchHours ? 'Watch' : 'Hold', criterion: 'Fees vs IL', text: `${loss}. Fees recover it in ${recover} at today's fee rate.` },
    );
  }
  // Not on a position younger than minAlertAgeMin (or of unknown age): its fees haven't had time.
  const age = positionAgeMin(h, now);
  const fee = age !== undefined && age >= t.minAlertAgeMin ? feeApr(h, pool, t, now) : undefined;
  if (fee && fee.apr < t.minFeeApr) {
    const what = fee.from === 'pool' ? "The pool's fee APR over 24h" : 'Your fee APR over 24h';
    reasons.push({ level: 'Watch', criterion: 'Fees vs IL', text: `${what} is only ${fee.apr.toFixed(1)}%.` });
  }
  return reasons;
}

/** USD volume per minute over a trailing window. */
export function rate(p: PoolStats, w: Window): number {
  return p.volume[w] / WINDOW_MINUTES[w];
}

/**
 * Volume momentum, the main signal for short-term volume plays. Uses short candles (15s or 1m)
 * when available: the last minute or two against the previous 30 minutes. Falls back to Meteora's
 * 30m window against its 4h window.
 */
export function momentum(
  p: PoolStats | undefined,
  pace?: VolumePace,
): { ratio: number; label: string; raw?: number; normal?: number; adjusted?: boolean } | undefined {
  if (pace && pace.basePerMin > 0) {
    const res = pace.resolutionSec < 60 ? `${pace.resolutionSec}s` : `${pace.resolutionSec / 60}m`;
    const raw = pace.recentPerMin / pace.basePerMin;
    const label = `last ${pace.recentMinutes}m vs prior ${pace.baseMinutes}m (${res} candles)`;
    if (pace.normal === undefined || !(pace.normal > 0)) return { ratio: raw, label, raw };
    // Hour-plus windows are judged against what's normal for the time of day; shorter ones stay raw
    // (time of day doesn't predict minute-scale volume, see rhythm.ts).
    const normalText = `${pace.normal.toFixed(2)}× is normal for this time of day`;
    if (pace.recentMinutes >= RHYTHM_MIN_WINDOW_MIN) {
      return { ratio: raw / pace.normal, label: `${label}, vs normal for the hour (raw ${raw.toFixed(2)}×, ${normalText})`, raw, normal: pace.normal, adjusted: true };
    }
    return { ratio: raw, label: `${label} (${normalText})`, raw, normal: pace.normal };
  }
  if (!p) return undefined;
  const base = rate(p, '4h');
  if (base <= 0) return undefined;
  return { ratio: rate(p, '30m') / base, label: 'last 30m vs 4h' };
}

/**
 * The token's volume across every DEX pool, from Jupiter's 5m and 1h buy + sell volume. A Meteora
 * pool can be tiny or brand new while the token trades heavily elsewhere (PumpSwap after a pump.fun
 * graduation), so the pool's own volume alone can read "nothing happening".
 */
export function tokenVolumeOf(risks: TokenRisk[], p: PoolStats | undefined, pace: VolumePace | undefined, t: Thresholds, now: number): TokenVolume | undefined {
  const r = risks.find((x) => x.market?.stats['5m'] || x.market?.stats['1h']);
  const total = (k: '5m' | '1h' | '6h') => {
    const s = r?.market?.stats[k];
    return s && (s.buyVolume !== undefined || s.sellVolume !== undefined) ? (s.buyVolume ?? 0) + (s.sellVolume ?? 0) : undefined;
  };
  const v5 = total('5m');
  if (v5 === undefined) return undefined;
  const v1h = total('1h');
  // A token younger than an hour has only traded for part of the 1h window.
  const created = risks.map((x) => x.tokenCreatedAt).find((x) => x !== undefined);
  const ageMin = created ? (now - created) / 60_000 : undefined;
  const baseMinutes = Math.max(5, Math.min(60, ageMin ?? 60));
  const perMin5m = v5 / 5;
  const poolPerMin = pace && pace.recentPerMin >= 0 && pace.basePerMin > 0 ? pace.recentPerMin : p ? rate(p, '30m') : undefined;
  // Established tokens move over hours: the last hour against the 6 hours before, like their pool pace.
  const v6h = total('6h');
  if (pace?.windows?.tier === 'established' && v1h !== undefined && v6h !== undefined && v6h > v1h) {
    const perMinRecent = v1h / 60;
    const perMinBase = (v6h - v1h) / 300;
    return {
      perMin5m,
      perMinRecent,
      recentMinutes: 60,
      perMinBase,
      baseMinutes: 300,
      ratio: perMinBase > 0 ? perMinRecent / perMinBase : 1,
      interesting: perMin5m >= t.interestingVolumePerMin,
      poolPerMin,
    };
  }
  const perMinBase = v1h !== undefined ? v1h / baseMinutes : perMin5m;
  return {
    perMin5m,
    perMinRecent: perMin5m,
    recentMinutes: 5,
    perMinBase,
    baseMinutes: Math.round(baseMinutes),
    ratio: perMinBase > 0 ? perMin5m / perMinBase : 1,
    interesting: perMin5m >= t.interestingVolumePerMin,
    poolPerMin,
  };
}

const perMin = (n: number) => `${usd(n)}/min`;

function volumeReasons(
  p: PoolStats | undefined,
  pace: VolumePace | undefined,
  t: Thresholds,
  o?: RecoveryOutlook,
  tv?: TokenVolume,
  planned = false,
): Reason[] {
  // Entries judge momentum on the token's volume across all DEXes: that's where the activity is.
  // Fee estimates still use the pool's own volume (tp.ts, sided.ts).
  if (planned && tv) {
    const out: Reason[] = [];
    const span = (m: number) => (m % 60 === 0 ? `${m / 60}h` : `${m}m`);
    const where = `token volume (all DEXes) ${perMin(tv.perMinRecent)} last ${span(tv.recentMinutes)} vs ${perMin(tv.perMinBase)} over the ${span(tv.baseMinutes)} before`;
    const pool = tv.poolPerMin !== undefined ? `; this pool ${perMin(tv.poolPerMin)}` : '';
    if (tv.interesting) out.push({ level: 'Hold', criterion: 'Volume', text: `Busy token: ${where}${pool}, above your ${perMin(t.interestingVolumePerMin)} bar.` });
    const drop = (1 - tv.ratio) * 100;
    if (tv.ratio >= t.volumeSpikeMultiple) out.push({ level: 'Hold', criterion: 'Volume', text: `Volume is spiking: ${where}${pool}.` });
    else if (drop >= t.volumeFadeClosePct) {
      const confirm = confirmsDecline(o);
      out.push(
        confirm
          ? { level: 'Close', criterion: 'Volume', text: `Volume is leaving: ${where}${pool}. Confirmed by: ${confirm}.` }
          : { level: 'Watch', criterion: 'Volume', text: `Volume is leaving: ${where}${pool}. Price and holders don't confirm it yet.` },
      );
    } else if (drop >= t.volumeFadeWatchPct) {
      // Cooling off from a spike while still busy isn't a reason to wait.
      out.push(
        tv.interesting
          ? { level: 'Hold', criterion: 'Volume', text: `Volume is cooling but still busy: ${where}${pool}.` }
          : { level: 'Watch', criterion: 'Volume', text: `Volume is fading: ${where}${pool}.` },
      );
    }
    return out;
  }
  const m = momentum(p, pace);
  if (!m) {
    if (!p) return [];
    const elsewhere = tv && tv.perMin5m > 0 ? ` The token trades ${perMin(tv.perMin5m)} across all DEXes, so the volume is in other pools.` : '';
    return [{ level: 'Watch', criterion: 'Volume', text: `No recent volume in this pool.${elsewhere}` }];
  }
  const pct = `${(m.ratio * 100).toFixed(0)}% of baseline pace, ${m.label}`;
  if (m.ratio >= t.volumeSpikeMultiple) return [{ level: 'Hold', criterion: 'Volume', text: `Volume is spiking: ${pct}.` }];
  const drop = (1 - m.ratio) * 100;
  if (drop >= t.volumeFadeClosePct) {
    // Volume alone isn't enough to close: price action or holders must agree.
    const confirm = confirmsDecline(o);
    return confirm
      ? [{ level: 'Close', criterion: 'Volume', text: `Volume is leaving: ${pct}. Confirmed by: ${confirm}.` }]
      : [{ level: 'Watch', criterion: 'Volume', text: `Volume is leaving: ${pct}. Price and holders don't confirm a close yet.` }];
  }
  if (drop >= t.volumeFadeWatchPct) return [{ level: 'Watch', criterion: 'Volume', text: `Volume is fading: ${pct}.` }];
  return [];
}

/**
 * Card volume reasons on the sliding horizon: this pool's own normal drift on the position's band,
 * with the Supertrend / 20 EMA deciding how serious a quiet spell is (the live alerts' rule).
 */
export function horizonVolumeReasons(r: import('./monitor').HorizonRead, o?: RecoveryOutlook): Reason[] {
  const d = r.drift;
  const b = r.band;
  if (!d) return [{ level: 'Hold', criterion: 'Volume', text: noVolumeRead(r) }];
  const where = horizonWhere(r);
  const tr = r.trend;
  const trendDown = !!tr && (tr.dir === 'down' || tr.aboveEma === false);
  if (r.waiting) return [{ level: 'Hold', criterion: 'Volume', text: `Waiting for recovery: ${where}.` }];
  if (d.z <= LEAVING_Z && r.quietStreak >= QUIET_BARS && trendDown) {
    const confirm = confirmsDecline(o);
    return confirm
      ? [{ level: 'Close', criterion: 'Volume', text: `Volume is leaving: ${where}, with the trend down. Confirmed by: ${confirm}.` }]
      : [{ level: 'Watch', criterion: 'Volume', text: `Volume is leaving: ${where}, with the trend down. Price and holders don't confirm a close yet.` }];
  }
  if (d.z <= QUIET_Z && r.quietStreak >= QUIET_BARS) return [{ level: 'Watch', criterion: 'Volume', text: `Volume is fading: ${where}.` }];
  if (d.z <= QUIET_Z) return [{ level: 'Hold', criterion: 'Volume', text: `Volume quiet: ${where}; a Watch if it lasts ${QUIET_BARS} ${b.label} bars.` }];
  if (d.z >= 2) return [{ level: 'Hold', criterion: 'Volume', text: `Volume is spiking: ${where}.` }];
  return [{ level: 'Hold', criterion: 'Volume', text: `Volume normal for this pool: ${where}.` }];
}

function poolReasons(p: PoolStats | undefined): Reason[] {
  if (p?.isBlacklisted) return [{ level: 'Close', criterion: 'Pool health', text: 'Meteora has blacklisted this pool.' }];
  return [];
}

function riskReasons(r: TokenRisk, t: Thresholds, o?: RecoveryOutlook): Reason[] {
  const name = r.symbol ?? short(r.mint);
  const reasons: Reason[] = [];
  const close = (text: string) => reasons.push({ level: 'Close', criterion: 'Token risk', text: `${name}: ${text}` });
  const watch = (text: string) => reasons.push({ level: 'Watch', criterion: 'Token risk', text: `${name}: ${text}` });

  if (r.rugScore !== undefined && r.rugScore >= t.rugScoreClose) close(`RugCheck risk score ${r.rugScore}/100.`);
  if (r.priceChange24h !== undefined && r.priceChange24h <= -40) {
    const down = `price down ${(-r.priceChange24h).toFixed(0)}% in 24h`;
    // A big 24h drop only means Close when the recovery outlook is poor (or unknown).
    if (!o || o.label === 'Unlikely') close(`${down}${o ? `, recovery outlook Unlikely (${o.score}/100)` : ''}.`);
    else watch(`${down}, but recovery outlook is ${o.label} (${o.score}/100).`);
  }
  const concentration: [string, number | undefined][] = [
    ['top holders hold', r.topHoldersPct],
    ['insiders hold', r.insidersPct],
    ['bundlers hold', r.bundlersPct],
    ['snipers hold', r.snipersPct],
  ];
  for (const [label, pct] of concentration) {
    if (pct !== undefined && pct >= t.concentrationPct) watch(`${label} ${pct.toFixed(1)}% of supply.`);
  }
  if (r.devPct !== undefined && r.devPct >= 10) watch(`the developer holds ${r.devPct.toFixed(1)}%.`);
  // A cluster alone is information (common in this market); it selling is the signal.
  if (r.holderCluster) {
    const c = r.holderCluster;
    if (c.pct >= t.clusterWatchPct) watch(`large holder cluster: ${c.text}.`);
    else reasons.push({ level: 'Hold', criterion: 'Token risk', text: `${name}: holder cluster: ${c.text}. Watching it for selling.` });
  }
  for (const f of r.watchedFlows ?? []) {
    if (f.level === 'none' && f.state !== 'out') reasons.push({ level: 'Hold', criterion: 'Token risk', text: `${name}: ${f.text}.` });
  }
  const info = (text: string) => reasons.push({ level: 'Hold', criterion: 'Token risk', text: `${name}: ${text}` });
  for (const x of r.groupExits ?? []) {
    // The dev wallet watch is new: shown and alerted, not part of the verdict until it's been backtested.
    if (x.kind === 'dev') {
      if (x.level !== 'none') info(`${x.text}${x.level === 'close' || x.level === 'watch' ? ' (a dip or large sell often follows; shown only, not in the verdict yet)' : ''}.`);
      continue;
    }
    if (x.level === 'close') close(`${x.text}. Coordinated selling is bad news for the chart.`);
    else if (x.level === 'watch') watch(`${x.text}.`);
    else if (x.level === 'adding' || x.level === 'quiet') info(`${x.text}.`);
    else if (x.level === 'out') info(`${x.text}: less supply left to dump (shown only, not in the verdict yet).`);
  }
  for (const k of r.freshKols ?? []) {
    info(`${k.name} started holding ${k.minutesAgo} min ago: fresh KOL buys can be dumped soon (shown only, not in the verdict yet).`);
  }
  // Like holder clusters: common in this market, so information; their selling is what the sell-off watch flags.
  if (r.insiderClusters !== undefined && r.insiderClusters > 0)
    reasons.push({ level: 'Hold', criterion: 'Token risk', text: `${name}: ${r.insiderClusters} insider wallet cluster(s) detected (RugCheck).` });
  if (r.mintAuthorityActive) watch('mint authority is still active.');
  if (r.freezeAuthorityActive) watch('freeze authority is still active.');
  const g = r.gmgn;
  if (g) {
    if (g.freshWalletPct !== undefined && g.freshWalletPct >= 30) watch(`fresh wallets are ${g.freshWalletPct.toFixed(0)}% of holders (GMGN), so demand may be farmed.`);
    if (g.ratTraderPct !== undefined && g.ratTraderPct >= 20) watch(`rat (insider) traders are ${g.ratTraderPct.toFixed(0)}% of volume (GMGN).`);
    if (g.bundlerTraderPct !== undefined && g.bundlerTraderPct >= 30) watch(`bundler bots are ${g.bundlerTraderPct.toFixed(0)}% of volume (GMGN).`);
    if (g.rugRatio !== undefined && g.rugRatio > 0.3) watch(`GMGN rug ratio is ${g.rugRatio.toFixed(2)} (above 0.3 is high risk).`);
  }
  if (r.organicScore !== undefined && r.organicScore < 30) watch(`Jupiter organic score is ${r.organicScore.toFixed(0)}/100, so much of the volume may be bots.`);
  for (const f of r.flags) watch(f);
  return reasons;
}

function bookkeepingReasons(h: PoolHolding): Reason[] {
  if (h.balancesUsd > 0 && h.unclaimedFeesUsd / h.balancesUsd > 0.05) {
    return [{ level: 'Watch', criterion: 'Bookkeeping', text: `${usd(h.unclaimedFeesUsd)} in unclaimed fees. Consider claiming.` }];
  }
  return [];
}

export function usd(n: number): string {
  return n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });
}

export function short(addr: string): string {
  return addr.length > 10 ? `${addr.slice(0, 4)}…${addr.slice(-4)}` : addr;
}
