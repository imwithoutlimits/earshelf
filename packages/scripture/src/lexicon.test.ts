import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLexiconTsv, looksRightLexicon, getWordStudy } from './lexicon.ts';

test('parseLexiconTsv skips header + bad lines', () => {
  const entries = parseLexiconTsv('Strong\tGloss\tDefinition\nH7225\tbeginning\tfrom H7218\nBAD\tno\n', 'he');
  assert.equal(entries.length, 1);
  assert.equal(entries[0].strongs, 'H7225');
  assert.equal(looksRightLexicon(entries, 'he'), false); // too few — guard must fail
});

test('getWordStudy joins original + lexicon + translation', async () => {
  const study = await getWordStudy({
    fetchOriginal: async () => ({ ref: 'GEN.1.1', lang: 'he', words: [['בְּרֵאשִׁית', 'bereshit', 'in beginning', 'H7225']] }),
    fetchLexicon: async (s) => s === 'H7225' ? { strongs: 'H7225', lang: 'he', gloss: 'beginning', definition: 'from H7218' } : null,
    fetchTranslation: async () => 'In the beginning God created...',
  }, { ref: 'GEN.1.1', wordIndex: 0, translationId: 'engwebp' });
  assert.equal(study?.strongs, 'H7225');
  assert.equal(study?.lexicon?.gloss, 'beginning');
  assert.equal(study?.translationText?.startsWith('In the beginning'), true);
});

test('getWordStudy returns null on bad index', async () => {
  const study = await getWordStudy({
    fetchOriginal: async () => ({ ref: 'GEN.1.1', lang: 'he', words: [] }),
    fetchLexicon: async () => null,
    fetchTranslation: async () => null,
  }, { ref: 'GEN.1.1', wordIndex: 99 });
  assert.equal(study, null);
});
