import type { LpKind } from '../known-lps/known-lps';
import { Flow, FlowReading, flowLevel, flowOver, flowText } from './lp-flow';

const M = 60_000;
const read = (t: number, otherSol: number, opened: [string, string][] = [], closed: [string, string][] = []): FlowReading => ({ t, positions: 0, otherSol, ownSol: 0, ownUnread: 0, opened, closed });
const kind = (o: string): LpKind => (o.startsWith('scalp') ? 'scalper' : o.startsWith('win') ? 'known' : 'other');
const flow = (o: Partial<Flow>): Flow => ({ spanMin: 15, opened: 0, closed: 0, rebalances: 0, scalperOpened: 0, scalperClosed: 0, knownIn: 0, knownOut: 0, netSol: 0, netPct: 0, ...o });

describe('LP flow', () => {
  it('counts opens and closes after the window start, known and scalpers apart, and the liquidity change', () => {
    const r = [
      read(0, 100),
      read(5 * M, 110, [['p4', 'b']]),
      read(10 * M, 90, [['p5', 'win2'], ['p6', 'scalp1']], [['p2', 'win1'], ['p3', 'scalp2']]),
      read(15 * M, 75, [['p7', 'c']]),
    ];
    expect(flowOver(r, 15 * M, 15, kind)).toEqual({ spanMin: 15, opened: 3, closed: 1, rebalances: 0, scalperOpened: 1, scalperClosed: 1, knownIn: 1, knownOut: 1, netSol: -25, netPct: -25 });
    // The 5-minute window starts at the 10-minute reading: only the last open counts.
    const short = flowOver(r, 15 * M, 5, kind)!;
    expect([short.opened, short.closed, short.netSol]).toEqual([1, 0, -15]);
    expect(short.netPct).toBeCloseTo(-16.67, 2);
  });

  it('nets a close and reopen by the same owner within 3 minutes into a rebalance; a real exit still counts', () => {
    const r = [read(0, 100), read(6 * M, 100, [], [['old', 'hawk'], ['x', 'gone']]), read(8 * M, 100, [['new', 'hawk']]), read(15 * M, 100, [['late', 'gone']])];
    const f = flowOver(r, 15 * M, 15, kind)!;
    expect(f.rebalances).toBe(1);
    // "gone" reopened 9 minutes later: an exit and a new entry, not a rebalance.
    expect([f.opened, f.closed]).toEqual([1, 1]);
  });

  it('waits until a window is mostly covered', () => {
    const r = [read(0, 100), read(10 * M, 120)];
    expect(flowOver(r, 10 * M, 15, kind)).toBeUndefined();
    expect(flowOver(r, 10 * M, 10, kind)?.netPct).toBe(20);
  });

  it('calls the momentum from liquidity, with the LP count for smaller moves', () => {
    expect(flowLevel(undefined, flow({ netPct: 12 }))).toBe('entering');
    expect(flowLevel(undefined, flow({ netPct: 4, opened: 4, closed: 1 }))).toBe('entering');
    expect(flowLevel(undefined, flow({ netPct: 4, opened: 1, scalperOpened: 20, rebalances: 9 }))).toBe('steady');
    expect(flowLevel(undefined, flow({ netPct: -11 }))).toBe('leaving');
    expect(flowLevel(undefined, flow({ netPct: -4, closed: 3 }))).toBe('leaving');
    expect(flowLevel(undefined, flow({ netPct: -21 }))).toBe('leaving-fast');
    expect(flowLevel(flow({ netPct: -10 }), flow({ netPct: -6 }))).toBe('leaving-fast');
    expect(flowLevel(undefined, undefined)).toBeUndefined();
  });

  it('writes the line', () => {
    expect(flowText('leaving', flow({ opened: 1, closed: 9, netPct: -25.4, knownOut: 2, rebalances: 4, scalperOpened: 4, scalperClosed: 3 }))).toBe('LPs leaving: +1 / −9 in 15m, −25% liquidity · 2 known out · 4 rebalances · scalpers +4/−3');
    expect(flowText('steady', flow({ spanMin: 5.2, netPct: 0.4 }))).toBe('LPs steady: +0 / −0 in 5m, +0% liquidity');
  });
});
