// Fakes for the Pool check tab's component specs: the stores and services they read, with only what
// they read. Made-up, address-shaped strings (base58 alphabet), never real addresses.
import { CheckActions } from '../check-actions.service';
import { Provider, signal } from '@angular/core';
import { CheckResult, PoolCheckService } from '../pool-check.service';
import { ChecksFeedStore } from '../checks-feed.store';
import { PositionsStore } from '../positions.store';
import { SettingsService } from '../settings.service';
import { JournalService } from '../journal.service';
import { RhythmService } from '../rhythm.service';
import { PersonalService } from '../personal.service';
import { UsageStore } from '../usage.store';
import { KnownLpsService } from '../known-lps/known-lps.service';
import { TrackRecordStore } from '../track-record.store';
import { Prediction } from '../learn';
import { Shape } from '../sided';
import { SNAPSHOT_VERSION } from '../check-log';

export const POOL = 'FakePoo1111111111111111111111111111111111111';
export const MINT = 'FakeMint111111111111111111111111111111111111';
const SOL = 'So11111111111111111111111111111111111111112';

const scenario = (netPct: number) => ({ netPct, feesPct: 2, pProfit: 0.6 });

/** A full result: both calls, the sided plan, widths, shapes, signals and risk. */
export function fakeResult(extra: Record<string, unknown> = {}): CheckResult {
  const holding = { poolAddress: POOL, tokenX: 'FAKE', tokenY: 'SOL', tokenXMint: MINT, tokenYMint: SOL, binStep: 100 };
  return {
    name: 'FAKE-SOL',
    solUsd: 150,
    mcap: 1_200_000,
    a: {
      holding,
      verdict: 'Hold',
      reasons: [],
      pool: { baseFeePct: 2, tvl: 50_000, volume: { '24h': 300_000 }, lpFeePct: 1.8 },
      risks: [{ mint: MINT, symbol: 'FAKE', rugScore: 12, topHoldersPct: 20, sources: ['RugCheck'], holderCluster: null }],
      outlook: { label: 'Likely', score: 70, signals: [{ name: 'Volume', value: 'up', points: 5, source: 'Meteora' }] },
    },
    v: { call: 'Go', reasons: ['Volume steady over the last hour'] },
    calls: {
      quick: { call: 'Go', reasons: ['Quick: volume rising'], gainPct: 1.5 },
      hold: { call: 'Caution', reasons: ['Hold: price drifting'], pProfit: 0.6, gainPct: 2, holdMin: 240, score: 70 },
    },
    peak: { tpGainPct: 3, tpGainSol: 0.03, tpPriceRatio: 1.03, windowMin: 20, percentile: 60, pReach: 0.6 },
    sided: {
      depositSol: 1, bins: 60, slBasis: 'the range bottom', slPriceRatio: 0.6, slPct: 30, stopPct: 0, noiseSwingPct: 5,
      holdP25: 60, holdP75: 120, horizonMin: 240, rangeDropPct: 45, avgSharePct: 3, feesSol: 0.02, ilSol: 0.01,
      pProfit: 0.6, pBelowRange: 0.1, feesPerMinInRangeSol: 0.0005, expectedPnlSol: 0.01,
    },
    widths: {
      holdMin: 240,
      hold: [{ bins: 60, dropPct: 45, expectedSol: 0.012, expectedPct: 1.2, feesSol: 0.02, pProfit: 0.6, minutesInRange: 200, mine: true }],
      quick: [{ bins: 60, dropPct: 45, expectedSol: 0.004, expectedPct: 0.4, feesSol: 0.01, pProfit: 0.6, minutesInRange: 18, mine: true }],
    },
    shapes: {
      current: 'Spot',
      advice: { best: 'Curve', text: 'Curve nets more here' },
      results: [
        { shape: 'Spot', byScenario: { general: scenario(1), chop: scenario(2), dip: scenario(-3), pump: scenario(1) }, atSlPct: -30 },
        { shape: 'Curve', byScenario: { general: scenario(2), chop: scenario(3), dip: scenario(-2), pump: scenario(1) } },
      ],
    },
    ...extra,
  } as unknown as CheckResult;
}

/** A check log row: a check with its saved result, and an older one without. */
export function fakeCheck(id: string, t: number, saved: boolean): Prediction {
  return {
    id, kind: 'check', t, key: POOL, pool: POOL, symbol: 'FAKE-SOL', mint: MINT, verdict: 'Go', calls: { quick: 'Go', hold: 'Caution' },
    reasons: ['Volume steady over the last hour'], plan: { depositSol: 1, bins: 60, shape: 'Spot', binStep: 100 },
    snapshot: saved ? { v: SNAPSHOT_VERSION, r: fakeResult() } : undefined,
  } as unknown as Prediction;
}

/** The services the tab reads, faked; `state` gives the spec their signals and records calls. */
export function fakeServices() {
  const state = {
    checked: 0,
    picked: [] as string[],
    toggled: [] as string[],
    checkResult: signal<CheckResult | undefined>(undefined),
    checkBusy: signal(false),
    checkingName: signal(''),
    checkMessage: signal(''),
    checkChoices: signal<unknown[]>([]),
    rankedChoices: signal<unknown[]>([]),
    logFor: signal<{ pool: string; mint?: string } | undefined>(undefined),
    logOpen: signal<ReadonlySet<string>>(new Set()),
    checkLogRows: signal<Prediction[]>([]),
  };
  const check = {
    formInput: signal(''),
    formDepositSol: signal(1),
    formBins: signal(60),
    formShape: signal<Shape>('Spot'),
    checkResult: state.checkResult,
    checkBusy: state.checkBusy,
    checkingName: state.checkingName,
    checkMessage: state.checkMessage,
    checkChoices: state.checkChoices,
    rankedChoices: state.rankedChoices,
    pickedPool: signal(''),
    poolCheck: async () => void state.checked++,
    pickPool: async (p: { address: string }) => void state.picked.push(p.address),
  };
  const feed = {
    logFor: state.logFor,
    logOpen: state.logOpen,
    checkLogRows: state.checkLogRows,
    toggleLogRow: (id: string) => {
      state.toggled.push(id);
      state.logOpen.update((s) => new Set(s).add(id));
    },
    logMarks: () => [{ k: '20m', mark: '✓' }, { k: '4h', mark: '~' }],
    rowTing: () => undefined,
    logOutcomes: () => [],
    checkLink: () => ({ site: 'Meteora', url: 'https://example.invalid/pool', icon: 'icons/meteora.png' }),
    groupWord: (l: string) => l,
  };
  const positions = {
    clock: signal(Date.now()),
    age: () => '5m',
    personalCheck: () => [],
    gamble: () => false,
  };
  const providers: Provider[] = [
    { provide: PoolCheckService, useValue: check },
    { provide: ChecksFeedStore, useValue: feed },
    { provide: CheckActions, useValue: { revealed: signal('') } },
    { provide: PositionsStore, useValue: positions },
    { provide: SettingsService, useValue: { thresholds: signal({ tpWindowMin: 20 }), wallets: signal([]) } },
    { provide: JournalService, useValue: { entryModels: signal({ quick: { n: 3 }, hold: { n: 4 } }) } },
    { provide: RhythmService, useValue: { rhythm: signal(undefined) } },
    { provide: PersonalService, useValue: { allRuns: signal([]) } },
    { provide: UsageStore, useValue: { stAsOf: () => 'just now' } },
    { provide: KnownLpsService, useValue: { byPool: signal(new Map()), check: async () => undefined } },
    { provide: TrackRecordStore, useValue: { horizonAccuracy: signal({ quick: { Go: { right: 24, total: 35 }, Caution: { right: 0, total: 0 }, Skip: { right: 0, total: 0 } } }) } },
  ];
  return { state, check, providers };
}
