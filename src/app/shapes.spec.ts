import { classifyShape, compareShapes, distancesOf, shapeAdvice, shapeNote, weightsByDistance } from './shapes';
import { shapeWeights } from './sided';

const ratios = Array.from({ length: 60 }, (_, k) => Math.pow(1.01, -(k + 1)));

describe('liquidity shapes', () => {
  it('matches the Pool check weights for SOL-sided ranges, Hybrid included', () => {
    const d = distancesOf(ratios, 100);
    expect(d.slice(0, 3)).toEqual([0, 1, 2]);
    for (const s of ['Spot', 'Curve', 'Bid-Ask', 'Hybrid'] as const) {
      const a = weightsByDistance(s, d);
      const b = shapeWeights(s, 60);
      a.forEach((x, i) => expect(x).toBeCloseTo(b[i], 9));
    }
  });

  it('recognises a position’s shape from its liquidity per bin', () => {
    const d = distancesOf(ratios, 100);
    for (const s of ['Spot', 'Curve', 'Bid-Ask', 'Hybrid'] as const) {
      const liq = weightsByDistance(s, d).map((w, i) => w * 10 * (1 + 0.05 * Math.sin(i)));
      const c = classifyShape(liq, ratios, 100);
      expect(c.shape).toBe(s);
      expect(c.matchPct).toBeGreaterThan(90);
    }
  });

  const base = { ratios, binStep: 100, othersSol: ratios.map(() => 2), valueSol: 1, volumeSolPerMin: 0.5, lpFeePct: 1, sigmaPerMin: 0.004, horizonMin: 240, paths: 100 };

  it('runs every shape and scenario on the same paths, deterministically', () => {
    const a = compareShapes(base)!;
    const b = compareShapes(base)!;
    expect(a.map((r) => r.shape)).toEqual(['Curve', 'Spot', 'Bid-Ask', 'Hybrid']);
    expect(a[0].byScenario.general.netPct).toBe(b[0].byScenario.general.netPct);
    // In a 30% dip a SOL-sided Bid-Ask range buys more of the token lower down than a Curve does.
    const dip = (s: string) => a.find((r) => r.shape === s)!.byScenario.dip.netPct;
    expect(dip('Bid-Ask')).toBeGreaterThan(dip('Curve'));
    // A pump runs away from SOL below the price: nothing changes but a little fee.
    expect(Math.abs(a[0].byScenario.pump.netPct)).toBeLessThan(5);
  });

  it('only suggests a switch that beats the switching cost and holds up in a dip', () => {
    const r = (shape: any, g: number, dip: number) => ({ shape, byScenario: { general: { feesPct: 0, netPct: g, pProfit: 0.5 }, chop: { feesPct: 0, netPct: 0, pProfit: 0.5 }, dip: { feesPct: 0, netPct: dip, pProfit: 0.5 }, pump: { feesPct: 0, netPct: 0, pProfit: 0.5 } } });
    expect(shapeAdvice([r('Curve', 1, -10), r('Hybrid', 3, -8)], 'Curve', 1).switchTo).toBe('Hybrid');
    expect(shapeAdvice([r('Curve', 1, -10), r('Hybrid', 1.5, -8)], 'Curve', 1).switchTo).toBeUndefined();
    expect(shapeAdvice([r('Curve', 1, -10), r('Hybrid', 3, -12)], 'Curve', 1).text).toContain('worse than Curve in a dip');
    expect(shapeAdvice([r('Curve', 3, -10), r('Hybrid', 1, -8)], 'Curve', 1).text).toContain('Keep Curve');
  });
});

describe('shapeNote', () => {
  it('flags a worthwhile switch, says keep otherwise, and carries the advice as the tooltip', () => {
    expect(shapeNote({ current: 'Curve', best: 'Hybrid', switchTo: 'Hybrid', text: 'Consider Hybrid: …' })).toEqual({ text: '→ Hybrid', tone: 'switch', title: 'Consider Hybrid: …' });
    expect(shapeNote({ current: 'Curve', best: 'Curve', text: "Keep Curve: it's the best of the four for today's hold." }).text).toBe('✓ best');
    expect(shapeNote({ current: 'Spot', best: 'Hybrid', text: 'Keep Spot: Hybrid is only 0.4% better…' }).text).toBe('keep');
    expect(shapeNote({ current: 'Spot', best: 'Hybrid', text: 'Keep Spot: Hybrid is only 0.4% better…' }).tone).toBe('keep');
    expect(shapeNote({ best: 'Bid-Ask', text: "Best over today's hold: Bid-Ask." }).text).toBe('best: Bid-Ask');
  });
});
