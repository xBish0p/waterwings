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

// ---- The token stats in an alert's text (Ting's own figures, as shown on GMGN).

/** "$183.61K" / "1.71K" / "96.4" → number. */
function amount(s) {
  const m = /^([\d.,]+)\s*([KMB]?)$/i.exec(s.trim());
  if (!m) return undefined;
  const n = Number(m[1].replace(/,/g, ''));
  return Number.isFinite(n) ? n * ({ K: 1e3, M: 1e6, B: 1e9 }[m[2].toUpperCase()] ?? 1) : undefined;
}

/** "55m" / "2h" / "3d" → minutes. */
function minutes(s) {
  const m = /^(\d+(?:\.\d+)?)\s*([smhdw])$/i.exec(s.trim());
  return m ? Number(m[1]) * { s: 1 / 60, m: 1, h: 60, d: 1440, w: 10080 }[m[2].toLowerCase()] : undefined;
}

/**
 * The stats line of a Ting alert, as fields: market cap, 5-minute volume, fees collected so far
 * (SOL), liquidity, launchpad, age, holders, bot % and top-holder %. The crown figure ("👑 1/349")
 * is kept as written, since its meaning isn't known. Missing parts are left out.
 * @param {string} text
 */
export function parseFields(text) {
  const t = text ?? '';
  const pick = (re) => re.exec(t)?.[1];
  const f = {
    mcapUsd: amount(pick(/MCap\s*\$([\d.,]+\s*[KMB]?)/i) ?? ''),
    vol5mUsd: amount(pick(/5m Vol\s*\$([\d.,]+\s*[KMB]?)/i) ?? ''),
    feesSol: amount(pick(/Fees\s*([\d.,]+\s*[KMB]?)\s*SOL/i) ?? ''),
    liqUsd: amount(pick(/Liq\s*\$([\d.,]+\s*[KMB]?)/i) ?? ''),
    launchpad: pick(/launchpad\s+([^\s·]+)/i),
    ageMin: minutes(pick(/\bage\s+(\d+(?:\.\d+)?\s*[smhdw])\b/i) ?? ''),
    holders: amount(pick(/holders\s+([\d.,]+\s*[KMB]?)/i) ?? ''),
    botsPct: amount(pick(/bots\s+([\d.]+)%/i) ?? ''),
    topPct: amount(pick(/\btop\s+([\d.]+)%/i) ?? ''),
    crown: pick(/👑\s*([^\s·]+)/u),
  };
  return Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined));
}

/** Age buckets the fee percentiles are taken within: [from, to) in minutes, and a label. */
export const AGE_BUCKETS = [
  [0, 60, 'under 1h'],
  [60, 360, '1-6h'],
  [360, 1440, '6-24h'],
  [1440, Infinity, 'over 24h'],
];

/** Fewer stored alerts than this in an age bucket and no Low / High tag is given. */
export const MIN_BUCKET = 8;

/**
 * Fees for age: fees collected per hour of the token's age. Each alert gets the percentile of its
 * fees per hour among all stored alerts in the same age bucket; the bottom quarter is tagged 'low',
 * the top quarter 'high'. Display only. (Fees as a % of market cap needs a SOL price, so the app
 * works that out.)
 * @param {{ id: number, fields: ReturnType<typeof parseFields> }[]} alerts
 * @returns {Map<number, { feesPerHour: number, bucket: string, bucketN: number, pctile: number, tag?: 'low' | 'high' }>}
 */
export function feeTags(alerts) {
  const rows = alerts
    .filter((a) => a.fields.feesSol !== undefined && a.fields.ageMin !== undefined)
    .map((a) => {
      // Ages under 15 minutes count as 15, so a brand-new token's rate isn't blown up.
      const feesPerHour = a.fields.feesSol / (Math.max(a.fields.ageMin, 15) / 60);
      const bucket = AGE_BUCKETS.find(([lo, hi]) => a.fields.ageMin >= lo && a.fields.ageMin < hi)[2];
      return { id: a.id, feesPerHour, bucket };
    });
  const byBucket = new Map();
  for (const r of rows) byBucket.set(r.bucket, [...(byBucket.get(r.bucket) ?? []), r.feesPerHour]);
  const out = new Map();
  for (const r of rows) {
    const all = byBucket.get(r.bucket);
    const below = all.filter((v) => v < r.feesPerHour).length;
    const same = all.filter((v) => v === r.feesPerHour).length;
    const pctile = all.length > 1 ? (below + (same - 1) / 2) / (all.length - 1) : 0.5;
    const tag = all.length < MIN_BUCKET ? undefined : pctile <= 0.25 ? 'low' : pctile >= 0.75 ? 'high' : undefined;
    out.set(r.id, {
      feesPerHour: r.feesPerHour,
      bucket: r.bucket,
      bucketN: all.length,
      pctile,
      ...(tag ? { tag } : {}),
    });
  }
  return out;
}
