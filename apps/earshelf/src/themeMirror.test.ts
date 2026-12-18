import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_THEME, THEME_MIRROR_KEY, readThemeMirror, themeAttribute, writeThemeMirror } from './themeMirror.ts';

test('nothing chosen yet means the warm Dark look', () => {
  assert.equal(DEFAULT_THEME, 'dark');
  assert.equal(readThemeMirror({ getItem: () => null }), 'dark');
  assert.equal(readThemeMirror(undefined), 'blue');
});
test('a saved choice is read back; junk and a blocked store fall back to the default', () => {
  for (const t of ['system', 'light', 'dark', 'blue']) assert.equal(readThemeMirror({ getItem: (k) => (k === THEME_MIRROR_KEY ? t : null) }), t);
  assert.equal(readThemeMirror({ getItem: () => 'purple' }), 'dark');
  assert.equal(readThemeMirror({ getItem: () => { throw new Error('blocked'); } }), 'dark');
});
test('writing is safe when storage is blocked', () => {
  const seen: Record<string, string> = {};
  writeThemeMirror('dark', { setItem: (k, v) => { seen[k] = v; } });
  assert.deepEqual(seen, { [THEME_MIRROR_KEY]: 'dark' });
  assert.doesNotThrow(() => writeThemeMirror('dark', { setItem: () => { throw new Error('full'); } }));
});
test('only System leaves data-theme off, so the device decides only when it was chosen', () => {
  assert.equal(themeAttribute('system'), null);
  for (const t of ['light', 'dark', 'blue'] as const) assert.equal(themeAttribute(t), t);
});
