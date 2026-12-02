import type { Thresholds } from '../models';

/** One number on the Settings page: its threshold key, what it does and its unit. */
export interface ThresholdField {
  key: keyof Thresholds;
  label: string;
  unit: string;
}

/** A Settings box of thresholds; `open` boxes start unfolded. */
export interface ThresholdGroup {
  title: string;
  open: boolean;
  fields: ThresholdField[];
}

/** Every threshold shown in Settings, in the order they appear within their box. */
export const THRESHOLD_FIELDS: ThresholdField[] = [
  { key: 'outOfRangeHours', label: 'Close when out of range for', unit: 'hours' },
  { key: 'maxRecoveryDays', label: 'Close when fees need longer than this to recover a loss', unit: 'days' },
  { key: 'feeRecoveryWatchHours', label: 'Watch for a loss only when fees need longer than this to recover it (quicker: shown as information)', unit: 'hours' },
  { key: 'refreshSeconds', label: 'Refresh automatically every', unit: 'sec (0 = off)' },
  { key: 'multiSourceHours', label: 'Pools list: alerts from different sources within this long mark a token "2 sources" or more', unit: 'hours' },
  { key: 'liveVolumeSeconds', label: 'Fast volume check on open positions every', unit: 'sec (0 = off)' },
  { key: 'alertSound', label: 'Play a sound with alerts', unit: '1 = on, 0 = off' },
  { key: 'closeAlarm', label: 'Close alarm: siren every 30 s until acknowledged, sticky notification, flashing tab', unit: '1 = on, 0 = off' },
  { key: 'quietFromHour', label: 'Quiet hours for the Close alarm sound: from', unit: 'hour 0-23 (-1 = off)' },
  { key: 'quietToHour', label: '...to', unit: 'hour 0-23' },
  { key: 'personalStopPct', label: 'Your stop: a position this far down, fees in (shown on cards; the Pool check plans and simulates with it)', unit: '% (0 = off: the volatility SL)' },
  { key: 'personalStopMin', label: 'Your time stop (cards, their clock and the alarm): close after', unit: 'minutes (0 = off; 30 = half an hour, 120 = 2h)' },
  { key: 'upNudgeMin', label: 'Soft nudge when a position is up this far in, before the time stop (one chime, no siren)', unit: 'minutes (0 = off)' },
  { key: 'timeStopAlarm', label: 'Time stop alarm: siren, flashing tab and a notification when a position reaches your time stop, up or down (once per position)', unit: '1 = on, 0 = off' },
  { key: 'giveBackMinPct', label: 'Give-back alarm: once a position has been this far up (fees in)…', unit: '% (0 = off)' },
  { key: 'giveBackSharePct', label: '…alarm when it has given back this share of its peak', unit: '% of the peak (0 = off)' },
  { key: 'hawkfiFeePct', label: 'HawkFi fee on collected fees (estimate, for the wallet figures)', unit: '%' },
  { key: 'skipHeldAlerts', label: 'Alerts about a pool I hold don\u2019t start a Pool check (shown on the position card instead); the first alert about another pool of a token I hold still does', unit: '1 = on, 0 = check anyway' },
  { key: 'alertMaxAgeMin', label: 'An alert older than this when its turn comes is marked expired instead of checked (Check anyway on the Pools card)', unit: 'minutes (0 = check all)' },
  { key: 'alertRecheckMin', label: 'A pool checked this recently isn\u2019t checked again for a new alert (it shares that check)', unit: 'minutes' },
  { key: 'feeRealized', label: 'Fee estimates use what the pool actually earned (fees ÷ volume, last hour), never below its base fee', unit: '1 = on, 0 = the higher of the base fee and Meteora current-fee field' },
  { key: 'horizonAlerts', label: 'Judge volume on a sliding horizon: live alerts and card verdicts (candles grow with time held, vs each pool’s own normal)', unit: '1 = on, 0 = old fixed windows' },
  { key: 'volumeFadeClosePct', label: 'Close when recent volume pace is below the 4h pace by', unit: '%' },
  { key: 'volumeFadeWatchPct', label: 'Watch when it is below by', unit: '%' },
  { key: 'volumeSpikeMultiple', label: 'Call it a spike when recent pace is at least', unit: '× the 4h pace' },
  { key: 'clusterWatchPct', label: 'A holder cluster alone is a Watch from', unit: '% of supply' },
  { key: 'clusterStrongWallets', label: 'A holder cluster counts as strong from', unit: 'wallets' },
  { key: 'clusterStrongPct', label: '...holding together at least', unit: '% of supply' },
  { key: 'exitCoordWallets', label: 'Cluster / sniper selling means Close from', unit: 'wallets in 10 min' },
  { key: 'exitCoordPct', label: '...or when they sell', unit: '% of their bag in 10 min' },
  { key: 'slBufferPct', label: 'Suggested SL sits under the range bottom by', unit: '%' },
  { key: 'plannedHoldHours', label: 'Planned hold (flag an SL fees can’t win back within it)', unit: 'hours' },
  { key: 'assumeSl', label: 'I set stop-losses in HawkFi (1 = yes, 0 = no)', unit: '' },
  { key: 'shapeSwitchCostPct', label: 'Switching a position’s shape costs about', unit: '% (close + reopen)' },
  { key: 'holdMinPProfit', label: 'Hold (1–4h) Open needs a chance of profit of', unit: '%' },
  { key: 'holdMaxAvgLossPct', label: '...and an average result no worse than minus', unit: '%' },
  { key: 'watchedSellBagPct', label: 'A watched wallet selling means Close from', unit: '% of its bag in 10 min' },
  { key: 'watchedSellSupplyPct', label: '...or', unit: '% of supply in 10 min' },
  { key: 'interestingVolumePerMin', label: 'Token volume (all DEXes) is interesting from', unit: 'USD/min' },
  { key: 'minFeeApr', label: 'Watch when the fee APR is under', unit: '%' },
  { key: 'minAlertAgeMin', label: 'No low-fee or volume-fading Watch on positions younger than', unit: 'minutes' },
  { key: 'rerangeMarginPct', label: 'Re-range or wait: call it only when one side wins by at least', unit: '% of the position' },
  { key: 'rugScoreClose', label: 'Close when RugCheck risk score is at least', unit: '/100' },
  { key: 'concentrationPct', label: 'Watch when holders, insiders, bundlers or snipers hold', unit: '% of supply' },
  { key: 'tpWindowMin', label: 'TP: best reasonable gain within', unit: 'minutes' },
  { key: 'tpPercentile', label: 'TP: percentile of simulated peaks (higher = more ambitious)', unit: 'th' },
  { key: 'tpHorizonHours', label: 'Pool check: look ahead (time in range, SL)', unit: 'hours' },
  { key: 'establishedMcapUsd', label: 'Judge on longer windows from a market cap of', unit: 'USD' },
  { key: 'establishedAgeDays', label: '...or a token age of', unit: 'days' },
  { key: 'recoveryLikelyScore', label: 'Recovery outlook is Likely from a score of', unit: '/100' },
  { key: 'recoveryUnlikelyScore', label: 'Recovery outlook is Unlikely at a score of', unit: '/100 or less' },
  { key: 'recoverPct', label: 'Track record counts a dip as recovered at a return of at least', unit: '%' },
];

/** Groups the fields into Settings boxes; anything not listed lands under Advanced. */
export function thresholdGroups(fields: ThresholdField[] = THRESHOLD_FIELDS): ThresholdGroup[] {
  const groups: { title: string; keys: string[]; open?: boolean }[] = [
    { title: 'Alerts and refresh', keys: ['refreshSeconds', 'multiSourceHours', 'liveVolumeSeconds', 'alertSound', 'closeAlarm', 'quietFromHour', 'quietToHour', 'horizonAlerts', 'interestingVolumePerMin', 'skipHeldAlerts', 'alertMaxAgeMin', 'alertRecheckMin', 'hawkfiFeePct'], open: true },
    { title: 'Entry: Quick and Hold calls', keys: ['tpWindowMin', 'tpPercentile', 'tpHorizonHours', 'holdMinPProfit', 'holdMaxAvgLossPct', 'shapeSwitchCostPct', 'feeRealized'] },
    { title: 'Exit: SL and sell-offs', keys: ['personalStopPct', 'personalStopMin', 'timeStopAlarm', 'upNudgeMin', 'giveBackMinPct', 'giveBackSharePct', 'slBufferPct', 'plannedHoldHours', 'assumeSl', 'exitCoordWallets', 'exitCoordPct', 'watchedSellBagPct', 'watchedSellSupplyPct', 'clusterWatchPct', 'clusterStrongWallets', 'clusterStrongPct'] },
    { title: 'Close rules for open positions', keys: ['outOfRangeHours', 'maxRecoveryDays', 'feeRecoveryWatchHours', 'volumeFadeClosePct', 'volumeFadeWatchPct', 'volumeSpikeMultiple', 'minFeeApr', 'minAlertAgeMin', 'rerangeMarginPct', 'rugScoreClose', 'concentrationPct'] },
  ];
  const listed = new Set(groups.flatMap((g) => g.keys));
  const byKey = new Map(fields.map((f) => [f.key as string, f]));
  return [
    ...groups.map((g) => ({ title: g.title, open: !!g.open, fields: g.keys.map((k) => byKey.get(k)).filter((f) => !!f) })),
    { title: 'Advanced', open: false, fields: fields.filter((f) => !listed.has(f.key)) },
  ];
}

/** The Settings boxes, built once. */
export const THRESHOLD_GROUPS: ThresholdGroup[] = thresholdGroups();
