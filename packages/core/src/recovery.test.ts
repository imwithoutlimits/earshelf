import test from 'node:test';
import assert from 'node:assert/strict';
import { EMPTY_RECOVERY, ago, dismiss, isHidden, pruneRecovery, rankRecovery, readRecovery, restore, snooze, type RecDoc, type RecProgress } from './recovery.ts';

const DAY = 86_400_000, NOW = 100 * DAY;
const doc = (id: string, over: Partial<RecDoc> = {}): RecDoc => ({ id, durationMin: 60, createdAt: NOW - 40 * DAY, ...over });
const prog = (docId: string, index: number, over: Partial<RecProgress> = {}): RecProgress => ({ docId, index, total: 101, completed: false, updatedAt: NOW - 2 * DAY, ...over });
const ids = (r: Array<{ docId: string }>) => r.map((x) => x.docId);

test('ranking: active > almost finished > recent unstarted > old unstarted > stale', () => {
  const docs = [doc('old'), doc('recent', { createdAt: NOW - 1 * DAY }), doc('almost'), doc('active'), doc('stale')];
  const p = [prog('almost', 90), prog('active', 40), prog('stale', 30, { updatedAt: NOW - 60 * DAY })];
  assert.deepEqual(ids(rankRecovery(docs, p, EMPTY_RECOVERY, NOW)), ['active', 'almost', 'recent', 'old', 'stale']);
});

test('finished, empty, snoozed, dismissed and excluded documents never appear', () => {
  const docs = [doc('done'), doc('empty', { durationMin: 0 }), doc('snoozed'), doc('gone'), doc('skip'), doc('ok')];
  let st = snooze(EMPTY_RECOVERY, 'snoozed', NOW + DAY);
  st = dismiss(st, 'gone');
  const r = rankRecovery(docs, [prog('done', 100, { completed: true })], st, NOW, { exclude: new Set(['skip']) });
  assert.deepEqual(ids(r), ['ok']);
});

test('a snooze ends by itself; a dismissal only ends when restored', () => {
  const st = dismiss(snooze(EMPTY_RECOVERY, 'a', NOW + 1000), 'b');
  assert.equal(isHidden(st, 'a', NOW), true);
  assert.equal(isHidden(st, 'a', NOW + 2000), false, 'snooze over');
  assert.equal(isHidden(st, 'b', NOW + 999 * DAY), true);
  assert.equal(isHidden(restore(st, 'b'), 'b', NOW), false);
});

test('reasons say why, in plain words', () => {
  const [a] = rankRecovery([doc('a')], [prog('a', 40, { updatedAt: NOW - 3 * DAY })], EMPTY_RECOVERY, NOW);
  assert.match(a.reason, /started this 3 days ago and are 40% through/);
  const [b] = rankRecovery([doc('b', { createdAt: NOW - DAY })], [], EMPTY_RECOVERY, NOW);
  assert.match(b.reason, /Added yesterday\. Not started yet/);
  const [c] = rankRecovery([doc('c', { durationMin: 100 })], [prog('c', 90)], EMPTY_RECOVERY, NOW);
  assert.equal(c.group, 'almost_done'); assert.match(c.reason, /about 10 min left/);
});

test('the same input always gives the same order, and max limits the list', () => {
  const docs = ['d', 'c', 'b', 'a'].map((id) => doc(id));
  const one = ids(rankRecovery(docs, [], EMPTY_RECOVERY, NOW)), two = ids(rankRecovery([...docs].reverse(), [], EMPTY_RECOVERY, NOW));
  assert.deepEqual(one, two);
  assert.equal(rankRecovery(docs, [], EMPTY_RECOVERY, NOW, { max: 2 }).length, 2);
});

test('a finished document comes back only when its progress is reset', () => {
  const docs = [doc('x')];
  assert.equal(rankRecovery(docs, [prog('x', 100, { completed: true })], EMPTY_RECOVERY, NOW).length, 0);
  assert.equal(rankRecovery(docs, [prog('x', 3)], EMPTY_RECOVERY, NOW).length, 1);
});

test('saved state is tidied: deleted documents and finished snoozes are forgotten; odd saved data is read safely', () => {
  const st = { snoozed: { a: NOW + DAY, b: NOW + DAY, c: NOW - 1 }, dismissed: ['a', 'zzz'] };
  assert.deepEqual(pruneRecovery(st, new Set(['a', 'b', 'c']), NOW), { snoozed: { a: NOW + DAY, b: NOW + DAY }, dismissed: ['a'] });
  assert.deepEqual(readRecovery(null), EMPTY_RECOVERY);
  assert.deepEqual(readRecovery({ snoozed: { a: 'x', b: 5 }, dismissed: ['q', 7] }), { snoozed: { b: 5 }, dismissed: ['q'] });
});

test('ago()', () => { assert.equal(ago(NOW, NOW), 'today'); assert.equal(ago(NOW - 20 * DAY, NOW), '2 weeks ago'); assert.equal(ago(NOW - 90 * DAY, NOW), '3 months ago'); });
