/**
 * SOL in USD, robust to rate limits: Jupiter first, CoinGecko as a backup, and the last good price
 * (up to 30 minutes old) when both fail. Jupiter's free price endpoint answers 429 when several
 * copies of the app share one IP, which used to blank every TP, SL and shape.
 */

const SOL = 'So11111111111111111111111111111111111111112';
const MAX_AGE_MS = 30 * 60_000;
/** A price this fresh is reused without asking again (refreshes ask every minute; SOL moves little in 2). */
const REUSE_MS = 2 * 60_000;

export type FetchJson = (url: string) => Promise<any>;

export class SolPrice {
  private last?: { usd: number; at: number };

  constructor(
    private readonly fetchJson: FetchJson,
    private readonly now: () => number = Date.now,
  ) {}

  async get(): Promise<number> {
    if (this.last && this.now() - this.last.at < REUSE_MS) return this.last.usd;
    const sources: (() => Promise<number>)[] = [
      async () => Number((await this.fetchJson(`https://lite-api.jup.ag/price/v3?ids=${SOL}`))?.[SOL]?.usdPrice),
      async () => Number((await this.fetchJson('https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd'))?.solana?.usd),
    ];
    for (const source of sources) {
      try {
        const usd = await source();
        if (usd > 0 && Number.isFinite(usd)) {
          this.last = { usd, at: this.now() };
          return usd;
        }
      } catch {
        // Next source.
      }
    }
    return this.last && this.now() - this.last.at < MAX_AGE_MS ? this.last.usd : 0;
  }
}
