import { alertFor, horizonCall, liveCall, livePaceRatio, volumeTrend } from './monitor';
import { Assessment, DEFAULT_THRESHOLDS, RecoveryOutlook, VolumePace } from './models';

const END = 1_800_000_000;
/** 30 one-minute candles: `before` per minute, then `after` per minute for the last `n` minutes. */
const pace = (before: number, after: number, n = 10): VolumePace => ({
  source: 't', resolutionSec: 60, recentMinutes: 2, recentPerMin: after, basePerMin: before, baseMinutes: 30, staleSec: 0, spark: [],
  candles: Array.from({ length: 30 }, (_, i) => ({ t: END - (29 - i) * 60, volume: i >= 30 - n ? after : before })),
});
const outlook = (patch: Partial<RecoveryOutlook> = {}): RecoveryOutlook => ({
  score: 50, handScore: 50, features: {} as any, label: 'Uncertain', signals: [], downtrend: false, holdersShrinking: false,
  netSellers: false, recovering: false, seriousRisk: false, ...patch,
});
const card = (verdict: Assessment['verdict'], o?: RecoveryOutlook): Assessment =>
  ({ verdict, reasons: [{ level: verdict, criterion: 'Volume', text: `${verdict} reason` }], outlook: o, risks: [], holding: {} as any } as Assessment);
const t = DEFAULT_THRESHOLDS;

describe('live monitoring', () => {
  it('describes the short volume trend', () => {
    expect(volumeTrend(pace(100, 60))!.text).toBe('volume down 40% in the last 10 min');
    expect(volumeTrend(pace(100, 210, 5))!.text).toBe('volume back up 2.1× in 5 min');
    expect(volumeTrend(pace(100, 100))!.text).toContain('steady');
  });

  it('never closes on volume alone', () => {
    expect(liveCall(card('Hold', outlook({ label: 'Likely', score: 70 })), 0.2, undefined, t).level).toBe('Watch');
  });

  it('says Close soon when volume leaves and the rest is borderline', () => {
    expect(liveCall(card('Hold', outlook()), 0.2, undefined, t).level).toBe('Close soon');
  });

  it('closes when volume leaves and price or holders agree', () => {
    const c = liveCall(card('Hold', outlook({ holdersShrinking: true })), 0.2, undefined, t);
    expect(c.level).toBe('Close');
    expect(c.reason).toContain('holders leaving');
  });

  it('follows the card when the card already says Close or Watch', () => {
    expect(liveCall(card('Close'), 1.2, undefined, t).level).toBe('Close');
    expect(liveCall(card('Watch'), 1.2, undefined, t).level).toBe('Watch');
    expect(liveCall(card('Hold'), 1.2, undefined, t).level).toBe('Stay');
  });

  it('warns early, escalates, and announces volume returning', () => {
    const stay = liveCall(card('Hold'), 1, undefined, t);
    const fading = liveCall(card('Hold'), 0.6, volumeTrend(pace(100, 60)), t);
    expect(fading.level).toBe('Watch');
    expect(alertFor('KIM-SOL', stay, fading)!.kind).toBe('fading');
    const soon = liveCall(card('Hold', outlook()), 0.2, undefined, t);
    expect(alertFor('KIM-SOL', fading, soon)!.kind).toBe('close-soon');
    const back = liveCall(card('Hold'), 1.3, volumeTrend(pace(100, 210, 5)), t);
    expect(alertFor('KIM-SOL', soon, back)!.kind).toBe('returning');
    expect(alertFor('KIM-SOL', back, back)).toBeUndefined();
  });
});

describe('live pace', () => {
  it('compares the last 5 minutes with the 30 before', () => {
    // 40 minutes: 100/min, then 50/min for the last 5.
    const p = { ...pace(100, 50, 5), candles: Array.from({ length: 40 }, (_, i) => ({ t: END - (39 - i) * 60, volume: i >= 35 ? 50 : 100 })) };
    expect(livePaceRatio(p)).toBeCloseTo(0.5, 6);
  });

  it('titles a Watch from the last full check as Watch, not volume fading', () => {
    const steady = volumeTrend(pace(100, 100));
    const call = liveCall(card('Watch'), 1, steady, t);
    expect(call.cause).toBe('check');
    const al = alertFor('A-SOL', liveCall(card('Hold'), 1, steady, t), call)!;
    expect(al.kind).toBe('watch');
    expect(al.title).toBe('Watch: A-SOL');
    expect(al.title).not.toContain('fading');
  });

  it('gives a position younger than the minimum age no fading heads-up, but still Close signals', () => {
    const now = 2_000_000_000_000;
    const young = (v: Assessment['verdict'], o?: RecoveryOutlook) => ({ ...card(v, o), holding: { openedAt: now - 4 * 60_000 } as any }) as Assessment;
    expect(liveCall(young('Hold'), 0.6, undefined, t, now).level).toBe('Stay');
    expect(liveCall(young('Hold', outlook({ holdersShrinking: true })), 0.2, undefined, t, now).level).toBe('Close');
    const older = { ...card('Hold'), holding: { openedAt: now - 60 * 60_000 } as any } as Assessment;
    expect(liveCall(older, 0.6, undefined, t, now).level).toBe('Watch');
  });
});

describe('sliding horizon live call', () => {
  const band = { band: 3 as const, resolutionSec: 900, recentMin: 60, baselineMin: 1440, label: '15m' };
  const drift = (z: number, ratio: number) => ({ z, ratio, pctile: 0.01, n: 96, recentVolume: 1, medianVolume: 1 });
  const up = { dir: 'up' as const, aboveEma: true };
  const down = { dir: 'down' as const, aboveEma: false, flippedAt: 1000 };

  it('calls a quiet spell inside the pool’s normal drift normal, not fading', () => {
    const c = horizonCall(card('Hold'), { band, drift: drift(-1.2, 0.6), trend: up, quietStreak: 0 }, 2000);
    expect(c.level).toBe('Stay');
    expect(c.reason).toContain('normal for this pool');
  });

  it('needs the drop to persist before it says fading, and keeps it a Watch while the trend is up', () => {
    expect(horizonCall(card('Hold'), { band, drift: drift(-3.5, 0.2), trend: up, quietStreak: 1 }, 2000).level).toBe('Stay');
    const c = horizonCall(card('Hold'), { band, drift: drift(-3.5, 0.2), trend: up, quietStreak: 2 }, 2000);
    expect(c.level).toBe('Watch');
    expect(c.reason).toContain("down 80% vs this pool's 24h median over the last 1h, 3.5× its usual swing (15m candles); trend intact");
  });

  it('says Close soon when volume leaves and the trend turns down, and stays quiet while waiting for recovery', () => {
    const r = { band, drift: drift(-3.5, 0.2), trend: down, quietStreak: 3 };
    const c = horizonCall(card('Hold'), r, 1000 + 40 * 60);
    expect(c.level).toBe('Close soon');
    expect(c.reason).toContain('Trend down on 15m, flipped 40m ago, under the 20 EMA');
    expect(horizonCall(card('Hold'), { ...r, waiting: true }, 2000).level).toBe('Stay');
    expect(horizonCall(card('Close'), { ...r, waiting: true }, 2000).level).toBe('Close');
  });
});
