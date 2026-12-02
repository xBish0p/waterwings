/**
 * Runs `fn` with the element once it exists: now, or on a later try (every `everyMs`, up to `tries`).
 * For jumps into a tab that loads when first opened (Settings is deferred), where the element may
 * not be there yet on the first open.
 */
export function whenEl(id: string, fn: (el: HTMLElement) => void, tries = 40, everyMs = 50): void {
  const el = document.getElementById(id);
  if (el) return fn(el);
  if (tries > 1) setTimeout(() => whenEl(id, fn, tries - 1, everyMs), everyMs);
}
