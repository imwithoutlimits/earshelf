import test from 'node:test';
import assert from 'node:assert/strict';
import { checkArrange, checkWord, confidenceFromScore, makeArrange, makeCloze, makeFinish, plainWord, referenceChoices, rng, scoreCloze, scoreFinish } from './memoryGames.ts';

const V = 'For God so loved the world, that he gave his only born Son, that whoever believes in him should not perish, but have eternal life.';

test('the same seed gives the same puzzle, a different seed a different one', () => {
  const a = makeCloze(V, 2, 7).map((t) => t.blank), b = makeCloze(V, 2, 7).map((t) => t.blank), c = makeCloze(V, 2, 8).map((t) => t.blank);
  assert.deepEqual(a, b); assert.notDeepEqual(a, c);
  assert.equal(rng(1)(), rng(1)());
});

test('harder levels hide more words, small words are spared, and the original words are kept', () => {
  const counts = ([1, 2, 3, 4] as const).map((l) => makeCloze(V, l, 3).filter((t) => t.blank).length);
  assert.ok(counts[0] < counts[1] && counts[1] < counts[2] && counts[2] < counts[3], counts.join(','));
  const lvl4 = makeCloze(V, 4, 3);
  assert.equal(lvl4.map((t) => t.text).join(' '), V);
  for (const t of makeCloze(V, 1, 3)) if (t.blank) assert.ok(t.answer.length > 2, t.answer);
});

test('answers ignore capitals and punctuation, and are scored by how many blanks are right', () => {
  assert.ok(checkWord('world', 'World,')); assert.ok(!checkWord('world', 'word')); assert.ok(!checkWord('world', ''));
  const t = makeCloze('Be strong, and let your heart take courage', 3, 1);
  const typed: Record<number, string> = {}; let flip = true;
  t.forEach((x, i) => { if (x.blank) { typed[i] = flip ? x.answer.toUpperCase() : 'wrong'; flip = !flip; } });
  const s = scoreCloze(t, typed);
  assert.equal(s.total, t.filter((x) => x.blank).length); assert.ok(s.correct >= 1 && s.correct < s.total);
  assert.equal(scoreCloze(t, {}).fraction, 0);
});

test('finish the verse: order matters, a missed word costs only that word, and very short texts are not offered', () => {
  const p = makeFinish(V)!;
  assert.equal(p.shown.split(' ').length + p.expected.length, V.split(' ').length);
  assert.equal(scoreFinish(p.expected, p.expected.join(' ')).fraction, 1);
  assert.equal(scoreFinish(p.expected, p.expected.join(' ').toUpperCase().replace(/,/g, '')).fraction, 1);
  const missing = p.expected.filter((_, i) => i !== 2).join(' ');
  assert.ok(scoreFinish(p.expected, missing).fraction > 0.8 && scoreFinish(p.expected, missing).fraction < 1);
  assert.ok(scoreFinish(p.expected, [...p.expected].reverse().join(' ')).fraction < 0.5, 'right words in the wrong order do not score');
  assert.equal(scoreFinish(p.expected, '').fraction, 0);
  assert.equal(makeFinish('Jesus wept.'), null);
});

test('arrange: shuffled, never handed back in order, and only the true order passes', () => {
  for (let seed = 1; seed <= 30; seed++) {
    const p = makeArrange(V, seed)!;
    assert.equal([...p.pieces].sort().join('|'), [...p.correct].sort().join('|'), 'the same pieces');
    assert.notDeepEqual(p.pieces, p.correct);
    assert.equal(p.correct.join(' '), V);
  }
  const p = makeArrange(V, 5)!;
  assert.ok(checkArrange(p.correct, p.correct)); assert.ok(!checkArrange(p.pieces, p.correct)); assert.ok(!checkArrange(p.correct.slice(1), p.correct));
  assert.equal(makeArrange('Jesus wept.', 1), null);
});

test('which reference: the right one is always among the choices, once, and nothing is invented', () => {
  const pool = ['JHN.3.16', 'PSA.23.1', 'ROM.8.28', 'PHP.4.13', 'ISA.41.10', 'JHN.3.16'];
  for (let seed = 1; seed <= 20; seed++) {
    const c = referenceChoices('JHN.3.16', pool, seed);
    assert.equal(c.length, 4); assert.equal(c.filter((x) => x === 'JHN.3.16').length, 1);
    for (const x of c) assert.ok(pool.includes(x));
  }
  assert.equal(referenceChoices('A', ['A', 'B'], 1).length, 2, 'a short list gives fewer choices');
});

test('suggested confidence from a score, and plain words', () => {
  assert.deepEqual([1, 0.9, 0.7, 0.4, 0.1].map(confidenceFromScore), [5, 4, 3, 2, 1]);
  assert.equal(plainWord('“Héllo,”'), 'hello');
});
