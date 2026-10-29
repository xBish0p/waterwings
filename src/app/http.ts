import { RateGate, RateLimited } from './rate-gate';
import { recordCall } from './usage';

/** No request waits longer than this: a hung connection fails instead of holding up a check. */
export const REQUEST_TIMEOUT_MS = 30_000;

/** GET a JSON document, with a readable error that names the host when it fails. */
export async function getJson<T>(url: string, headers: Record<string, string> = {}): Promise<T> {
  const host = new URL(url).host;
  let res: Response;
  try {
    res = await fetch(url, { headers: { accept: 'application/json', ...headers }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch (e) {
    recordCall(url, 'failed');
    if ((e as Error)?.name === 'TimeoutError') throw new Error(`Could not reach ${host} (timed out).`);
    throw new Error(`Could not reach ${host} (network or CORS).`);
  }
  recordCall(url, res.status === 429 ? 'limited' : res.ok ? 'sent' : 'failed');
  if (!res.ok) throw new Error(`${host} answered ${res.status}.`);
  return res.json() as Promise<T>;
}

/**
 * Solana RPC: the public RPC first (through the app's /solana-rpc proxy), with your own RPC from
 * Settings (e.g. Helius) as the backup. One gate per endpoint:
 * - public: about 4 a second, 4 at a time; after a 429 it pauses (1s, doubling up to 30s);
 * - backup: up to 7 a second, 6 at a time (Helius free tier allows 10).
 * When the public RPC refuses or fails a call, that call is sent to the backup straight away and
 * the backup goes first for the next 10 seconds (while the public limit resets). The backup is only
 * used while its credit budget allows (RpcBudgetService); otherwise everything waits on public.
 */
export const rpcGate = new RateGate('Solana RPC', { perMinute: 240, concurrent: 4, minGapMs: 120, pauseMs: 1000, maxPauseMs: 30_000 });
export const backupGate = new RateGate('Backup RPC', { perMinute: 420, concurrent: 6, minGapMs: 80, pauseMs: 1000, maxPauseMs: 30_000 });

/** The app's proxy to the public RPC. */
export const PUBLIC_RPC = '/solana-rpc';

export interface RpcBackup {
  /** The backup RPC URL (never logged or shown). */
  url(): string;
  /** Whether the backup may be used now (credit budget). */
  allowed(): boolean;
  /** Counts a call sent to the backup. */
  spend(method: string): void;
}
let backup: RpcBackup | undefined;
/** Until when the backup goes first (after the public RPC refused). */
let backupFirstUntil = 0;
/**
 * How long the backup goes first after a public refusal: the public RPC's limits are per 10
 * seconds, so after that the public RPC is tried again (a longer spell spends backup credits for
 * nothing).
 */
export const BACKUP_FIRST_MS = 10_000;
/** Calls answered by each RPC, and failovers, since the app opened. */
export const rpcStats = { public: 0, backup: 0, failovers: 0 };

export function setRpcBackup(b: RpcBackup | undefined): void {
  backup = b;
}

/** Back to public-first now (tests, or a new backup URL). */
export function resetRpcFailover(): void {
  backupFirstUntil = 0;
}

/** A refusal or failure worth trying the other RPC for: rate limited, unreachable or a server error. */
function transient(e: unknown): boolean {
  return e instanceof RateLimited || /answered (429|5\d\d)|Could not reach/.test(String((e as Error)?.message));
}

/**
 * POST a JSON body and read a JSON reply, with the same readable errors as getJson. JSON-RPC
 * bodies sent to the public RPC go through the failover above; other RPC URLs through the public
 * gate with retries after its pauses (`retryDelaysMs` fixes the pauses, for tests).
 */
export async function postJson<T>(url: string, body: unknown, retryDelaysMs?: number[]): Promise<T> {
  const rpcMethods = Array.isArray(body) ? body.map((b) => String(b?.method ?? '')) : body && typeof body === 'object' && 'method' in body ? [String((body as { method?: unknown }).method ?? '')] : [];
  const sendTo = (to: string) => async (): Promise<T> => {
    const host = new URL(to, location.href).host;
    const record = (o: 'sent' | 'limited' | 'failed') => (rpcMethods.length ? rpcMethods.forEach((m) => recordCall(to, o, m)) : recordCall(to, o));
    let res: Response;
    try {
      res = await fetch(to, {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (e) {
      record('failed');
      throw new Error(`Could not reach ${host} (${(e as Error)?.name === 'TimeoutError' ? 'timed out' : 'network or CORS'}).`);
    }
    record(res.status === 429 ? 'limited' : res.ok ? 'sent' : 'failed');
    if (!res.ok) throw new Error(`${host} answered ${res.status}.`);
    return res.json() as Promise<T>;
  };
  if (!(body && typeof body === 'object' && 'jsonrpc' in body)) return sendTo(url)();
  const key = JSON.stringify(body);
  const b = backup;
  const backupUrl = url === PUBLIC_RPC && b ? b.url() : '';
  if (backupUrl && b!.allowed()) {
    const method = String((body as { method?: unknown }).method ?? '');
    const viaBackup = async (): Promise<T> => {
      const v = await withRetries(backupGate, `b ${key}`, () => {
        b!.spend(method);
        return sendTo(backupUrl)();
      }, retryDelaysMs);
      rpcStats.backup++;
      return v;
    };
    if (Date.now() < backupFirstUntil) {
      try {
        return await viaBackup();
      } catch (e) {
        if (!transient(e)) throw e;
        // The backup refused too: try the public RPC below.
      }
    }
    try {
      const v = await rpcGate.run<T>(`p ${key}`, sendTo(url), { failFast: true }, (e) => /answered 429/.test(String((e as Error)?.message)));
      rpcStats.public++;
      return v;
    } catch (e) {
      if (!transient(e)) throw e;
      backupFirstUntil = Date.now() + BACKUP_FIRST_MS;
      rpcStats.failovers++;
      return viaBackup();
    }
  }
  const v = await withRetries(rpcGate, `p ${url} ${key}`, sendTo(url), retryDelaysMs);
  rpcStats.public++;
  return v;
}

/** A call through a gate, tried again after the gate's pause up to 3 times on a 429. */
async function withRetries<T>(gate: RateGate, key: string, send: () => Promise<T>, retryDelaysMs?: number[]): Promise<T> {
  const tries = (retryDelaysMs ?? [0, 0, 0]).length;
  for (let attempt = 0; ; attempt++) {
    try {
      return await gate.run<T>(key, send, {}, (e) => {
        const limit = /answered 429/.test(String((e as Error)?.message));
        if (limit && retryDelaysMs) gate.trip(retryDelaysMs[attempt] ?? 0, true);
        return limit && !retryDelaysMs;
      });
    } catch (e) {
      const limit = e instanceof RateLimited || /answered 429/.test(String((e as Error)?.message));
      if (!limit || attempt >= tries) throw e instanceof RateLimited ? new Error(`${gate.host} answered 429.`) : e;
    }
  }
}
