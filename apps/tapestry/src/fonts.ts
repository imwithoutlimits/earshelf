/**
 * Fonts: only Inter loads at start. Literata arrives in its own chunk when a passage opens, and
 * on the first idle moment after start (the Home verse is reading text), so the first screen
 * carries the smallest possible font payload without blocking on it.
 */
let literata: Promise<unknown> | null = null;

export function ensureReadingFonts(): Promise<unknown> {
  if (!literata) literata = import('@fontsource-variable/literata').catch(() => { /* the fallback serif keeps everything readable */ });
  return literata;
}

/** Called once after the app has painted: fetches the reading family without holding up the start. */
export function idleReadingFonts(): void {
  const start = () => void ensureReadingFonts();
  if ('requestIdleCallback' in window) (window as Window & { requestIdleCallback: (fn: () => void) => number }).requestIdleCallback(start);
  else setTimeout(start, 1500);
}
