/**
 * Fonts: only Inter loads at start. The reading families (Literata, plus the condensed display
 * used by the dark look's chrome) arrive in their own chunk the first time the Reader opens,
 * so the first screen carries the smallest possible font payload. The browser falls back to the
 * system serif (see --font-reading in the design tokens) for the few chrome words that use the
 * reading family before the chunk arrives.
 */
let readingFonts: Promise<unknown> | null = null;

export function ensureReadingFonts(): Promise<unknown> {
  if (!readingFonts) {
    readingFonts = Promise.all([
      import('@fontsource-variable/literata'),
      import('@fontsource/barlow-condensed/600.css'),
      import('@fontsource/barlow-condensed/700.css'),
    ]).catch(() => { /* the fallback serif keeps everything readable */ });
  }
  return readingFonts;
}
