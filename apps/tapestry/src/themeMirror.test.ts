import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_THEME, THEME_MIRROR_KEY, readThemeMirror, writeThemeMirror } from './themeMirror.ts';

test('parchment is the default; a saved choice is read back; junk and a broken store fall back', () => {
  assert.equal(DEFAULT_THEME, 'light');
  assert.equal(readThemeMirror({ getItem: () => null }), 'light');
  for (const t of ['system', 'light', 'dark', 'field']) assert.equal(readThemeMirror({ getItem: () => t }), t);
  assert.equal(readThemeMirror({ getItem: () => 'blue' }), 'light');
  assert.equal(readThemeMirror({ getItem: () => { throw new Error('blocked'); } }), 'light');
  assert.equal(readThemeMirror(undefined), 'light');
});
test('writing is safe when storage is blocked', () => {
  const seen: Record<string, string> = {};
  writeThemeMirror('field', { setItem: (k, v) => { seen[k] = v; } });
  assert.deepEqual(seen, { [THEME_MIRROR_KEY]: 'field' });
  assert.doesNotThrow(() => writeThemeMirror('dark', { setItem: () => { throw new Error('full'); } }));
});
