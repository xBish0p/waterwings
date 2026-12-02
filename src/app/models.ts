export interface TrackedWallet {
  address: string;
  label: string;
  /** Wallet is a HawkFi-managed position owner rather than a personal wallet. */
  hawkfi: boolean;
  /**
   * Owner found when this entry was a position address. Kept so the entry keeps working after
   * HawkFi rebalances and that position account is closed.
   */
  owner?: string;
  /** Learn from this wallet's closed-position history (personal.service.ts); on unless switched off. */
  learn?: boolean;
}

export interface ApiKeys {
  jupiter: string;
  solanaTracker: string;
  /** GMGN OpenAPI key (read-only use; never a private key). */
  gmgn: string;
  /** Solana RPC URL; blank uses the dev server's /solana-rpc proxy to the public RPC. */
  solanaRpc: string;
}

export interface Thresholds {
  /** Hours out of range before recommending a close. */
  outOfRangeHours: number;
  /** Max days of current fee run-rate needed to earn back a loss. */
  maxRecoveryDays: number;
  /** A loss fees win back within this many hours is shown as information, not a Watch. */
  feeRecoveryWatchHours: number;
  /** Close when the recent volume pace falls this far (%) below the baseline pace. */
  volumeFadeClosePct: number;
  /** Watch when it falls this far (%). */
  volumeFadeWatchPct: number;
  /** Call it a spike when the recent pace is this many times the baseline pace. */
  volumeSpikeMultiple: number;
  /** Token volume (all DEXes) from this many USD a minute counts as interesting. */
  interestingVolumePerMin: number;
  /** A holder cluster is strong (Don't open / Close) from this many wallets... */
  clusterStrongWallets: number;
  /** ...holding at least this % of supply together. */
  clusterStrongPct: number;
  /** A holder cluster alone is a Watch from this % of supply (below: shown as info). */
  clusterWatchPct: number;
  /** Cluster or sniper selling is coordinated (Close) from this many wallets in 10 minutes... */
  exitCoordWallets: number;
  /** ...or this % of their holding sold in 10 minutes. */
  exitCoordPct: number;
  /** A watched wallet selling this % of its bag in 10 minutes is a Close... */
  watchedSellBagPct: number;
  /** ...or this % of supply. */
  watchedSellSupplyPct: number;
  /** Hold (1-4h) Open needs this chance of profit (%)... */
  holdMinPProfit: number;
  /** ...and an average result no worse than minus this %. */
  holdMaxAvgLossPct: number;
  /** Suggested SL this % under the range bottom. */
  slBufferPct: number;
  /** You set stop-losses in HawkFi: simulations and verification close positions at the SL (1 = yes, 0 = no). */
  assumeSl: number;
  /** Cost of switching a position's shape (close + reopen: fees, slippage), % of its value. */
  shapeSwitchCostPct: number;
  /** Seconds between automatic refreshes (0 turns it off). */
  refreshSeconds: number;
  /** Minimum annualised fee APR (%) worth staying in. */
  minFeeApr: number;
  /** No low-fee or volume-fading Watch (or its alert) on a position younger than this, minutes. */
  minAlertAgeMin: number;
  /** GMGN plan rate limit, requests per second = burst: 5 Free, 20 Plus, 50 Pro. */
  gmgnPlan: number;
  /**
   * Volume judgement for live alerts and card verdicts: 0 = the old fixed windows (1m, a few minutes
   * vs 30), 1 = sliding horizon (candle size grows with time held) against each pool's own normal
   * drift, with the price trend.
   */
  horizonAlerts: number;
  /**
   * Fee rate for fee estimates (TP, expected result, fee income): 0 = Meteora's "current fee" field
   * (often below the pool's base fee), 1 = the higher of the base fee and what the pool actually
   * earned recently (fees / volume, last hour, else 4 hours, at most 10%). Off until backtested.
   */
  feeRealized: number;
  /** HawkFi's share of the fees it claims, % (estimate; 8% per HawkFi's FAQ). */
  hawkfiFeePct: number;
  /** Your own stop (display only): a held position this far down, fees in, % (0 = off). */
  personalStopPct: number;
  /** Your own time stop (display only): still losing after this many minutes (0 = off). */
  personalStopMin: number;
  /** At your time stop: the Close alarm (siren, flashing tab, notification), once per position. 1 = on, 0 = off. */
  timeStopAlarm: number;
  /** A soft nudge (one chime, no siren) when a position is up this many minutes in, before the time stop. 0 = off. */
  upNudgeMin: number;
  /** Alerts from this many hours back count towards a token's "2 sources" mark in the Pools list. */
  multiSourceHours: number;
  /** Give-back alarm: a held position that has been at least this far up (fees in), % (0 = off). */
  giveBackMinPct: number;
  /** ...and has given back this share of its peak, % (0 = off). */
  giveBackSharePct: number;
  /** Alerts (Ting, Smart LP) about a pool or token you hold don't start a Pool check (1 = on). */
  skipHeldAlerts: number;
  /** A pool checked this recently isn't checked again for a new alert; the alert shares that result. */
  alertRecheckMin: number;
  /** An alert older than this when its turn comes is marked expired instead of checked (minutes; 0 = never). */
  alertMaxAgeMin: number;
  /** Close alarm: siren repeated until acknowledged, sticky notification, flashing tab, ringed card (1 = on). */
  closeAlarm: number;
  /** Quiet hours for the Close alarm's sounds and sticky notification, local hour 0-23 (-1 = off). */
  quietFromHour: number;
  quietToHour: number;
  /** How long you plan to hold a position, hours: an SL that fees can't win back within it is flagged. */
  plannedHoldHours: number;
  /** Backup RPC (e.g. Helius) credits per billing period; it's left out at 80% of it (public RPC only). */
  rpcBudget: number;
  /** Day of the month the backup RPC's credits renew (1-31). */
  rpcRenewDay: number;
  /** Solana Tracker credits per billing period; calls pause at 80% of it. */
  stBudget: number;
  /** Day of the month the Solana Tracker credits renew (1-31). */
  stRenewDay: number;
  /** Re-range or wait: the expected difference (% of the position's value) needed to say Stay or Move. */
  rerangeMarginPct: number;
  /** Token risk: RugCheck normalised score (0-100, higher is riskier) to flag. */
  rugScoreClose: number;
  /** Token risk: % of supply in top holders / bundlers / insiders to flag. */
  concentrationPct: number;
  /** Longest a TP projection looks ahead, hours. */
  tpHorizonHours: number;
  /** Fast volume-only check for open positions, seconds (0 = off). */
  liveVolumeSeconds: number;
  /** Play a sound with alerts (1 = on, 0 = off). */
  alertSound: number;
  /** TP look-ahead window, minutes. */
  tpWindowMin: number;
  /** TP = this percentile of simulated peak PnL within the window. */
  tpPercentile: number;
  /** A token counts as established (judged on longer windows) from this market cap, USD... */
  establishedMcapUsd: number;
  /** ...or this age in days. */
  establishedAgeDays: number;
  /** Recovery score at or above which the outlook is Likely. */
  recoveryLikelyScore: number;
  /** Recovery score at or below which the outlook is Unlikely. */
  recoveryUnlikelyScore: number;
  /** Track record: a prediction counts as recovered when price return over the horizon is at least this %. */
  recoverPct: number;
}

export const DEFAULT_THRESHOLDS: Thresholds = {
  outOfRangeHours: 12,
  maxRecoveryDays: 7,
  feeRecoveryWatchHours: 3,
  volumeFadeClosePct: 60,
  volumeFadeWatchPct: 30,
  volumeSpikeMultiple: 2,
  interestingVolumePerMin: 5000,
  clusterStrongWallets: 6,
  clusterStrongPct: 15,
  clusterWatchPct: 30,
  exitCoordWallets: 3,
  exitCoordPct: 10,
  watchedSellBagPct: 10,
  watchedSellSupplyPct: 0.5,
  holdMinPProfit: 60,
  holdMaxAvgLossPct: 6,
  slBufferPct: 5,
  assumeSl: 1,
  shapeSwitchCostPct: 1,
  refreshSeconds: 60,
  minFeeApr: 10,
  minAlertAgeMin: 30,
  gmgnPlan: 5,
  stBudget: 2500,
  rpcBudget: 1_000_000,
  rpcRenewDay: 1,
  plannedHoldHours: 4,
  closeAlarm: 1,
  quietFromHour: -1,
  quietToHour: -1,
  horizonAlerts: 1,
  feeRealized: 0,
  hawkfiFeePct: 8,
  personalStopPct: 8,
  personalStopMin: 120,
  timeStopAlarm: 1,
  upNudgeMin: 20,
  multiSourceHours: 6,
  giveBackMinPct: 10,
  giveBackSharePct: 50,
  skipHeldAlerts: 1,
  alertRecheckMin: 15,
  alertMaxAgeMin: 5,
  stRenewDay: 1,
  rerangeMarginPct: 2,
  rugScoreClose: 60,
  concentrationPct: 40,
  tpHorizonHours: 4,
  tpWindowMin: 20,
  liveVolumeSeconds: 15,
  alertSound: 1,
  tpPercentile: 75,
  establishedMcapUsd: 5_000_000,
  establishedAgeDays: 7,
  recoveryLikelyScore: 60,
  recoveryUnlikelyScore: 40,
  recoverPct: 0,
};

/** One pool's open positions for one wallet, from Meteora's /portfolio/open; split into one per position (cards.ts). */
export interface PoolHolding {
  wallet: TrackedWallet;
  poolAddress: string;
  tokenX: string;
  tokenY: string;
  tokenXMint: string;
  tokenYMint: string;
  binStep: number;
  balancesUsd: number;
  unclaimedFeesUsd: number;
  totalDepositUsd: number;
  pnlUsd: number;
  pnlPct: number;
  /** Meteora's PnL in SOL and % of the SOL deposited (fees in): what the card shows. Undefined if Meteora didn't send it. */
  pnlSol?: number;
  /** The position's value in SOL, as Meteora reports it. */
  balancesSol?: number;
  pnlSolPct?: number;
  feePerTvl24h: number;
  positions: string[];
  positionsOutOfRange: string[];
  /** Where price sits against a fully out-of-range holding: below = holding the token, waiting for a bounce. */
  rangeSide?: 'below' | 'above';
  /**
   * False for HawkFi-managed holdings: HawkFi keeps reshaping and rebalancing into new positions,
   * so Meteora's per-position deposit and PnL don't reflect what was actually put in.
   */
  pnlReliable: boolean;
  /** When the current position (the oldest of them) was opened, epoch ms. */
  openedAt?: number;
  /** HawkFi: when the current continuous run of rebalanced positions in this pool began, epoch ms. */
  runStart?: number;
  /** HawkFi: latest add/remove on the position (reshape or rebalance), epoch ms. */
  lastRebalance?: number;
  /** Which of the pool's cards this is when you hold more than one position in it (cards.ts). */
  card?: string;
  /** This card's number in its pool when there are several (1 = opened first), and how many. */
  cardNo?: { n: number; of: number };
}

export type Window = '30m' | '1h' | '2h' | '4h' | '12h' | '24h';
export const WINDOW_MINUTES: Record<Window, number> = { '30m': 30, '1h': 60, '2h': 120, '4h': 240, '12h': 720, '24h': 1440 };

/** Pool-wide stats from Meteora's /pools/{address}. */
export interface PoolStats {
  tvl: number;
  /** USD volume over each trailing window. */
  volume: Record<Window, number>;
  /** Fee/TVL % over each trailing window. */
  feeTvl: Record<Window, number>;
  apr: number;
  isBlacklisted: boolean;
  /** Swap fee % that goes to LPs right now (dynamic fee minus the protocol's cut). */
  lpFeePct: number;
  /** Pool's base swap fee %, and the current dynamic fee % (base plus volatility) when known. */
  baseFeePct?: number;
  dynamicFeePct?: number;
  /** Meteora's "current fee" field (else the base fee), and the fee rate actually earned recently (fees / volume), % before the protocol's cut. */
  listedFeePct?: number;
  realizedFeePct?: number;
  /** When the pool was created, epoch ms (when known). */
  createdAt?: number;
  /** Price of token X in token Y at the active bin, and the amounts of each the pool holds (UI units). */
  currentPrice?: number;
  xAmount?: number;
  yAmount?: number;
}

/** Token risk signals normalised across providers. Every field is optional: providers differ. */
export interface TokenRisk {
  mint: string;
  /** Wallets among the top holders that look like one operator (cluster.ts); null = checked, none. */
  holderCluster?: import('./cluster').HolderCluster | null;
  /** Sell-off state of the watched cluster / sniper groups (exitwatch.ts). */
  groupExits?: import('./exitwatch').GroupExit[];
  /** KOL / smart-money holders who started holding within the last hour (GMGN top holders). */
  freshKols?: { name: string; minutesAgo: number }[];
  /** Watched wallets (yours, and GMGN KOL / smart money) holding this token. */
  watchedFlows?: import('./exitwatch').WalletFlow[];
  symbol?: string;
  /** The token's logo URL (Jupiter), when it has one. */
  logo?: string;
  sources: string[];
  rugScore?: number;
  topHoldersPct?: number;
  insidersPct?: number;
  insiderClusters?: number;
  bundlersPct?: number;
  snipersPct?: number;
  devPct?: number;
  organicScore?: number;
  mintAuthorityActive?: boolean;
  freezeAuthorityActive?: boolean;
  lpLockedPct?: number;
  priceChange24h?: number;
  /** Holder and order-flow stats (Jupiter). */
  market?: MarketStats;
  /** Position in Jupiter's 1h top-trending list (1 = hottest), if listed. */
  jupTrendRank?: number;
  /** When the token was created (Jupiter), epoch ms. */
  tokenCreatedAt?: number;
  /** Market cap in USD (Jupiter). */
  mcapUsd?: number;
  /** GMGN stats, when a GMGN key is set. */
  gmgn?: import('./gmgn').GmgnStats;
  flags: string[];
  errors: string[];
  /** GMGN for this token: arrived, missing (the error), skipped (the check was already Skip) or off (no key). */
  gmgnStatus?: { state: 'ok' | 'missing' | 'skipped' | 'off'; message?: string };
  /** Solana Tracker holder data: when it arrived (`at`), or why there is none (no key, paused, failed, not asked). */
  stStatus?: { state: 'ok' | 'off' | 'paused' | 'missing' | 'none'; at?: number; message?: string };
}

export interface FlowStats {
  priceChange?: number;
  /** % change in holder count over the window. */
  holderChange?: number;
  buyVolume?: number;
  sellVolume?: number;
  numNetBuyers?: number;
  numOrganicBuyers?: number;
}

export interface MarketStats {
  holderCount?: number;
  stats: Partial<Record<'5m' | '1h' | '6h' | '24h', FlowStats>>;
}

export interface RecoverySignal {
  name: string;
  value: string;
  /** Contribution to the score: positive helps recovery, negative hurts. */
  points: number;
  source: string;
}

/** Will a dipped token come back? See recovery.ts. */
export interface RecoveryOutlook {
  /** The score the label comes from: learned when a learned model is active, else hand-set. */
  score: number;
  handScore: number;
  learnedScore?: number;
  /** The 15-minute model's score, once it has learned. */
  learnedScore15?: number;
  /** Pool checks: the entry model's score, and whether it is active (enough scored checks). */
  entryScore?: number;
  entryActive?: boolean;
  /** What the score (and so the label) came from. */
  scoreFrom?: 'hand' | 'learned' | 'hand+entry';
  features: import('./learn').Features;
  label: 'Likely' | 'Uncertain' | 'Unlikely';
  signals: RecoverySignal[];
  /** Falling over the last hour with no higher low. */
  downtrend: boolean;
  holdersShrinking: boolean;
  netSellers: boolean;
  /** Basing or rising, with growing holders or net buying. */
  recovering: boolean;
  seriousRisk: boolean;
  /** Set when holders and net buyers rise while dollar volume leans to selling: the description. */
  accumulation?: string;
  /** Windows the outlook was judged on (tier). */
  windows?: import('./tier').TierWindows;
  /** Nearest Fibonacci / high levels above and below today's price (ratios), and the ATH ratio. */
  refs?: { above?: import('./fib').RefLevel; below?: import('./fib').RefLevel; athRatio?: number };
}

export type Verdict = 'Close' | 'Watch' | 'Hold';

export interface Reason {
  level: Verdict;
  criterion: 'Range' | 'Volume' | 'Fees vs IL' | 'Pool health' | 'Token risk' | 'Recovery' | 'Bookkeeping';
  text: string;
}

/** Recent volume pace from short candles (15s, 1m or 5m), compared with a 30 minute baseline. */
export interface VolumePace {
  source: string;
  /** Set when a refresh failed (rate limit) and these are the last good candles, fetched at this time. */
  fromCacheAt?: number;
  resolutionSec: number;
  recentMinutes: number;
  recentPerMin: number;
  basePerMin: number;
  baseMinutes: number;
  /** Seconds between the newest completed candle's close and now. */
  staleSec: number;
  /** Volume per candle, oldest first, for a sparkline. */
  spark: number[];
  /** Set when this pool is too new and price history came from the token's main pool (its name). */
  borrowedFrom?: string;
  /** Which windows this pace was built for (established tokens use longer ones). */
  windows?: import('./tier').TierWindows;
  /**
   * The recent-vs-baseline ratio that is normal for this time of day (market rhythm, rhythm.ts).
   * 1.3 means the market usually runs 30% busier in the recent window than in the baseline one.
   */
  normal?: number;
  /** Completed candles from the last 6 hours (12h on 5m candles for established tokens), oldest first. */
  candles: { t: number; volume: number; close?: number; high?: number; low?: number }[];
}

export interface Assessment {
  holding: PoolHolding;
  pool?: PoolStats;
  pace?: VolumePace;
  risks: TokenRisk[];
  verdict: Verdict;
  reasons: Reason[];
  /** Projected take-profit, when there is enough candle data. */
  tp?: TpProjection;
  /** Recovery outlook from price action and holder stats. */
  outlook?: RecoveryOutlook;
  /** The token's volume across all DEXes (Jupiter), next to this pool's own. */
  tokenVolume?: TokenVolume;
}

/** Token-wide volume (every DEX pool), USD per minute. */
export interface TokenVolume {
  /** Last 5 minutes. */
  perMin5m: number;
  /** The recent window the trend is judged on: 5 minutes, or 1 hour for established tokens. */
  perMinRecent: number;
  recentMinutes: number;
  /** The baseline before it: the last hour (or the token's life if younger), or 6 hours for established tokens. */
  perMinBase: number;
  baseMinutes: number;
  /** perMinRecent / perMinBase. */
  ratio: number;
  /** At or above the interesting bar (Settings). */
  interesting: boolean;
  /** This pool's own recent volume, USD per minute, when known. */
  poolPerMin?: number;
}

/** Estimated take-profit for an open position. A heuristic: see tp.ts for the method. */
export interface TpProjection {
  /** Projected fees still to come, as % of current position value, before any price haircut. */
  optimisticPct: number;
  /** Optimistic minus the volatility haircut, floored at 0. */
  realisticPct: number;
  /** Price-risk haircut taken off the optimistic figure, % of position value. */
  haircutPct: number;
  /** Minutes to earn the realistic TP at the projected fee rate; undefined if never. */
  minutesToRealistic?: number;
  /** Volume half-life in minutes; undefined when volume is flat or growing. */
  halfLifeMin?: number;
  /** The position's estimated fees per minute now, USD. */
  feesPerMinUsd: number;
  /** Horizon the projection runs to, minutes. */
  horizonMin: number;
  /** Suggested stop loss as a negative % (1.5 sigma adverse move, LP takes about half). */
  stopLossPct: number;
  /** Fully out of range: no fees are projected until price comes back. */
  outOfRange: boolean;
}

/** A wallet you watch for buying and selling (a KOL, a market maker...). Stored in this browser only. */
export interface WatchedWallet {
  address: string;
  name: string;
}
