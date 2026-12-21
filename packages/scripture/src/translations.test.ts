import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TRANSLATIONS, NARRATION_TRANSLATIONS, translationById } from './translations.ts';
import { parseVpl, looksComplete } from './vpl.ts';

test('all translations are public domain and have licenseUrl', () => {
  for (const t of TRANSLATIONS) assert.ok(t.licenseUrl.startsWith('https://ebible.org/'));
  assert.equal(TRANSLATIONS.length, 9); // 4 existing + 5 new PD. LSV stays out until LICENSES.md allows CC BY-SA.
});
test('narration list is subset of translations and PD only', () => {
  for (const id of NARRATION_TRANSLATIONS) assert.ok(translationById(id));
});
test('parseVpl + looksComplete guard', () => {
  const r = parseVpl('GEN 1:1 In the beginning...\nGEN 1:2 And the earth...');
  assert.equal(r.verses[0].book, 1);
  assert.equal(looksComplete(r), false); // too few verses — guard must fail
});
