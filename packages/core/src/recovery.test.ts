import test from 'node:test';
import assert from 'node:assert/strict';
import { DAY_MS, agoWords, buildRecovery, dismissDoc, filterRecovery, homePicks, pruneMarks, restoreDoc, sanitizeMarks, snoozeDoc, sortRecovery, type RecoveryDoc, type RecoveryProgress } from './recovery.ts';

const NOW = Date.UTC(2026, 11, 7, 12);
const doc = (id: string, over: Partial<RecoveryDoc> = {}): RecoveryDoc => ({ id, title: id, createdAt: NOW - 100 * DAY_MS, durationMin: 60, wordCount: 9000, ...over });
const prog = (index: number, over: Partial<RecoveryProgress> = {}): RecoveryProgress => ({ index, total: 101, completed: false, updatedAt: NOW - DAY_MS, ...over });
const run = (docs: RecoveryDoc[], p: Record<string, RecoveryProgress> = {}, marks = {}) => buildRecovery(docs, new Map(Object.entries(p)), marks, NOW);

test('groups: continue, almost done, new, and left alone for a while', () => {
  const r = run(
    [doc('a', { lastPlayedAt: NOW - 3 * DAY_MS }), doc('b', { lastPlayedAt: NOW - DAY_MS }), doc('c', { createdAt: NOW - 2 * DAY_MS }), doc('d')],
    { a: prog(30), b: prog(90) });
  const g = Object.fromEntries(r.items.map((i) => [i.docId, i.group]));
  assert.deepEqual(g, { a: 'continue', b: 'almost', c: 'new', d: 'stale' });
});

test('order: recently active first, then nearly done, then new, then older untouched', () => {
  const r = run([doc('old'), doc('new', { createdAt: NOW - DAY_MS }), doc('near', { lastPlayedAt: NOW - 2 * DAY_MS }), doc('act', { lastPlayedAt: NOW - 5 * DAY_MS })], { near: prog(95), act: prog(20) });
  assert.deepEqual(r.items.map((i) => i.docId), ['act', 'near', 'new', 'old']);
});

test('the same input always gives the same order, even for equal items', () => {
  const docs = ['z', 'y', 'x'].map((id) => doc(id, { createdAt: NOW - 100 * DAY_MS }));
  assert.deepEqual(run(docs).items.map((i) => i.docId), ['x', 'y', 'z']);
  assert.deepEqual(run([...docs].reverse()).items.map((i) => i.docId), ['x', 'y', 'z']);
});

test('finished, empty and zero-length documents are never unfinished', () => {
  const r = run([doc('done'), doc('empty', { wordCount: 0 }), doc('zero', { durationMin: 0 }), doc('ok')], { done: prog(100, { completed: true }) });
  assert.deepEqual(r.items.map((i) => i.docId), ['ok']);
});

test('a started item untouched for a long time is stale, not continue', () => {
  const r = run([doc('a', { lastPlayedAt: NOW - 90 * DAY_MS })], { a: prog(10, { updatedAt: NOW - 90 * DAY_MS }) });
  assert.equal(r.items[0].group, 'stale');
  assert.match(r.items[0].reason, /Last listened 3 months ago/);
});

test('every suggestion explains itself in plain words', () => {
  const r = run([doc('a', { lastPlayedAt: NOW - 3 * DAY_MS }), doc('c', { createdAt: NOW - DAY_MS }), doc('b', { lastPlayedAt: NOW - DAY_MS })], { a: prog(30), b: prog(90) });
  const why = Object.fromEntries(r.items.map((i) => [i.docId, i.reason]));
  assert.equal(why.a, 'Last listened 3 days ago');
  assert.equal(why.c, 'Added yesterday');
  assert.match(why.b, /^Almost done: about 6 min left$/);
});

test('dismissed items stay out until restored, and are listed so they can be restored', () => {
  let marks = dismissDoc({}, 'a', NOW);
  let r = run([doc('a'), doc('b')], {}, marks);
  assert.deepEqual(r.items.map((i) => i.docId), ['b']);
  assert.deepEqual(r.dismissed, ['a']);
  marks = restoreDoc(marks, 'a');
  r = run([doc('a'), doc('b')], {}, marks);
  assert.deepEqual(r.items.map((i) => i.docId), ['a', 'b']);
});

test('a snooze hides an item until its time, then it returns by itself', () => {
  const marks = snoozeDoc({}, 'a', 7, NOW);
  assert.deepEqual(run([doc('a')], {}, marks).items, []);
  assert.deepEqual(run([doc('a')], {}, marks).snoozed, [{ docId: 'a', until: NOW + 7 * DAY_MS }]);
  const later = buildRecovery([doc('a')], new Map(), marks, NOW + 8 * DAY_MS);
  assert.equal(later.items.length, 1);
  assert.equal(later.snoozed.length, 0);
});

test('starting a finished item over makes it unfinished again', () => {
  assert.equal(run([doc('a')], { a: prog(100, { completed: true }) }).items.length, 0);
  assert.equal(run([doc('a')], { a: prog(3) }).items.length, 1);
});

test('home picks: one main suggestion and at most three more', () => {
  const r = run(Array.from({ length: 7 }, (_, i) => doc(`d${i}`)));
  const h = homePicks(r.items);
  assert.ok(h.primary);
  assert.equal(h.more.length, 3);
  assert.deepEqual(homePicks([]), { primary: null, more: [] });
});

test('tabs and sorting', () => {
  const r = run([doc('a', { lastPlayedAt: NOW - 3 * DAY_MS }), doc('b', { lastPlayedAt: NOW - DAY_MS }), doc('c', { createdAt: NOW - DAY_MS })], { a: prog(30), b: prog(90) });
  assert.deepEqual(filterRecovery(r.items, 'in-progress').map((i) => i.docId), ['a']);
  assert.deepEqual(filterRecovery(r.items, 'almost').map((i) => i.docId), ['b']);
  assert.deepEqual(filterRecovery(r.items, 'not-started').map((i) => i.docId), ['c']);
  assert.deepEqual(sortRecovery(r.items, 'progress', () => 0).map((i) => i.docId), ['b', 'a', 'c']);
  assert.deepEqual(sortRecovery(r.items, 'added', (id) => ({ a: 1, b: 3, c: 2 }[id] ?? 0)).map((i) => i.docId), ['b', 'c', 'a']);
});

test('choices are cleaned up: gone documents and spent snoozes are dropped, junk from the cloud is ignored', () => {
  const marks = { a: { dismissed: true, at: 1 }, gone: { dismissed: true, at: 1 }, spent: { snoozedUntil: NOW - 1, at: 1 }, live: { snoozedUntil: NOW + 5, at: 1 } };
  assert.deepEqual(Object.keys(pruneMarks(marks, new Set(['a', 'spent', 'live']), NOW)).sort(), ['a', 'live']);
  assert.deepEqual(sanitizeMarks({ a: { dismissed: true, at: 5 }, b: 'x', c: { snoozedUntil: 'soon' }, d: { snoozedUntil: 9, at: 2 } }), { a: { dismissed: true, at: 5 }, d: { snoozedUntil: 9, at: 2 } });
  assert.deepEqual(sanitizeMarks(null), {});
  assert.deepEqual(sanitizeMarks([1, 2]), {});
});

test('time words', () => {
  assert.equal(agoWords(NOW, NOW), 'today');
  assert.equal(agoWords(NOW - DAY_MS, NOW), 'yesterday');
  assert.equal(agoWords(NOW - 20 * DAY_MS, NOW), '2 weeks ago');
});
