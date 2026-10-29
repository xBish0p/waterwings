import { TestBed } from '@angular/core/testing';
import { MeteoraService } from './meteora.service';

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
