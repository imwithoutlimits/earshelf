/**
 * Font loading strategy: Inter is the interface face and arrives with the first paint.
 * The reading face (Literata) belongs to the reader, and the condensed display face belongs
 * to short chrome titles, so both wait until the browser is idle — they never sit between
 * the person's tap and the first paint. @fontsource keeps font-display: swap on every face,
 * so text renders in the fallback immediately and settles when the real face arrives.
 */

let readingFace: Promise<unknown> | null = null;
let optionalFaces: Promise<unknown> | null = null;

/** The Literata variable face: needed by the reader (and the serif wordmark). Loads once. */
export function ensureReadingFonts(): Promise<unknown> {
  if (!readingFace) readingFace = import('@fontsource-variable/literata');
  return readingFace;
}

/** Barlow Condensed: short poster-like titles only, never required for a first paint. */
export function loadOptionalFonts(): Promise<unknown> {
  if (!optionalFaces) optionalFaces = Promise.all([
    import('@fontsource/barlow-condensed/600.css'),
    import('@fontsource/barlow-condensed/700.css'),
  ]);
  return optionalFaces;
}

/** Called once after the app mounts: reading face first (the reader could open any moment), then the rest. */
export function idleLoadFonts() {
  const start = () => { void ensureReadingFonts().then(() => loadOptionalFonts()); };
  if (typeof requestIdleCallback === 'function') requestIdleCallback(start, { timeout: 4000 });
  else setTimeout(start, 1500);
}
