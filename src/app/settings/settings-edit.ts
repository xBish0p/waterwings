import type { ApiKeys, Thresholds } from '../models';

/** The keys on the Data keys box. */
export type KeyName = 'jupiter' | 'solanaTracker' | 'solanaRpc' | 'gmgn';

/** Thresholds with one value changed; a value that isn't a finite number leaves them as they were. */
export function withThreshold(t: Thresholds, key: keyof Thresholds, value: number): Thresholds {
  return Number.isFinite(value) ? { ...t, [key]: value } : t;
}

/** Keys with one key changed, trimmed. */
export function withKey(k: ApiKeys, key: KeyName, value: string): ApiKeys {
  return { ...k, [key]: value.trim() };
}

/** "7 Oct" for an epoch-seconds time; "–" without one. */
export function dayText(s: number | undefined): string {
  return s ? new Date(s * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '–';
}
