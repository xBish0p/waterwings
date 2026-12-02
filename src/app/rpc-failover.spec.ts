import { PUBLIC_RPC, postJson, resetRpcFailover, rpcGate, backupGate, rpcStats, setRpcBackup } from './http';
import { rpcCredits } from './rpc-budget.service';

describe('RPC failover', () => {
  const originalFetch = window.fetch;
  let hits: string[];
  let publicStatus: number;
  let spent: string[];
  let allowed: boolean;

  beforeEach(() => {
    hits = [];
    spent = [];
    publicStatus = 200;
    allowed = true;
    rpcGate.pausedUntil = 0;
    backupGate.pausedUntil = 0;
    resetRpcFailover();
    (window as any).fetch = async (url: string) => {
      // Only this spec's two RPCs count: a request left running by an earlier spec (a journal or
      // candles read) mustn't show up as a backup hit.
      if (url !== PUBLIC_RPC && !url.startsWith('https://backup.test')) return new Response('[]', { status: 200 });
      const which = url === PUBLIC_RPC ? 'public' : 'backup';
      hits.push(which);
      if (which === 'public' && publicStatus !== 200) return new Response('', { status: publicStatus });
      return new Response(JSON.stringify({ result: which }), { status: 200 });
    };
    setRpcBackup({ url: () => 'https://backup.test/?api-key=secret', allowed: () => allowed, spend: (m) => spent.push(m) });
  });

  afterEach(() => {
    (window as any).fetch = originalFetch;
    setRpcBackup(undefined);
    rpcGate.pausedUntil = 0;
  });

  it('uses the public RPC while it answers', async () => {
    const r = await postJson<any>(PUBLIC_RPC, { jsonrpc: '2.0', id: 1, method: 'getAccountInfo', params: ['a'] });
    expect(r.result).toBe('public');
    expect(spent).toEqual([]);
  });

  it('sends a refused call to the backup at once, then goes backup-first while the public limit resets', async () => {
    publicStatus = 429;
    const before = rpcStats.failovers;
    const r = await postJson<any>(PUBLIC_RPC, { jsonrpc: '2.0', id: 1, method: 'getSignaturesForAddress', params: ['b'] });
    expect(r.result).toBe('backup');
    expect(hits).toEqual(['public', 'backup']);
    expect(spent).toEqual(['getSignaturesForAddress']);
    expect(rpcStats.failovers).toBe(before + 1);
    // Straight to the backup while the public limit resets.
    publicStatus = 200;
    hits = [];
    expect((await postJson<any>(PUBLIC_RPC, { jsonrpc: '2.0', id: 1, method: 'getAccountInfo', params: ['c'] })).result).toBe('backup');
    expect(hits).toEqual(['backup']);
  });

  it('stays on the public RPC when the backup is over budget', async () => {
    allowed = false;
    publicStatus = 500;
    await expectAsync(postJson(PUBLIC_RPC, { jsonrpc: '2.0', id: 1, method: 'getAccountInfo', params: ['d'] }, [0])).toBeRejectedWithError(/answered 500/);
    expect(hits.every((h) => h === 'public')).toBeTrue();
    expect(spent).toEqual([]);
  });

  it('counts 10 credits for the pool-bins read, 1 for the rest, and never shows the backup URL in errors', async () => {
    expect(rpcCredits('getProgramAccounts')).toBe(10);
    expect(rpcCredits('getTransaction')).toBe(1);
    publicStatus = 429;
    (window as any).fetch = async () => new Response('', { status: 503 });
    const e = await postJson(PUBLIC_RPC, { jsonrpc: '2.0', id: 1, method: 'getAccountInfo', params: ['e'] }).catch((x) => x);
    expect(String((e as Error).message)).not.toContain('secret');
  });
});
