/** Links out to the sites a position lives on. */

/** GMGN's page for a token. */
export const gmgnUrl = (mint: string) => `https://gmgn.ai/sol/token/${mint}`;

/** Meteora's page for a DLMM pool. */
export const meteoraUrl = (pool: string) => `https://app.meteora.ag/dlmm/${pool}`;

/** HawkFi's page for a Meteora DLMM pool (the same pool address). */
export const hawkfiUrl = (pool: string) => `https://www.hawkfi.ag/meteora/${pool}`;

/** Where to open a held position's pool: HawkFi for a HawkFi wallet, else Meteora. */
export function poolLink(pool: string, hawkfi: boolean | undefined): { site: 'HawkFi' | 'Meteora'; url: string; icon: string } {
  return hawkfi
    ? { site: 'HawkFi', url: hawkfiUrl(pool), icon: 'icons/hawkfi.png' }
    : { site: 'Meteora', url: meteoraUrl(pool), icon: 'icons/meteora.png' };
}

/** Where to open a checked pool (no wallet of its own): HawkFi if you track any HawkFi wallet, else Meteora. */
export function checkPoolLink(pool: string, wallets: { hawkfi?: boolean }[]): ReturnType<typeof poolLink> {
  return poolLink(pool, wallets.some((w) => w.hawkfi));
}

/** Whether a check's calls deserve a link to the pool: any Open or Wait call (not when it's all Skip). */
export function worthOpening(calls: (string | undefined)[]): boolean {
  return calls.some((c) => c === 'Go' || c === 'Caution');
}

const SOL_MINT = 'So11111111111111111111111111111111111111112';

/** The non-SOL token of a pool, for links (the X token when neither side is SOL). */
export const tokenMint = (h: { tokenXMint: string; tokenYMint: string }): string =>
  h.tokenYMint === SOL_MINT ? h.tokenXMint : h.tokenXMint === SOL_MINT ? h.tokenYMint : h.tokenXMint;
