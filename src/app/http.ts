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

/** POST a JSON body and read a JSON reply, with the same readable errors as getJson. */
export async function postJson<T>(url: string, body: unknown): Promise<T> {
  const host = new URL(url, location.href).host;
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
}
