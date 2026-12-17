import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeAiResourceTitle } from './aiResourceKey.ts';

test('normalizes accents, case and repeated whitespace for AI resource titles', () => {
  assert.equal(normalizeAiResourceTitle('  Café   DÉJÀ Vu  '), 'cafe deja vu');
  assert.equal(normalizeAiResourceTitle('CAFE DEJA VU'), normalizeAiResourceTitle('Café   déjà vu'));
});

test('preserves meaningful punctuation while trimming and collapsing whitespace', () => {
  assert.equal(normalizeAiResourceTitle('  Key: Ideas  '), 'key: ideas');
});
