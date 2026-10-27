import { postJson } from './http';

describe('postJson', () => {
  afterEach(() => {
    (window as any).fetch = originalFetch;
  });
  const originalFetch = window.fetch;

  it('retries a rate-limited (429) call, then succeeds', async () => {
    let calls = 0;
    (window as any).fetch = async () => {
      calls++;
      return calls < 3 ? new Response('', { status: 429 }) : new Response('{"ok":1}', { status: 200 });
    };
    expect(await postJson<any>('http://rpc.test/', { jsonrpc: '2.0', id: 1, method: 'a' }, [0, 0, 0])).toEqual({ ok: 1 });
    expect(calls).toBe(3);
  });

  it('gives up after the retries with a readable error', async () => {
    (window as any).fetch = async () => new Response('', { status: 429 });
    await expectAsync(postJson('http://rpc.test/', { jsonrpc: '2.0', id: 1, method: 'b' }, [0, 0])).toBeRejectedWithError('rpc.test answered 429.');
  });
});
