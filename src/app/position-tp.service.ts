import { Injectable, inject } from '@angular/core';
import { Assessment, VolumePace } from './models';
import { SettingsService } from './settings.service';
import { SolanaService } from './solana.service';
import { RerangeService } from './rerange.service';
import { PositionsStore } from './positions.store';
import { PositionsRefreshService } from './positions-refresh.service';
import { PoolCheckService } from './pool-check.service';
import { SolPrice } from './sol-price';
import { getJson } from './http';
import { holdingId } from './cards';
import { positionSet } from './personal';
import { settledValue } from './value-read';
import { ShapeReport, TpRow } from './tp-row';
import { MIN_HISTORY_MIN, historyMinutes } from './poolcheck';
import { PosModel, posModel } from './learn';
import { moveBins, rerangeCall, rerangeCompare } from './rerange';
import { classifyShape, compareShapes, shapeAdvice } from './shapes';
import { PositionBin, binsStopRatio, binsValue, describeShape, peakTp, suggestedSl, winBackHours } from './sided';
import { calmVolatilityPerMin, fitDecay, volatilityPerMin } from './tp';
import { trendPerMin } from './recovery';

/** HawkFi's default reshape trigger (Reshape Liquidity, 5 bins) and an assumed cost per rebalance. */
const HAWKFI_RESHAPE_BINS = 5;
const HAWKFI_REBALANCE_COST_PCT = 0.1;

/**
 * The TP pass on open positions, run by every refresh (PositionsRefreshService): each position's bins
 * read on-chain, your share of each bin's liquidity, the SL, the shape comparison and the 20-minute
 * TP from the simulator in sided.ts, and for a position fully out of range, re-range or wait. Its rows
 * go to PositionsStore's `tpByRow`. The SOL price here is shared with the Pool check.
 */
@Injectable({ providedIn: 'root' })
export class PositionTpService {
  private readonly settings = inject(SettingsService);
  private readonly solana = inject(SolanaService);
  private readonly rerange = inject(RerangeService);
  private readonly positions = inject(PositionsStore);
  private readonly refresh = inject(PositionsRefreshService);
  private readonly pc = inject(PoolCheckService);

  /** SOL in USD (Jupiter, then CoinGecko, then the last good price), shared with the Pool check. */
  readonly solPrice = new SolPrice((url) => getJson(url));
  /** Each position's bins at the last refresh, journaled so outcomes can include fees. */
  readonly posModels = new Map<string, PosModel>();

  /**
   * 20-minute TP for each open position: its bins (range read on-chain, value spread evenly across
   * them), your share of each bin's liquidity, and the simulator in sided.ts.
   */
  async update(
    holdings: Assessment['holding'][],
    paces: Map<string, VolumePace | undefined>,
    pools: Map<string, Assessment['pool'] | undefined>,
  ): Promise<void> {
    const SOL = 'So11111111111111111111111111111111111111112';
    const solUsd = await this.solPrice.get();
    if (solUsd) this.positions.solUsdNow.set(solUsd);
    const t = this.settings.thresholds();
    const out = new Map<string, TpRow>();
    await Promise.all(
      holdings.map(async (h) => {
        const id = holdingId(h);
        const pace = paces.get(h.poolAddress);
        const pool = pools.get(h.poolAddress);
        const note = (n: string): void => void out.set(id, { note: n, solUsd });
        if (!solUsd) return note('No SOL price, so no TP.');
        if (h.tokenYMint !== SOL) return note('TP needs a TOKEN-SOL pool.');
        if (!pace || !pool) {
          // Keep the last good TP/SL (marked as old) when the candles didn't arrive this time.
          const prev = this.positions.tpByRow().get(id);
          if (prev && (prev.tp || prev.sl)) return void out.set(id, { ...prev, stale: true, note: 'No candle data this refresh (rate limited?): showing the last good figures.' });
          return note('No candle data, so no TP.');
        }
        if (historyMinutes(pace) < MIN_HISTORY_MIN) return note(`Only ${Math.round(historyMinutes(pace))} minutes of price history, so no TP yet.`);
        try {
          const [liq, shapes] = await Promise.all([
            this.solana.binLiquidity(h.poolAddress),
            Promise.all(h.positions.map((p) => this.solana.positionShape(p).catch((e) => ({ error: String(e?.message ?? e) })))),
          ]);
          const step = 1 + h.binStep / 10000;
          const binValueSol = (b: number, raw: { x: bigint; y: bigint }) => (Number(raw.y) + Number(raw.x) * Math.pow(step, b)) / 1e9;
          // Your liquidity (SOL value) and fee share per bin, from each position's on-chain shares.
          const mine = new Map<number, { sol: number; share: number }>();
          const failed: string[] = [];
          for (const s of shapes) {
            if ('error' in s) {
              failed.push(s.error);
              continue;
            }
            s.shares.forEach((sh, i) => {
              const b = s.lower + i;
              const raw = liq.bins.get(b);
              if (!raw || !raw.supply || !sh) return;
              const frac = Number((sh * 1_000_000n) / raw.supply) / 1_000_000;
              const cur = mine.get(b) ?? { sol: 0, share: 0 };
              mine.set(b, { sol: cur.sol + frac * binValueSol(b, raw), share: Math.min(1, cur.share + frac) });
            });
          }
          let bins: PositionBin[];
          let assumedSpot: string | undefined;
          if (!failed.length && mine.size) {
            bins = [...mine.entries()].sort((a, b) => a[0] - b[0]).map(([b, m]) => ({ ratio: Math.pow(step, b - liq.activeId), liquiditySol: m.sol, share: m.share }));
          } else {
            // Shape unreadable: spread today's value evenly over the bin range instead (assumed Spot).
            assumedSpot = failed[0] ?? 'no liquidity found in the position';
            const ranges = await Promise.all(h.positions.map((p) => this.solana.positionRange(p).catch(() => undefined)));
            const ids = new Set<number>();
            for (const r of ranges) if (r) for (let b = r.lower; b <= r.upper; b++) ids.add(b);
            if (!ids.size) return note("Couldn't read the position's bin range, so no TP.");
            const ratios = [...ids].map((b) => Math.pow(step, b - liq.activeId));
            const unit = ratios.reduce((s, r) => s + (1 >= r ? 1 : 1 / r), 0);
            const per = h.balancesUsd / solUsd / unit;
            bins = [...ids].map((b, k) => {
              const raw = liq.bins.get(b);
              const total = raw ? binValueSol(b, raw) : 0;
              return { ratio: ratios[k], liquiditySol: per, share: total > 0 ? Math.min(1, per / total) : 1 };
            });
          }
          const shape = describeShape(bins.map((b) => b.liquiditySol), bins.map((b) => b.ratio));
          // HawkFi keeps re-centring its liquidity on the price; plain positions stay where they are.
          const follows = h.wallet.hawkfi || !h.pnlReliable;
          const lastHour = pace.candles.filter((c) => c.t > pace.candles[pace.candles.length - 1].t - 3600);
          const fit = fitDecay(pace.candles, pace.resolutionSec, pace.windows?.decayMin ?? 60);
          // SL under the bottom of the position's current range (HawkFi: wherever it has moved to).
          // Its noise floor uses the median hour of the last 6, so one spike hour doesn't widen it.
          const sigma = volatilityPerMin(lastHour, pace.resolutionSec) ?? 0;
          const calm = calmVolatilityPerMin(pace.candles, pace.resolutionSec, 6);
          const bottom = Math.min(...bins.map((b) => b.ratio)) / Math.sqrt(step);
          const slSug = suggestedSl(Math.min(1, bottom), calm?.sigma ?? sigma, t.slBufferPct, calm ? `the median hour's (last ${calm.hours}h)` : "an hour's");
          const v0 = binsValue(1, bins);
          // The simulations exit at your stop (Settings → Exit) when it's set, else at the volatility SL.
          const exitRatio = t.personalStopPct > 0 ? binsStopRatio(t.personalStopPct, bins) : slSug.ratio;
          const mcap = [h.tokenXMint, h.tokenYMint].map((m) => this.refresh.raw?.risks.get(m)?.mcapUsd).find((x) => x !== undefined);
          const positionPct = v0 > 0 ? ((binsValue(slSug.ratio, bins) - v0) / v0) * 100 : 0;
          // Fee rate now, as % of value per hour: this pool's fees at the current volume over its TVL.
          const feePctPerHour = pool.tvl > 0 ? (((fit?.nowPerMin ?? pace.recentPerMin) * 60 * pool.lpFeePct) / 100 / pool.tvl) * 100 : 0;
          const winBackH = winBackHours(positionPct, feePctPerHour);
          const sl = {
            pricePct: (slSug.ratio - 1) * 100,
            positionPct,
            mcap: mcap !== undefined ? mcap * slSug.ratio : undefined,
            basis: slSug.basis,
            rule: slSug.rule,
            bufferPct: (slSug.bufferRatio - 1) * 100,
            noisePct: (slSug.noiseRatio - 1) * 100,
            winBackH,
            tooVolatile: winBackH === undefined || winBackH > t.plannedHoldHours,
          };
          // Shape: what it is now, and how each shape would do over this range and value.
          const cls = classifyShape(bins.map((b) => b.liquiditySol), bins.map((b) => b.ratio), h.binStep);
          const shapeIn = {
            ratios: bins.map((b) => b.ratio),
            binStep: h.binStep,
            othersSol: bins.map((b) => (b.share > 0 ? b.liquiditySol * (1 / b.share - 1) : 0)),
            valueSol: v0,
            volumeSolPerMin: (fit?.nowPerMin ?? pace.recentPerMin) / solUsd,
            halfLifeMin: fit?.halfLifeMin,
            lpFeePct: pool.lpFeePct,
            sigmaPerMin: sigma,
            trendPerMin: trendPerMin(pace),
            horizonMin: 240,
            slRatio: t.assumeSl > 0 ? exitRatio : undefined,
            follow: follows ? { triggerBins: HAWKFI_RESHAPE_BINS, costPct: HAWKFI_REBALANCE_COST_PCT } : undefined,
          };
          const compared = assumedSpot ? undefined : compareShapes(shapeIn);
          const shapeReport: ShapeReport | undefined = compared
            ? { current: cls.shape, matchPct: cls.matchPct, results: compared, advice: shapeAdvice(compared, cls.matchPct >= 60 ? cls.shape : undefined, t.shapeSwitchCostPct), follows }
            : undefined;
          if (shapeReport) this.pc.logShape(h.poolAddress, `${h.tokenX}-${h.tokenY}`, shapeReport, { ratios: shapeIn.ratios, othersSol: shapeIn.othersSol, valueSol: v0, binStep: h.binStep, lpFeePct: pool.lpFeePct, solUsd }, Date.now());
          const tp = peakTp({
            slRatio: t.assumeSl > 0 ? exitRatio : undefined,
            bins,
            binStep: h.binStep,
            volumeSolPerMin: (fit?.nowPerMin ?? pace.recentPerMin) / solUsd,
            halfLifeMin: fit?.halfLifeMin,
            lpFeePct: pool.lpFeePct,
            sigmaPerMin: volatilityPerMin(lastHour, pace.resolutionSec) ?? 0,
            trendPerMin: trendPerMin(pace),
            windowMin: t.tpWindowMin,
            percentile: t.tpPercentile,
            follow: follows ? { triggerBins: HAWKFI_RESHAPE_BINS, costPct: HAWKFI_REBALANCE_COST_PCT } : undefined,
          });
          const half = Math.sqrt(step);
          const range = { lowPct: (Math.min(...bins.map((b) => b.ratio)) / half - 1) * 100, highPct: (Math.max(...bins.map((b) => b.ratio)) * half - 1) * 100 };
          // The position's value at the pool's price now, from its on-chain bins (not when the shape was assumed).
          // A read in the middle of a HawkFi in-place re-range misses the liquidity in transit: keep the last good value (value-read.ts).
          const read = settledValue(this.positions.tpByRow().get(id), { valueSol: assumedSpot ? undefined : v0, valueAt: Date.now(), valueFor: positionSet(h.positions), activeId: liq.activeId }, h.binStep, h.lastRebalance);
          const { valueSol, valueAt, valueFor, activeId } = read;
          out.set(id, tp ? { tp, solUsd, shape, assumedSpot, follows, sl, shapeReport, range, at: Date.now(), valueSol, valueAt, valueFor, activeId } : { note: "Price hasn't moved recently, so no TP.", solUsd, shape, assumedSpot, sl, shapeReport, range, valueSol, valueAt, valueFor, activeId });
          this.posModels.set(id, posModel(bins, h.binStep, pool.lpFeePct, solUsd, follows ? HAWKFI_RESHAPE_BINS : undefined));
          // Fully out of range: compare staying with moving next to the price (logged and scored).
          const allOut = h.positions.length > 0 && h.positionsOutOfRange.length === h.positions.length;
          const oneSide = bins.every((b) => b.ratio > 1) || bins.every((b) => b.ratio < 1);
          if (allOut && oneSide && !assumedSpot) {
            const othersSol = (offset: number) => {
              const raw = liq.bins.get(liq.activeId + offset);
              return raw ? binValueSol(liq.activeId + offset, raw) : 0;
            };
            const move = moveBins(bins, h.binStep, follows ? HAWKFI_REBALANCE_COST_PCT : t.shapeSwitchCostPct, othersSol);
            const slRatio = t.assumeSl > 0 ? exitRatio : undefined;
            const res = rerangeCompare({ stay: bins, move, binStep: h.binStep, volumeSolPerMin: (fit?.nowPerMin ?? pace.recentPerMin) / solUsd, halfLifeMin: fit?.halfLifeMin, lpFeePct: pool.lpFeePct, sigmaPerMin: sigma, trendPerMin: trendPerMin(pace), slRatio, paths: 1500 });
            if (res) {
              const calls = res.at.map((a) => ({ horizonMin: a.horizonMin, call: rerangeCall(a, res.valueSol, t.rerangeMarginPct) }));
              const pacePct = pace.basePerMin > 0 ? (pace.recentPerMin / pace.basePerMin) * 100 : undefined;
              const row = out.get(id);
              if (row) row.rerange = { res, calls, pacePct };
              const now = Date.now();
              void this.rerange.log({
                id: `${id}:${now}`,
                t: now,
                key: id,
                pool: h.poolAddress,
                symbol: `${h.tokenX}-${h.tokenY}`,
                stay: posModel(bins, h.binStep, pool.lpFeePct, solUsd),
                move: posModel(move, h.binStep, pool.lpFeePct, solUsd),
                calls: res.at.map((a, k) => ({ horizonMin: a.horizonMin, call: calls[k].call, lean: a.diffSol > 0 ? 'Move' : 'Stay', diffSol: a.diffSol, pMoveWins: a.pMoveWins, stayNetSol: a.stay.netSol, moveNetSol: a.move.netSol, pReenter: a.stay.pReenter })),
                valueSol: res.valueSol,
                reenterPct: res.reenterPct,
                moveFeesPerHourSol: res.moveFeesPerHourSol,
                pacePct,
                slRatio,
              });
            }
          }
        } catch (e: any) {
          // Keep the last good TP/SL/shape (marked as old) rather than blanking it on a failed refresh.
          const prev = this.positions.tpByRow().get(id);
          if (prev?.tp) out.set(id, { ...prev, stale: true, note: `Last refresh failed: ${e?.message ?? e}` });
          else note(`Couldn't work out the TP: ${e?.message ?? e}`);
        }
        // Show each position as soon as it's done, so one slow pool doesn't hold back the rest.
        this.positions.tpByRow.update((m) => new Map(m).set(id, out.get(id)!));
      }),
    );
    this.positions.tpByRow.set(out);
  }
}
