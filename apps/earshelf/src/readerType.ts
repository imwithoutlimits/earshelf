/**
 * Reading text: the size and weight the person chose in Reader > Reading settings.
 * Nothing is set until they choose, so each theme keeps its own default look. The values are written as CSS variables on the reading
 * text (`--reader-scale`, `--reader-weight`), and the theme rules in look.css multiply their own size by the scale.
 */
export const READER_SIZE = { min: 0.8, max: 1.8, step: 0.05 } as const;
export const READER_WEIGHTS: Array<{ label: string; value: number | null }> = [
  { label: 'Theme default', value: null }, { label: 'Thin', value: 200 }, { label: 'Light', value: 300 }, { label: 'Regular', value: 400 },
  { label: 'Medium', value: 500 }, { label: 'Semibold', value: 600 }, { label: 'Bold', value: 700 }, { label: 'Black', value: 900 },
];

/** A saved number kept inside its limits, or null when it is not a usable number (so a bad synced value never breaks the text). */
export const clampNumber = (v: unknown, lo: number, hi: number): number | null => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : null);

/** What to save for a chosen size: 100% means "no choice", so the theme default applies. */
export const sizeToSave = (v: number | null): number | null => {
  const n = clampNumber(v, READER_SIZE.min, READER_SIZE.max);
  return n === null || Math.abs(n - 1) < 0.001 ? null : Math.round(n * 100) / 100;
};

/** The CSS variables for the chosen size and weight; only what was chosen is included. */
export function readerVars(size: unknown, weight: unknown): Record<string, number> {
  const s = clampNumber(size, READER_SIZE.min, READER_SIZE.max);
  const w = clampNumber(weight, 100, 900);
  return { ...(s && Math.abs(s - 1) >= 0.001 ? { '--reader-scale': s } : {}), ...(w ? { '--reader-weight': w } : {}) };
}
