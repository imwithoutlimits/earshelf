import test from 'node:test';
import assert from 'node:assert/strict';
import { findStrongOccurrenceRefs } from './wordOccurrences.ts';

test('finds exact Hebrew and Greek Strong\'s tokens in bridge-decoded word arrays', () => {
  const rows = [
    { ref: 'GEN.1.1', words: [['בָּרָא', 'bara', 'create', 'H1254'], ['אֱלֹהִים', 'elohim', 'God', 'H0430']] as [string,string,string,string][] },
    { ref: 'GEN.1.2', words: [['רוּחַ', 'ruach', 'spirit', 'H7307']] as [string,string,string,string][] },
    { ref: 'JHN.1.1', words: [['λόγος', 'logos', 'word', 'G3056']] as [string,string,string,string][] },
  ];
  assert.deepEqual(findStrongOccurrenceRefs(rows, 'H0430'), ['GEN.1.1']);
  assert.deepEqual(findStrongOccurrenceRefs(rows, 'G3056'), ['JHN.1.1']);
});

test('does not confuse a Strong\'s number with a longer or prefixed token, and deduplicates refs', () => {
  const rows = [
    { ref: 'GEN.1.1', words: [['a', 'a', 'a', 'H04301']] as [string,string,string,string][] },
    { ref: 'GEN.1.2', words: [['a', 'a', 'a', 'H0430X']] as [string,string,string,string][] },
    { ref: 'GEN.1.3', words: [['a', 'a', 'a', 'H0430']] as [string,string,string,string][] },
    { ref: 'GEN.1.3', words: [['b', 'b', 'b', 'H0430']] as [string,string,string,string][] },
  ];
  assert.deepEqual(findStrongOccurrenceRefs(rows, 'H0430'), ['GEN.1.3']);
});

test('ignores malformed word collections', () => {
  const rows = [
    { ref: 'GEN.1.1', words: null as never },
    { ref: 'GEN.1.2', words: [] },
  ];
  assert.deepEqual(findStrongOccurrenceRefs(rows, 'H0430'), []);
});
