import { RateGate, RateLimited } from './rate-gate';

/** GET a JSON document, with a readable error that names the host when it fails. */
export async function getJson<T>(url: string, headers: Record<string, string> = {}): Promise<T> {
  const host = new URL(url).host;
  let res: Response;
  try {
    res = await fetch(url, { headers: { accept: 'application/json', ...headers } });
  } catch {
    throw new Error(`Could not reach ${host} (network or CORS).`);
  }
  if (!res.ok) throw new Error(`${host} answered ${res.status}.`);
  return res.json() as Promise<T>;
}

/**
 * Solana RPC calls (the app's /solana-rpc proxy to the public RPC, or your own RPC) share one gate:
 * about 4 a second, 4 at a time, identical requests in flight shared, and after a 429 everyone
 * pauses together (1s, doubling up to 30s) instead of each call retrying into the limit.
 */
export const rpcGate = new RateGate('Solana RPC', { perMinute: 240, concurrent: 4, minGapMs: 120, pauseMs: 1000, maxPauseMs: 30_000 });

/**
 * Your own RPC URL (Settings) allows more than the public one: sized for Helius's free tier
 * (10 requests a second; kept at 7 to leave room). The public RPC stays at about 4 a second.
 */
export function setRpcLimits(customRpc: boolean): void {
  rpcGate.configure(customRpc ? { perMinute: 420, concurrent: 6, minGapMs: 80 } : { perMinute: 240, concurrent: 4, minGapMs: 120 });
}

/**
 * POST a JSON body and read a JSON reply, with the same readable errors as getJson. JSON-RPC
 * bodies go through rpcGate; a 429 pauses the gate and the call is tried again up to 3 times
 * (`retryDelaysMs` fixes the pauses, for tests).
 */
export async function postJson<T>(url: string, body: unknown, retryDelaysMs?: number[]): Promise<T> {
  const host = new URL(url, location.href).host;
  const send = async (): Promise<T> => {
    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    } catch {
      throw new Error(`Could not reach ${host} (network or CORS).`);
    }
    if (!res.ok) throw new Error(`${host} answered ${res.status}.`);
    return res.json() as Promise<T>;
  };
  if (!(body && typeof body === 'object' && 'jsonrpc' in body)) return send();
  const tries = (retryDelaysMs ?? [0, 0, 0]).length;
  const key = `${url} ${JSON.stringify(body)}`;
  for (let attempt = 0; ; attempt++) {
    try {
      return await rpcGate.run<T>(key, send, {}, (e) => {
        const limit = /answered 429/.test(String((e as Error)?.message));
        if (limit && retryDelaysMs) rpcGate.trip(retryDelaysMs[attempt] ?? 0, true);
        return limit && !retryDelaysMs;
      });
    } catch (e) {
      const limit = e instanceof RateLimited || /answered 429/.test(String((e as Error)?.message));
      if (!limit || attempt >= tries) throw e instanceof RateLimited ? new Error(`${host} answered 429.`) : e;
    }
  }
}
