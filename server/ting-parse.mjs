// Pulls Solana addresses out of a Ting (@tiiding_bot) alert: from known site links (which also say
// whether the address is a pool or a token), from link entities and inline buttons, then from the
// plain text. Pure, so it can be tuned against real alerts later without touching Telegram.

const B58 = '[1-9A-HJ-NP-Za-km-z]{32,44}';
const ADDRESS = new RegExp(`\\b${B58}\\b`, 'g');

/** Known link shapes: [pattern, what the address is, site]. */
const LINKS = [
  [new RegExp(`meteora\\.ag/(?:dlmm|pools|dammv2|pool)/(${B58})`, 'i'), 'pool', 'meteora'],
  [new RegExp(`gmgn\\.ai/sol/token/(?:[A-Za-z0-9_]+_)?(${B58})`, 'i'), 'token', 'gmgn'],
  [new RegExp(`dexscreener\\.com/solana/(${B58})`, 'i'), 'unknown', 'dexscreener'],
  [new RegExp(`jup\\.ag/(?:swap/[A-Za-z0-9]+-|tokens/)(${B58})`, 'i'), 'token', 'jupiter'],
  [new RegExp(`birdeye\\.so/token/(${B58})`, 'i'), 'token', 'birdeye'],
  [new RegExp(`solscan\\.io/token/(${B58})`, 'i'), 'token', 'solscan'],
  [new RegExp(`solscan\\.io/account/(${B58})`, 'i'), 'unknown', 'solscan'],
  [new RegExp(`pump\\.fun/(?:coin/)?(${B58})`, 'i'), 'token', 'pump.fun'],
];

/**
 * @param {{ text?: string, urls?: string[] }} msg  message text plus every URL from link entities
 *   and inline buttons
 * @returns {{ address: string, kind: 'pool' | 'token' | 'unknown', from: string }[]} in order of
 *   confidence: pools from links, tokens from links, then bare addresses from the text
 */
export function parseAlert(msg) {
  const out = [];
  const seen = new Map();
  const add = (address, kind, from) => {
    const prev = seen.get(address);
    if (prev) {
      // A later, more specific source upgrades an "unknown".
      if (prev.kind === 'unknown' && kind !== 'unknown') Object.assign(prev, { kind, from });
      return;
    }
    const row = { address, kind, from };
    seen.set(address, row);
    out.push(row);
  };
  const sources = [...(msg.urls ?? []), msg.text ?? ''];
  for (const s of sources) {
    for (const [re, kind, site] of LINKS) {
      const g = new RegExp(re.source, 'gi');
      for (const m of s.matchAll(g)) add(m[1], kind, site);
    }
  }
  for (const m of (msg.text ?? '').matchAll(ADDRESS)) add(m[0], 'unknown', 'text');
  // Pools first, then tokens, then unknowns; stable within each group.
  const rank = { pool: 0, token: 1, unknown: 2 };
  return out.sort((a, b) => rank[a.kind] - rank[b.kind]);
}

/** URLs from a GramJS message: text-link entities and inline keyboard buttons. */
export function urlsOf(message) {
  const urls = [];
  for (const e of message?.entities ?? []) if (e?.url) urls.push(e.url);
  for (const row of message?.replyMarkup?.rows ?? []) for (const b of row?.buttons ?? []) if (b?.url) urls.push(b.url);
  return urls;
}
