/**
 * The chosen theme, kept where the very first paint can read it (see index.html), so a dark or Field choice never flashes parchment first.
 * Parchment (light) is the default when nothing has been chosen. "System" is resolved to light or dark from the device.
 */
export type ThemeChoice = 'system' | 'light' | 'dark' | 'field';
export const THEME_MIRROR_KEY = 'tapestry-theme';
export const DEFAULT_THEME: ThemeChoice = 'light';

export const isThemeChoice = (v: unknown): v is ThemeChoice => v === 'system' || v === 'light' || v === 'dark' || v === 'field';
export function readThemeMirror(storage: Pick<Storage, 'getItem'> | undefined = typeof localStorage === 'undefined' ? undefined : localStorage): ThemeChoice {
  try { const v = storage?.getItem(THEME_MIRROR_KEY); return isThemeChoice(v) ? v : DEFAULT_THEME; } catch { return DEFAULT_THEME; }
}
export function writeThemeMirror(theme: ThemeChoice, storage: Pick<Storage, 'setItem'> | undefined = typeof localStorage === 'undefined' ? undefined : localStorage) {
  try { storage?.setItem(THEME_MIRROR_KEY, theme); } catch { /* private mode: the database still has it */ }
}
