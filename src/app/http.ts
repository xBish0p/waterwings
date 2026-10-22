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
 * POST a JSON body and read a JSON reply, with the same readable errors as getJson. Solana RPC
 * calls go through here: a 429 (the public RPC's rate limit) is retried after 1, 2 and 4 seconds.
 */
export async function postJson<T>(url: string, body: unknown, retryDelaysMs = [1000, 2000, 4000]): Promise<T> {
  const host = new URL(url, location.href).host;
  for (let attempt = 0; ; attempt++) {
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
    if (res.status === 429 && attempt < retryDelaysMs.length) {
      await new Promise((ok) => setTimeout(ok, retryDelaysMs[attempt]));
      continue;
    }
    if (!res.ok) throw new Error(`${host} answered ${res.status}.`);
    return res.json() as Promise<T>;
  }
}
