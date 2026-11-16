/**
 * Close alarm: a Close on a position you hold rings a siren every 30 s (at most 5 times), keeps a
 * sticky notification, flashes the tab and rings the card until you acknowledge it. Pure helpers;
 * the app owns the timers.
 */

export interface Alarm {
  rowId: string;
  pair: string;
  reason: string;
  /** When it went off, epoch ms. */
  t: number;
  /** Sirens played so far, and when the last one played. */
  plays: number;
  lastPlay?: number;
  snoozedUntil?: number;
}

export const ALARM_REPEAT_MS = 30_000;
export const ALARM_MAX_PLAYS = 5;
export const SNOOZE_MS = 10 * 60_000;

/**
 * Inside quiet hours: from `fromHour` up to `toHour` (local, 0-23), wrapping past midnight
 * (22 → 7 covers the night). Off when either is negative or they're equal.
 */
export function inQuietHours(now: Date, fromHour: number, toHour: number): boolean {
  if (fromHour < 0 || toHour < 0 || fromHour === toHour) return false;
  const h = now.getHours() + now.getMinutes() / 60;
  return fromHour < toHour ? h >= fromHour && h < toHour : h >= fromHour || h < toHour;
}

/** Whether an alarm is showing (not snoozed). */
export function alarmActive(a: Alarm, now: number): boolean {
  return !(a.snoozedUntil && now < a.snoozedUntil);
}

/** Whether the siren should play again now. */
export function sirenDue(a: Alarm, now: number): boolean {
  if (!alarmActive(a, now) || a.plays >= ALARM_MAX_PLAYS) return false;
  return a.lastPlay === undefined || now - a.lastPlay >= ALARM_REPEAT_MS;
}

/** The tab icon while an alarm is on: a red dot (palette destructive red), as an SVG data URL. */
export const ALARM_ICON = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="14" fill="#dc2626"/><text x="16" y="22" text-anchor="middle" font-size="18" font-family="sans-serif" font-weight="700" fill="#fff">!</text></svg>')}`;

/** An open card as the tab title sees it. */
export interface TitleCard {
  rowId: string;
  pair: string;
  verdict: 'Close' | 'Watch' | 'Hold';
}

/**
 * Alarms whose position is still open. A closed position drops its alarm (the tab once kept flashing
 * "CLOSE AI-SOL" after AI-SOL was gone). Its verdict doesn't matter: a give-back, sell-off or fast-drop
 * alarm can ring on a card that still says Watch, until you acknowledge it.
 */
export function liveAlarms(alarms: ReadonlyMap<string, Alarm>, cards: readonly TitleCard[]): Map<string, Alarm> {
  const open = new Set(cards.map((c) => c.rowId));
  return new Map([...alarms].filter(([id]) => open.has(id)));
}

/**
 * The tab title from the open cards: an unacknowledged Close alarm flashes (`flashOn` alternates with the
 * plain name), a Close card without one reads "CLOSE …", a Watch card "Watch …", otherwise the plain name.
 */
export function tabTitle(cards: readonly TitleCard[], alarms: readonly Alarm[], base: string, flashOn: boolean): string {
  const more = (n: number) => (n > 1 ? ` +${n - 1}` : '');
  if (alarms.length) return flashOn ? `🔴 CLOSE ${alarms[0].pair}${more(alarms.length)}` : base;
  const close = cards.filter((c) => c.verdict === 'Close');
  if (close.length) return `CLOSE ${close[0].pair}${more(close.length)} · ${base}`;
  const watch = cards.filter((c) => c.verdict === 'Watch');
  if (watch.length) return `Watch ${watch[0].pair}${more(watch.length)} · ${base}`;
  return base;
}

/** An open card as the time stop sees it. */
export interface TimeStopCard {
  rowId: string;
  pair: string;
  /** When the position (or HawkFi run) opened, epoch ms. */
  since?: number;
  pct?: number;
}

/**
 * Cards that reached your time stop and haven't alarmed for it yet (one alarm per position: the key is
 * the card and its open time, so a new position in the same pool alarms again).
 */
export function timeStopsDue(cards: readonly TimeStopCard[], stopMin: number, now: number, fired: ReadonlySet<string>): { rowId: string; key: string; title: string; body: string }[] {
  if (!(stopMin > 0)) return [];
  const out: { rowId: string; key: string; title: string; body: string }[] = [];
  for (const c of cards) {
    if (!c.since || now - c.since < stopMin * 60_000) continue;
    const key = `${c.rowId}@${c.since}`;
    if (fired.has(key)) continue;
    const min = Math.floor((now - c.since) / 60_000);
    const p = c.pct === undefined ? '' : `, ${c.pct >= 0 ? 'up' : 'down'} ${Math.abs(c.pct).toFixed(1)}%`;
    out.push({ rowId: c.rowId, key, title: `Time stop: ${c.pair}`, body: `Open ${min} min${p}. Past your ${stopMin} min time stop: closing around here beat holding on in your history, up or down.` });
  }
  return out;
}

/**
 * Positions up `nudgeMin` minutes in and not yet at the time stop: a soft nudge, once per position.
 * In the HawkFi history, runs up at 20 minutes did better closed then than held on (about +0.17 SOL a run).
 */
export function upNudgesDue(cards: readonly TimeStopCard[], nudgeMin: number, stopMin: number, now: number, fired: ReadonlySet<string>): { rowId: string; key: string; title: string; body: string }[] {
  if (!(nudgeMin > 0)) return [];
  const out: { rowId: string; key: string; title: string; body: string }[] = [];
  for (const c of cards) {
    if (!c.since || c.pct === undefined || c.pct <= 0) continue;
    const age = now - c.since;
    if (age < nudgeMin * 60_000 || (stopMin > 0 && age >= stopMin * 60_000)) continue;
    const key = `${c.rowId}@${c.since}:up`;
    if (fired.has(key)) continue;
    out.push({ rowId: c.rowId, key, title: `Up at ${Math.floor(age / 60_000)} min: ${c.pair}`, body: `Up ${c.pct.toFixed(1)}%. Your runs that were up ${nudgeMin} minutes in did better closed then than held on.${stopMin > 0 ? ` Time stop at ${stopMin} min.` : ''}` });
  }
  return out;
}
