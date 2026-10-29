import { UsageLedger, classify, reuseKey } from './usage';

describe('usage ledger', () => {
  it('names the source and purpose of a call, without addresses', () => {
    expect(classify('https://api.geckoterminal.com/api/v2/networks/solana/pools/P/ohlcv/minute?aggregate=1&limit=10&currency=usd')).toEqual({ source: 'GeckoTerminal', purpose: '1m candles' });
    expect(classify('/api/journal/gt/pools/P/ohlcv/minute?aggregate=5&limit=160&currency=usd&_p=0')).toEqual({ source: 'GeckoTerminal', purpose: '5m candles' });
    expect(classify('https://dlmm.datapi.meteora.ag/pools?page_size=3&filter_by=x')).toEqual({ source: 'Meteora', purpose: 'pools (batched)' });
    expect(classify('https://lite-api.jup.ag/tokens/v2/search?query=A,B')).toEqual({ source: 'Jupiter', purpose: 'token (batched)' });
    expect(classify('/solana-rpc', 'getTransaction')).toEqual({ source: 'Solana RPC', purpose: 'getTransaction' });
    expect(classify('/api/journal/predictions')).toEqual({ source: 'Journal server (this machine)', purpose: 'predictions' });
    expect(reuseKey('Solana RPC', 'p {"jsonrpc":"2.0","method":"getMultipleAccounts"}')).toEqual({ url: 'rpc', method: 'getMultipleAccounts' });
  });

  it('counts per hour and since opened', () => {
    let t = 0;
    const l = new UsageLedger(() => t);
    l.record('S', 'a', 'sent');
    l.record('S', 'a', 'cached', 2);
    t = 61 * 60_000;
    l.record('S', 'b', 'limited');
    const [row] = l.report();
    expect(row.all).toEqual({ sent: 1, cached: 2, limited: 1, failed: 0 });
    // The first minute has rolled out of the last hour.
    expect(row.hour).toEqual({ sent: 0, cached: 0, limited: 1, failed: 0 });
    expect(l.hourSpanMin()).toBe(60);
  });
});
