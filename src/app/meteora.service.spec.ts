import { TestBed } from '@angular/core/testing';
import { MeteoraService, effectiveFeePct, realizedFeePct } from './meteora.service';

const pool = (address: string, tvl: number) => ({ address, tvl, volume: {}, fee_tvl_ratio: {}, pool_config: { base_fee_pct: 1 } });

describe('MeteoraService batching', () => {
  let calls: string[];
  let failBatch: boolean;
  let svc: MeteoraService;

  beforeEach(() => {
    calls = [];
    failBatch = false;
    spyOn(window, 'fetch').and.callFake((async (input: RequestInfo | URL) => {
      const url = String(input);
      // Only Meteora's API counts (not a request left running by an earlier spec).
      if (!url.startsWith('https://dlmm.datapi.meteora.ag')) return new Response('[]', { status: 200 });
      calls.push(url);
      if (url.includes('filter_by=')) {
        if (failBatch) return new Response('{}', { status: 500 });
        // Answers only A and B: C must fall back to its own request.
        return new Response(JSON.stringify({ data: [pool('A', 1), pool('B', 2)] }), { status: 200 });
      }
      if (url.includes('/historical')) return new Response(JSON.stringify({ events: [{ eventType: 'add', blockTime: 100, poolAddress: 'P' }, { eventType: 'add', blockTime: 200, poolAddress: 'P' }] }), { status: 200 });
      const addr = url.split('/pools/')[1];
      return new Response(JSON.stringify(pool(addr, 3)), { status: 200 });
    }) as typeof fetch);
    svc = TestBed.inject(MeteoraService);
  });

  it('shares one positions-list read per pool and one events read per position between callers', async () => {
    const list = await Promise.all([svc.poolPnl('P', 'O'), svc.poolPositions('P', 'O'), svc.poolPnl('P', 'O')]);
    expect(list.length).toBe(3);
    expect(calls.filter((u) => u.includes('/pnl?')).length).toBe(1);
    await Promise.all([svc.history('X'), svc.positionOpened('X'), svc.lastLiquidityChange('X')]);
    expect(calls.filter((u) => u.includes('/positions/X/historical')).length).toBe(1);
    // A newer read when asked for one.
    await svc.poolPnl('P', 'O', 0);
    expect(calls.filter((u) => u.includes('/pnl?')).length).toBe(2);
  });

  it('asks for pools requested together in one call, and the missing one on its own', async () => {
    const [a, b, c] = await Promise.all([svc.pool('A'), svc.pool('B'), svc.pool('C')]);
    expect([a.tvl, b.tvl, c.tvl]).toEqual([1, 2, 3]);
    expect(calls.filter((u) => u.includes('filter_by=')).length).toBe(1);
    expect(decodeURIComponent(calls[0])).toContain('pool_address=[A,B,C]');
    expect(calls.filter((u) => u.endsWith('/pools/C')).length).toBe(1);
    expect(calls.length).toBe(2);
  });

  it('falls back to one request per pool when the batch fails', async () => {
    failBatch = true;
    const [a, b] = await Promise.all([svc.pool('A'), svc.pool('B')]);
    expect([a.tvl, b.tvl]).toEqual([3, 3]);
    expect(calls.length).toBe(3);
  });

  it('a single pool is asked for directly', async () => {
    await svc.pool('A');
    expect(calls).toEqual(['https://dlmm.datapi.meteora.ag/pools/A']);
  });

  it('open time and last change share one history request', async () => {
    const [opened, last] = await Promise.all([svc.positionOpened('X'), svc.lastLiquidityChange('X')]);
    expect(opened.openedAt).toBe(100);
    expect(last).toBe(200);
    expect(calls.length).toBe(1);
  });
});

describe('fee rate for estimates', () => {
  // A pool whose "current fee" field (0.3%) is below its 1% base fee, earning about 1.1% of volume.
  const p = { dynamic_fee_pct: 0.3, pool_config: { base_fee_pct: 1 }, fees: { '1h': 286, '4h': 2715 }, volume: { '1h': 26940, '4h': 140000 } };

  it('off: the current-fee field, never below the base fee', () => {
    expect(effectiveFeePct(p, false)).toBe(1);
    expect(effectiveFeePct({ ...p, dynamic_fee_pct: 1.4 }, false)).toBe(1.4);
    expect(effectiveFeePct({ pool_config: { base_fee_pct: 5 } }, false)).toBe(5);
  });

  it('on: the higher of the base fee and what the pool earned in the last hour (else 4h), at most 10%', () => {
    expect(realizedFeePct(p)).toBeCloseTo(1.06, 2);
    expect(effectiveFeePct(p, true)).toBeCloseTo(1.06, 2);
    expect(effectiveFeePct({ ...p, fees: { '1h': 10 } }, true)).toBe(1);
    expect(effectiveFeePct({ ...p, fees: { '4h': 2715 }, volume: { '1h': 500, '4h': 140000 } }, true)).toBeCloseTo(1.94, 2);
    expect(effectiveFeePct({ ...p, fees: { '1h': 9000 } }, true)).toBe(10);
  });
});
