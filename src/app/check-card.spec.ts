import { CHECK_ORDER, CardInputs, MIN_PAST, balance, checkCard, confidence, weightOf } from './check-card';
import { Assessment, Reason, RecoverySignal } from './models';
import { HorizonCall } from './poolcheck';

// Three made-up pools, like the mockups: a clear Open, a clear Don't open and a mixed Wait.
const sig = (name: string, value: string, points: number): RecoverySignal => ({ name, value, points, source: 'test' });
const reason = (level: Reason['level'], criterion: Reason['criterion'], text: string): Reason => ({ level, criterion, text });
const call = (c: HorizonCall['call'], extra: Partial<HorizonCall> = {}): HorizonCall => ({ call: c, reasons: [], scoreFrom: 'hand', ...extra });
const pace = { candles: [{ t: 0, close: 1 }, { t: 3600, close: 1 }], resolutionSec: 60 };

function assessment(o: { reasons?: Reason[]; signals?: RecoverySignal[]; extra?: Record<string, unknown>; outlook?: Record<string, unknown> }): Assessment {
  return {
    holding: { poolAddress: 'P', binStep: 100, tokenXMint: 'M', tokenYMint: 'So11111111111111111111111111111111111111112' },
    reasons: o.reasons ?? [],
    risks: [],
    pace,
    pool: { baseFeePct: 5, tvl: 100_000 },
    outlook: { score: 50, label: 'Uncertain', signals: o.signals ?? [], seriousRisk: false, ...o.outlook },
    ...o.extra,
  } as unknown as Assessment;
}

const base = (a: Assessment, quick: HorizonCall, hold?: HorizonCall): CardInputs => ({ a, quick, hold, fallback: quick.call, tpWindowMin: 20, holdMinPProfit: 0.6 });

const OPEN = base(
  assessment({
    reasons: [reason('Hold', 'Volume', 'Volume is spiking: 2.1× normal.')],
    signals: [sig('Price trend 1h', '+5%/h', 10), sig('Lows', 'higher low (basing)', 12), sig('Buy/sell 1h', '1.40×', 8), sig('Net buyers 1h', '40', 4)],
    outlook: { recovering: true },
  }),
  call('Go', { gainPct: 6.2 }),
  call('Caution', { pProfit: 0.71, gainPct: 3 }),
);

const SKIP = base(
  assessment({
    reasons: [reason('Close', 'Volume', 'Volume is leaving: down 73%. Confirmed by: price, holders.'), reason('Watch', 'Token risk', 'RUG: snipers hold 6.0% of supply.')],
    signals: [sig('Price trend 1h', '-6%/h', -10), sig('Lows', 'lower low', -12), sig('Buy/sell 1h', '0.60×', -8)],
    outlook: { netSellers: true, downtrend: true },
  }),
  call('Skip', { gainPct: 0.8 }),
  call('Skip', { pProfit: 0.62, gainPct: 1 }),
);

const WAIT = base(
  assessment({
    reasons: [reason('Hold', 'Volume', 'Busy token: $10k/min.'), reason('Watch', 'Volume', 'Volume is fading: down 73%.')],
    signals: [sig('Price trend 1h', '-3%/h', -10), sig('Lows', 'lower low', -12), sig('Holders 1h', '+0.5%', 6), sig('Net buyers 1h', '12', 4)],
    outlook: { downtrend: true },
  }),
  call('Caution', { gainPct: 1.4 }),
  call('Caution', { pProfit: 0.94, gainPct: 7.3 }),
);

describe('check card', () => {
  it('always has the same five rows in the same order', () => {
    for (const i of [OPEN, SKIP, WAIT, base(assessment({ signals: [] }), call('Caution'))]) {
      expect(checkCard(i).rows.map((r) => r.area)).toEqual([...CHECK_ORDER]);
    }
  });

  it('a clear Open: every counted check for, the setup-worthy summary, no flip', () => {
    const c = checkCard({ ...OPEN, past: { right: 24, total: 35 } });
    expect(c.word).toBe('Open');
    expect(c.rows.filter((r) => !r.displayOnly).map((r) => r.pull)).toEqual(['for', 'for', 'for', 'for']);
    expect(c.bar).toEqual({ forPct: 100, againstPct: 0 });
    expect(c.summary).toMatch(/^[A-Z].*\.$/);
    expect(c.summary).toContain('price is making higher lows');
    expect(c.flip).toBeUndefined();
    expect(c.confidence.level).toBe('High');
    expect(c.long?.word).toBe('Wait');
    expect(c.long?.caveat).toBe('Stay past 30 minutes only while volume holds.');
  });

  it("a clear Don't open: against, a flip to Wait, and the simulation caveat names the downtrend", () => {
    const c = checkCard({ ...SKIP, past: { right: 83, total: 112 } });
    expect(c.word).toBe("Don't open");
    expect(c.rows[0]).toEqual(jasmine.objectContaining({ area: 'Volume', pull: 'against', weight: 3, phrase: 'Leaving fast' }));
    expect(c.rows[1].pull).toBe('against');
    expect(c.rows[2].pull).toBe('against');
    expect(c.summary).toBe('Volume is leaving fast and price keeps making lower lows.');
    expect(c.flip?.to).toBe('Wait');
    expect(c.flip?.items).toContain('volume stops falling for 15 minutes');
    expect(c.flip?.items).toContain('price makes a higher low on the 1-minute chart');
    expect(c.confidence.level).toBe('High');
    expect(c.confidence.basis).toContain("Past Don't open calls were down at 20 min 74% of the time (112 checks).");
    expect(c.long?.caveat).toBe("Likely too high: the simulation can't see the downtrend.");
  });

  it('a mixed Wait: split checks give Low confidence and a flip to Open', () => {
    const c = checkCard({ ...WAIT, past: { right: 32, total: 61 } });
    expect(c.word).toBe('Wait');
    expect(c.rows[0]).toEqual(jasmine.objectContaining({ pull: 'mixed', phrase: 'Busy, but fading' }));
    expect(c.rows[1].pull).toBe('against');
    expect(c.rows[4]).toEqual(jasmine.objectContaining({ area: 'Fee edge', pull: 'mixed', phrase: 'Only +1.4% in 20 min' }));
    expect(c.flip?.to).toBe('Open');
    expect(c.summary).toMatch(/^[A-Z]/);
    expect(c.confidence.level).not.toBe('High');
  });

  it('Other LPs is shown with a direction but never counts in the bar', () => {
    const lps = { owners: 11, scored: 11, known: 3, yours: 0, knownAutomated: 0, automated: 0, scalpers: 0, pending: 0 };
    const c = checkCard({ ...SKIP, lps });
    const row = c.rows.find((r) => r.area === 'Other LPs')!;
    expect(row).toEqual(jasmine.objectContaining({ pull: 'for', weight: 0, displayOnly: true, phrase: '3 proven LPs in' }));
    expect(c.bar).toEqual(checkCard(SKIP).bar);
    expect(checkCard({ ...SKIP, lps, saved: true }).rows[3].phrase).toBe('Not saved with this check');
  });

  it('serious token risk leads the summary and offers no flip', () => {
    const a = assessment({ signals: [sig('Token risk', 'serious', -25)], outlook: { seriousRisk: true } });
    const c = checkCard(base(a, call('Skip', { gainPct: 4 })));
    expect(c.summary).toContain('serious risk flag');
    expect(c.flip).toBeUndefined();
  });

  it('rows with no data say so and are left out of the bar', () => {
    const a = { holding: { poolAddress: 'P' }, reasons: [], risks: [] } as unknown as Assessment;
    const c = checkCard(base(a, call('Caution')));
    expect(c.rows.map((r) => r.pull)).toEqual(['none', 'none', 'none', 'none', 'none']);
    expect(c.bar).toBeUndefined();
    expect(c.confidence.level).toBe('Low');
  });

  it('confidence: few past checks are shown but cannot make it High', () => {
    const rows = checkCard(OPEN).rows;
    const few = confidence('Go', rows, { right: 9, total: 10 });
    expect(few.level).toBe('Medium');
    expect(few.basis).toContain('Based on only 10');
    expect(confidence('Go', rows, { right: 40, total: MIN_PAST + 10 }).level).toBe('High');
    expect(confidence('Go', rows, { right: 10, total: MIN_PAST + 10 }).level).toBe('Low');
  });

  it('weights and the bar: cut-offs, and both ways split half and half', () => {
    expect([weightOf(5), weightOf(6), weightOf(12), weightOf(13)]).toEqual([1, 2, 2, 3]);
    const bar = balance([
      { area: 'Volume', pull: 'for', weight: 3, phrase: '', detail: [] },
      { area: 'Price', pull: 'mixed', weight: 2, phrase: '', detail: [] },
      { area: 'Holders', pull: 'against', weight: 1, phrase: '', detail: [] },
      { area: 'Other LPs', pull: 'against', weight: 0, phrase: '', detail: [], displayOnly: true },
    ]);
    expect(bar).toEqual({ forPct: 67, againstPct: 33 });
  });
});
