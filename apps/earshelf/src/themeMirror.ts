/**
 * The chosen theme, kept where the very first paint can read it.
 *
 * The theme is saved in the database, which can only be read after the app has started. Until then the page would show the
 * wrong look for a moment (someone who chose Dark would see the blue Poster first). So the choice is also kept in localStorage,
 * and a small script in index.html applies it before anything is drawn. Blue is the product default when nothing has been chosen.
 * "System" is the only choice that leaves data-theme off, which is what lets the device decide (see tokens.css).
 */
export type ThemeChoice = 'system' | 'light' | 'dark' | 'blue';
export const THEME_MIRROR_KEY = 'earshelf-theme';
export const DEFAULT_THEME: ThemeChoice = 'blue';

export const isThemeChoice = (v: unknown): v is ThemeChoice => v === 'system' || v === 'light' || v === 'dark' || v === 'blue';

export function readThemeMirror(storage: Pick<Storage, 'getItem'> | undefined = typeof localStorage === 'undefined' ? undefined : localStorage): ThemeChoice {
  try { const v = storage?.getItem(THEME_MIRROR_KEY); return isThemeChoice(v) ? v : DEFAULT_THEME; } catch { return DEFAULT_THEME; }
}
export function writeThemeMirror(theme: ThemeChoice, storage: Pick<Storage, 'setItem'> | undefined = typeof localStorage === 'undefined' ? undefined : localStorage) {
  try { storage?.setItem(THEME_MIRROR_KEY, theme); } catch { /* private mode: the database still has it */ }
}
/** The value for data-theme, or null for System (the attribute is then removed and the device decides). */
export const themeAttribute = (theme: ThemeChoice): string | null => (theme === 'system' ? null : theme);
