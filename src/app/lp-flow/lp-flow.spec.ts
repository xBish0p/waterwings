import { FlowSnapshot, OwnerKind, binPriceSol, flowLevel, flowOver, flowText, ownBinPriceSol, Flow } from './lp-flow';

const M = 60_000;
const snap = (t: number, otherSol: number, positions: [string, string][]): FlowSnapshot => ({ t, otherSol, positions: new Map(positions) });
const kind = (o: string): OwnerKind => (o.startsWith('bot') ? 'bot' : o.startsWith('win') ? 'known' : 'other');
const flow = (o: Partial<Flow>): Flow => ({ spanMin: 15, opened: 0, closed: 0, botOpened: 0, botClosed: 0, knownIn: 0, knownOut: 0, netSol: 0, netPct: 0, ...o });

describe('LP flow', () => {
  it('values bins at their own price, so a swap inside a bin changes nothing', () => {
    // binStep 100 at bin 0: price 1. 5 SOL + 5 tokens = 10; swapped to 8 SOL + 2 tokens = 10.
    const before = binPriceSol(new Map([[0, { x: 5_000_000_000n, y: 5_000_000_000n }]]), 100, true);
    const after = binPriceSol(new Map([[0, { x: 2_000_000_000n, y: 8_000_000_000n }]]), 100, true);
    expect(before).toBeCloseTo(10, 9);
    expect(after).toBeCloseTo(10, 9);
  });

  it('values bins in SOL when SOL is the X token', () => {
    // Bin 0 at price 1: 3 SOL (x) + 1 token (y) = 4.
    expect(binPriceSol(new Map([[0, { x: 3_000_000_000n, y: 1_000_000_000n }]]), 100, false)).toBeCloseTo(4, 9);
  });

  it('takes your share of each bin from your position shares', () => {
    const bins = new Map([[0, { x: 0n, y: 10_000_000_000n, supply: 1000n }], [1, { x: 0n, y: 10_000_000_000n, supply: 1000n }]]);
    expect(ownBinPriceSol(bins, [{ lower: 0, shares: [250n, 500n] }], 100, true)).toBeCloseTo(7.5, 6);
  });

  it('counts opens and closes by kind and the liquidity change over the window', () => {
    const now = 15 * M;
    const snaps = [
      snap(0, 100, [['p1', 'a'], ['p2', 'win1'], ['p3', 'bot1']]),
      snap(5 * M, 110, [['p1', 'a'], ['p2', 'win1'], ['p3', 'bot1'], ['p4', 'b']]),
      snap(now, 75, [['p1', 'a'], ['p5', 'win2'], ['p6', 'bot1'], ['p7', 'c']]),
    ];
    const f = flowOver(snaps, now, 15, kind)!;
    expect(f).toEqual({ spanMin: 15, opened: 2, closed: 1, botOpened: 1, botClosed: 1, knownIn: 1, knownOut: 1, netSol: -25, netPct: -25 });
    // The 5-minute window starts at the 5-minute snapshot.
    expect(flowOver(snaps, now, 5, kind)).toBeUndefined();
    expect(flowOver(snaps, now, 10, kind)!.netSol).toBe(-35);
  });

  it('waits until a window is mostly covered', () => {
    const snaps = [snap(0, 100, []), snap(10 * M, 120, [])];
    expect(flowOver(snaps, 10 * M, 15, kind)).toBeUndefined();
    expect(flowOver(snaps, 10 * M, 10, kind)?.netPct).toBe(20);
  });

  it('calls the momentum from liquidity, with the LP count for smaller moves; bots never count', () => {
    expect(flowLevel(undefined, flow({ netPct: 12 }))).toBe('entering');
    expect(flowLevel(undefined, flow({ netPct: 4, opened: 4, closed: 1 }))).toBe('entering');
    expect(flowLevel(undefined, flow({ netPct: 4, opened: 1, botOpened: 20 }))).toBe('steady');
    expect(flowLevel(undefined, flow({ netPct: -11 }))).toBe('leaving');
    expect(flowLevel(undefined, flow({ netPct: -4, closed: 3 }))).toBe('leaving');
    expect(flowLevel(undefined, flow({ netPct: -21 }))).toBe('leaving-fast');
    expect(flowLevel(flow({ netPct: -10 }), flow({ netPct: -6 }))).toBe('leaving-fast');
    expect(flowLevel(undefined, undefined)).toBeUndefined();
  });

  it('writes the line', () => {
    expect(flowText('leaving', flow({ opened: 1, closed: 9, netPct: -25.4, knownOut: 2, botOpened: 4, botClosed: 3 }))).toBe('LPs leaving: +1 / −9 in 15m, −25% liquidity · 2 known out · bots +4/−3');
    expect(flowText('steady', flow({ spanMin: 5.2, netPct: 0.4 }))).toBe('LPs steady: +0 / −0 in 5m, +0% liquidity');
  });
});
