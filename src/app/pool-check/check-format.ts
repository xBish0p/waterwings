// Formatting helpers the Pool check tab shows with. Copies of App's (app.ts keeps its own until WP-5).

/** "1.234 SOL", "−0.0123 SOL": four decimals under 0.1. */
export const sol = (n: number): string => `${n >= 0 ? '' : '−'}${Math.abs(n).toFixed(Math.abs(n) < 0.1 ? 4 : 3)} SOL`;

/** Minutes as "45m", or hours from 90 minutes ("1.5h"). */
export const mins = (m: number): string => (m < 90 ? `${Math.round(m)}m` : `${(m / 60).toFixed(1)}h`);

/** A time in the browser's local format. */
export const when = (t: number): string => new Date(t).toLocaleString();

/** Meteora-style pool label: "100 bin · 2% fee", with the current dynamic fee when it differs. */
export function poolLabel(binStep: number, base?: number, dynamic?: number): string {
  const fee = base ? ` · ${+base.toFixed(2)}% fee` : '';
  const now = dynamic && base && Math.abs(dynamic - base) > 0.005 ? ` (${+dynamic.toFixed(2)}% now)` : '';
  return `${binStep} bin${fee}${now}`;
}

/** If an icon image can't load, show its text label instead. */
export function iconFailed(e: Event): void {
  const img = e.target as HTMLImageElement;
  img.hidden = true;
  const label = img.nextElementSibling as HTMLElement | null;
  if (label) label.hidden = false;
}
