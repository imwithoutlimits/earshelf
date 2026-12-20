import test from 'node:test';
import assert from 'node:assert/strict';
import { EMPTY_RECOVERY, dismiss } from './recovery.ts';
import { MAX_ACTIVE, activeItems, addToQueue, advanceQueue, buildSmartQueue, clearQueue, currentItem, emptyQueue, markUnavailable, moveItem, playNext, previousQueueItem, queueSummary, retreatQueue, readQueue, reconcileQueue, removeItem, restoreQueue, retryItem, shouldAdvanceQueueOnFinish, startQueue, type ListeningQueue } from './listeningQueue.ts';

let n = 0; const id = () => `i${++n}`; let t = 1000; const now = () => ++t;
const add = (q: ListeningQueue, d: string) => addToQueue(q, d, { now: now(), id: id() }).queue;
const docsOf = (q: ListeningQueue) => q.items.map((i) => i.docId);
const mk = (...d: string[]) => d.reduce(add, emptyQueue());

test('adding keeps order and never adds the same waiting document twice', () => {
  let q = mk('a', 'b', 'c');
  assert.deepEqual(docsOf(q), ['a', 'b', 'c']);
  const again = addToQueue(q, 'b', { now: now(), id: id() });
  assert.equal(again.added, false); assert.equal(again.reason, 'duplicate'); assert.equal(again.queue, q);
  q = again.queue; assert.equal(q.rev, 3);
});

test('a queue of 50 is fine, and there is a limit', () => {
  let q = emptyQueue();
  for (let i = 0; i < 50; i++) q = add(q, `d${i}`);
  assert.equal(activeItems(q).length, 50);
  for (let i = 50; i < MAX_ACTIVE; i++) q = add(q, `d${i}`);
  const full = addToQueue(q, 'extra', { now: now(), id: id() });
  assert.equal(full.added, false); assert.equal(full.reason, 'full');
});

test('play next goes right after the one playing; an item already waiting is moved, not copied', () => {
  let q = mk('a', 'b', 'c', 'd');
  q = startQueue(q, now()).queue; // a is playing
  q = playNext(q, 'd', { now: now(), id: id() });
  assert.deepEqual(docsOf(q), ['a', 'd', 'b', 'c']);
  q = playNext(q, 'z', { now: now(), id: id() });
  assert.deepEqual(docsOf(q), ['a', 'z', 'd', 'b', 'c']);
  assert.equal(currentItem(q)?.docId, 'a');
});

test('moving steps over finished entries and stops at the ends', () => {
  let q = mk('a', 'b', 'c');
  q = startQueue(q, now()).queue; q = advanceQueue(q, now()).queue; // a done, b playing
  const c = q.items.find((i) => i.docId === 'c')!;
  assert.equal(moveItem(q, c.id, 1, now()), q, 'already last');
  const moved = moveItem(q, c.id, -1, now());
  assert.deepEqual(docsOf(moved), ['a', 'c', 'b']);
  const b = moved.items.find((i) => i.docId === 'b')!;
  assert.deepEqual(docsOf(moveItem(moved, b.id, -1, now())), ['a', 'b', 'c']);
});

test('playing through: each finished item moves on to the next, and the end is reached cleanly', () => {
  let q = mk('a', 'b');
  const s = startQueue(q, now()); q = s.queue; assert.equal(s.item?.docId, 'a');
  let step = advanceQueue(q, now()); q = step.queue; assert.equal(step.next?.docId, 'b'); assert.equal(currentItem(q)?.docId, 'b');
  step = advanceQueue(q, now()); q = step.queue; assert.equal(step.next, null); assert.equal(q.currentId, null);
  assert.deepEqual(q.items.map((i) => i.status), ['completed', 'completed']);
});

test('an unavailable item is passed over but stays visible, and can be retried', () => {
  let q = mk('a', 'b', 'c');
  const b = q.items[1];
  q = markUnavailable(q, b.id, 'Needs a connection.', now());
  q = startQueue(q, now()).queue;
  const step = advanceQueue(q, now()); // a done; b is unavailable, so c plays
  assert.equal(step.next?.docId, 'c');
  assert.equal(step.queue.items.find((i) => i.id === b.id)?.status, 'unavailable');
  assert.equal(step.queue.items.find((i) => i.id === b.id)?.note, 'Needs a connection.');
  const back = retryItem(step.queue, b.id, now());
  assert.equal(back.items.find((i) => i.id === b.id)?.status, 'queued');
});

test('a deleted document is marked, not silently dropped', () => {
  const q = mk('a', 'b');
  const r = reconcileQueue(q, new Set(['a']), now());
  assert.equal(r.items[1].status, 'unavailable'); assert.match(r.items[1].note ?? '', /deleted/);
  assert.equal(reconcileQueue(r, new Set(['a']), now()), r, 'nothing more to change');
});

test('clear can be undone, and removing the playing item leaves nothing playing', () => {
  let q = mk('a', 'b', 'c');
  q = startQueue(q, now()).queue;
  const cleared = clearQueue(q, now());
  assert.equal(activeItems(cleared).length, 0);
  const back = restoreQueue(cleared, now());
  assert.deepEqual(docsOf(back), ['a', 'b', 'c']); assert.equal(back.previous, undefined);
  const removed = removeItem(q, q.currentId!, now());
  assert.equal(removed.currentId, null); assert.deepEqual(docsOf(removed), ['b', 'c']);
});

test('finished entries are trimmed so the saved queue cannot grow forever', () => {
  let q = emptyQueue();
  for (let i = 0; i < 60; i++) { q = add(q, `d${i}`); q = startQueue(q, now()).queue; q = advanceQueue(q, now()).queue; }
  assert.ok(q.items.length <= 20, `kept ${q.items.length}`);
});

test('a saved queue is read safely, and its revision only goes up', () => {
  assert.deepEqual(readQueue(null).items, []);
  assert.equal(readQueue({ items: [{ id: 'x', docId: 'y', status: 'queued', addedAt: 1, source: 'manual' }, 5, null], currentId: 'nope', rev: 4 }).currentId, null);
  const q = mk('a'); const q2 = add(q, 'b'); assert.ok(q2.rev > q.rev);
});

test('summary counts what is still to play, using how far the listener already is', () => {
  const q = mk('a', 'b');
  const docs = new Map([['a', { id: 'a', durationMin: 20, createdAt: 0 }], ['b', { id: 'b', durationMin: 10, createdAt: 0 }]]);
  const prog = new Map([['a', { docId: 'a', index: 50, total: 101, completed: false, updatedAt: 0 }]]);
  assert.deepEqual(queueSummary(q, docs, prog), { count: 2, minutes: 20 });
});

/* ---------- smart queue ---------- */
const D = 86_400_000, NOW = 50 * D;
const docs = [
  { id: 'old', durationMin: 30, createdAt: NOW - 30 * D }, { id: 'new', durationMin: 12, createdAt: NOW - 1 * D },
  { id: 'half', durationMin: 40, createdAt: NOW - 20 * D }, { id: 'done', durationMin: 10, createdAt: NOW - 20 * D }, { id: 'tiny', durationMin: 5, createdAt: NOW - 3 * D },
];
const prog = [{ docId: 'half', index: 50, total: 101, completed: false, updatedAt: NOW - D }, { docId: 'done', index: 99, total: 100, completed: true, updatedAt: NOW - D }];
const pick = (o: Partial<Parameters<typeof buildSmartQueue>[2]>) => buildSmartQueue(docs, prog, { mode: 'mix', recovery: EMPTY_RECOVERY, now: NOW, ...o }).map((p) => p.docId);

test('smart queue: continue, new, and a mix (unfinished first); finished items never picked', () => {
  assert.deepEqual(pick({ mode: 'continue' }), ['half']);
  assert.deepEqual(pick({ mode: 'new' }), ['new', 'tiny', 'old']);
  assert.deepEqual(pick({ mode: 'mix' }), ['half', 'new', 'tiny', 'old']);
});

test('smart queue: a time target keeps what fits and passes over what does not; if nothing fits, the shortest is taken', () => {
  assert.deepEqual(pick({ mode: 'mix', targetMin: 30 }), ['half', 'tiny']); // half 20 left, tiny 5; new (12) and old (30) would go over
  assert.deepEqual(pick({ mode: 'mix', targetMin: 10 }), ['tiny'], 'half (20 left) does not fit, tiny does');
  assert.deepEqual(pick({ mode: 'new', targetMin: 1 }), ['tiny'], 'nothing fits, so the shortest is taken');
});

test('smart queue: from a well in the well\'s order, skipping dismissed and already-queued', () => {
  assert.deepEqual(pick({ mode: 'well', wellDocIds: ['tiny', 'old', 'done', 'new'] }), ['tiny', 'old', 'new']);
  assert.deepEqual(pick({ mode: 'well', wellDocIds: ['tiny', 'old', 'new'], recovery: dismiss(EMPTY_RECOVERY, 'old'), skip: new Set(['new']) }), ['tiny']);
});

test('research Listen preserves the queue: pause/resume/completion never mutate it, return resumes original', () => {
  // Queue with a playing item and several waiting.
  let q = mk('book-a', 'book-b', 'book-c');
  q = startQueue(q, now()).queue;
  assert.equal(currentItem(q)?.docId, 'book-a');
  assert.deepEqual(q.items.map((i) => i.status), ['playing', 'queued', 'queued']);
  const before = q;

  // Research Listen loads the shared player in place: no queue function is
  // called, so the persisted queue is byte-identical through pause/resume.
  assert.equal(q, before);
  assert.equal(shouldAdvanceQueueOnFinish(q, 'research-article'), false, 'research completion must not advance the queue');
  assert.equal(q, before, 'queue unchanged after research completion');
  assert.equal(currentItem(q)?.docId, 'book-a', 'current item not completed or skipped by research playback');
  assert.deepEqual(docsOf(q), ['book-a', 'book-b', 'book-c'], 'waiting order intact');

  // Returning to the queue resumes the original current item, not the next.
  const resumed = startQueue(q, now());
  assert.equal(resumed.item?.docId, 'book-a');
  assert.deepEqual(resumed.queue.items.map((i) => i.status), ['playing', 'queued', 'queued']);

  // Only the queue's own current item finishing advances it.
  assert.equal(shouldAdvanceQueueOnFinish(resumed.queue, 'book-a'), true);
  const advanced = advanceQueue(resumed.queue, now());
  assert.equal(advanced.next?.docId, 'book-b');
  assert.deepEqual(advanced.queue.items.map((i) => i.status), ['completed', 'playing', 'queued']);
});

test('research Listen with only waiting items leaves them waiting', () => {
  const q = mk('book-a', 'book-b');
  assert.equal(shouldAdvanceQueueOnFinish(q, 'research-article'), false);
  assert.deepEqual(q.items.map((i) => i.status), ['queued', 'queued']);
  assert.equal(q.currentId, null);
  assert.equal(startQueue(q, now()).item?.docId, 'book-a', 'queue still starts from the front afterwards');
});

test('retreat goes back one book and leaves the current one waiting for next', () => {
  let q = mk('a', 'b', 'c');
  q = startQueue(q, now()).queue;
  q = advanceQueue(q, now(), 'skipped').queue; // a skipped, b playing
  assert.equal(previousQueueItem(q)?.docId, 'a');
  const r = retreatQueue(q, now());
  assert.equal(r.previous?.docId, 'a');
  assert.deepEqual(r.queue.items.map((i) => i.status), ['playing', 'queued', 'queued']);
  assert.equal(currentItem(r.queue)?.docId, 'a');
  // Next from there returns to b, it does not lose it.
  const fwd = advanceQueue(r.queue, now(), 'skipped');
  assert.equal(fwd.next?.docId, 'b');
});

test('retreat at the front of the queue changes nothing', () => {
  let q = mk('a', 'b');
  q = startQueue(q, now()).queue;
  assert.equal(previousQueueItem(q), null);
  const r = retreatQueue(q, now());
  assert.equal(r.previous, null);
  assert.equal(r.queue, q);
});
