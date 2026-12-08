import test from 'node:test';
import assert from 'node:assert/strict';
import { addToQueue, advance, applySmartQueue, buildSmartQueue, clearFinished, clearQueue, currentItem, emptyQueue, moveBy, moveItem, playNext, reconcileAvailability, removeItem, resolveQueueConflict, sanitizeQueue, setCurrent, startTarget, summarize, MAX_QUEUE, type ListeningQueue, type SmartCandidate } from './listeningQueue.ts';

let n = 0;
const mk = () => `i${++n}`;
const docs = (q: ListeningQueue) => q.items.map((i) => i.documentId);
const build = (ids: string[]): ListeningQueue => ids.reduce((q, d, k) => addToQueue(q, d, 'manual', 10 + k, mk).queue, emptyQueue(0, 'q'));
const all = () => true;

test('adding keeps order and never adds the same document twice', () => {
  const q = build(['a', 'b', 'c']);
  assert.deepEqual(docs(q), ['a', 'b', 'c']);
  const again = addToQueue(q, 'b', 'manual', 99, mk);
  assert.equal(again.added, false);
  assert.equal(again.queue, q);
});

test('a finished document can be queued again, at the end', () => {
  let q = setCurrent(build(['a', 'b']), 'i' + (n - 1), 50);
  q = advance(q, 'completed', all, 51).queue;
  const r = addToQueue(q, 'a', 'manual', 60, mk);
  assert.equal(r.added, true);
  assert.deepEqual(docs(r.queue), ['b', 'a']);
});

test('play next goes right after the current item, and moves an item already queued', () => {
  let q = build(['a', 'b', 'c']);
  q = setCurrent(q, q.items[0].id, 20);
  assert.deepEqual(docs(playNext(q, 'z', 30, mk)), ['a', 'z', 'b', 'c']);
  assert.deepEqual(docs(playNext(q, 'c', 30, mk)), ['a', 'c', 'b']);
  assert.deepEqual(docs(playNext(build(['a', 'b']), 'b', 30, mk)), ['b', 'a'], 'with nothing playing it goes first');
});

test('removing the current item hands over to the next waiting one', () => {
  let q = build(['a', 'b', 'c']);
  q = setCurrent(q, q.items[0].id, 20);
  q = removeItem(q, q.items[0].id, 21);
  assert.deepEqual(docs(q), ['b', 'c']);
  assert.equal(currentItem(q)?.documentId, 'b');
  assert.equal(removeItem(q, 'nope', 22), q);
});

test('manual order: move to a place, move one step, and edges do nothing', () => {
  const q = build(['a', 'b', 'c', 'd']);
  assert.deepEqual(docs(moveItem(q, q.items[3].id, 0, 30)), ['d', 'a', 'b', 'c']);
  assert.deepEqual(docs(moveBy(q, q.items[1].id, 1, 30)), ['a', 'c', 'b', 'd']);
  assert.equal(moveBy(q, q.items[0].id, -1, 30), q);
  assert.equal(moveBy(q, q.items[3].id, 1, 30), q);
});

test('every change raises the revision, and a change that did nothing does not', () => {
  const q = build(['a', 'b']);
  assert.equal(q.revision, 2);
  assert.equal(moveBy(q, q.items[0].id, -1, 5).revision, 2);
  assert.equal(clearQueue(q, 5).revision, 3);
  assert.equal(clearQueue(emptyQueue(0, 'x'), 5).revision, 0);
});

test('playing one document moves on to the next, and the queue ends cleanly', () => {
  let q = build(['a', 'b']);
  q = setCurrent(q, q.items[0].id, 20);
  const r1 = advance(q, 'completed', all, 21);
  assert.equal(r1.next?.documentId, 'b');
  assert.equal(r1.queue.items[0].status, 'completed');
  assert.equal(r1.queue.items[1].status, 'playing');
  const r2 = advance(r1.queue, 'completed', all, 22);
  assert.equal(r2.next, null);
  assert.equal(summarize(r2.queue, () => 60).allDone, true);
});

test('a document that is gone is marked unavailable and passed over, visibly', () => {
  let q = build(['a', 'gone', 'c']);
  q = setCurrent(q, q.items[0].id, 20);
  const r = advance(q, 'completed', (d) => d !== 'gone', 21);
  assert.equal(r.next?.documentId, 'c');
  assert.deepEqual(r.unavailable.map((i) => i.documentId), ['gone']);
  assert.equal(r.queue.items[1].status, 'unavailable', 'kept in the list, not dropped');
});

test('if nothing after the current item can be played the queue ends and says what was passed', () => {
  let q = build(['a', 'x']);
  q = setCurrent(q, q.items[0].id, 20);
  const r = advance(q, 'completed', (d) => d === 'a', 21);
  assert.equal(r.next, null);
  assert.equal(r.unavailable.length, 1);
  assert.equal(summarize(r.queue, () => 60).allDone, false, 'an unavailable item is still waiting for the person to decide');
});

test('skipping marks the item skipped, not completed', () => {
  let q = build(['a', 'b']);
  q = setCurrent(q, q.items[0].id, 20);
  assert.equal(advance(q, 'skipped', all, 21).queue.items[0].status, 'skipped');
});

test('availability follows the device: missing becomes unavailable, back again becomes waiting', () => {
  const q = build(['a', 'b']);
  const gone = reconcileAvailability(q, (d) => d !== 'b', 30);
  assert.equal(gone.items[1].status, 'unavailable');
  const back = reconcileAvailability(gone, all, 31);
  assert.equal(back.items[1].status, 'queued');
  assert.equal(reconcileAvailability(back, all, 32), back);
});

test('start target: the current item if playable, else the first playable one', () => {
  let q = build(['a', 'b', 'c']);
  assert.equal(startTarget(q, all)?.documentId, 'a');
  q = setCurrent(q, q.items[1].id, 20);
  assert.equal(startTarget(q, all)?.documentId, 'b');
  assert.equal(startTarget(q, (d) => d === 'c')?.documentId, 'c');
  assert.equal(startTarget(emptyQueue(0, 'e'), all), null);
});

test('50 documents queue fine, and the size is capped', () => {
  const ids = Array.from({ length: 50 }, (_, i) => `d${i}`);
  assert.equal(build(ids).items.length, 50);
  const big = Array.from({ length: MAX_QUEUE }, (_, i) => `d${i}`);
  const q = build(big);
  assert.equal(addToQueue(q, 'extra', 'manual', 1, mk).added, false);
});

test('clearing finished items keeps what is still to come', () => {
  let q = build(['a', 'b']);
  q = setCurrent(q, q.items[0].id, 20);
  q = advance(q, 'completed', all, 21).queue;
  assert.deepEqual(docs(clearFinished(q, 22)), ['b']);
});

const cand = (documentId: string, o: Partial<SmartCandidate> = {}): SmartCandidate => ({ documentId, createdAt: 1000, remainingMin: 20, started: false, completed: false, wordCount: 5000, ...o });

test('smart queue: unfinished first (latest played first), then newest unstarted', () => {
  const r = buildSmartQueue([cand('new1', { createdAt: 5 }), cand('old', { started: true, lastPlayedAt: 1 }), cand('new2', { createdAt: 9 }), cand('recent', { started: true, lastPlayedAt: 8 })]);
  assert.deepEqual(r.items.map((i) => i.documentId), ['recent', 'old', 'new2', 'new1']);
  assert.deepEqual(r.items.map((i) => i.source), ['smart_continue', 'smart_continue', 'smart_new', 'smart_new']);
});

test('smart queue never includes finished, empty, or already queued items', () => {
  const r = buildSmartQueue([cand('done', { completed: true }), cand('empty', { wordCount: 0 }), cand('queued'), cand('ok')], { excludeDocumentIds: new Set(['queued']) });
  assert.deepEqual(r.items.map((i) => i.documentId), ['ok']);
});

test('smart queue from one well keeps the well order after the unfinished ones', () => {
  const r = buildSmartQueue([cand('x', { inWell: true, wellPosition: 3 }), cand('y', { inWell: true, wellPosition: 1 }), cand('out'), cand('p', { inWell: true, started: true, lastPlayedAt: 4 })], { wellId: 'w' });
  assert.deepEqual(r.items.map((i) => i.documentId), ['p', 'y', 'x']);
  assert.equal(r.items[1].source, 'well');
});

test('a time target stays within the time, passing over what does not fit', () => {
  const r = buildSmartQueue([cand('a', { remainingMin: 25 }), cand('b', { remainingMin: 40 }), cand('c', { remainingMin: 5 })], { durationTargetMin: 30 });
  assert.deepEqual(r.items.map((i) => i.documentId), ['a', 'c']);
  assert.equal(r.totalMin, 30);
  assert.equal(r.overTarget, false);
});

test('if nothing fits the time, the first item is used and it says so', () => {
  const r = buildSmartQueue([cand('long', { remainingMin: 180 })], { durationTargetMin: 10 });
  assert.deepEqual(r.items.map((i) => i.documentId), ['long']);
  assert.equal(r.overTarget, true);
  assert.deepEqual(buildSmartQueue([], { durationTargetMin: 10 }), { items: [], totalMin: 0, overTarget: false });
});

test('applying a smart pick replaces what is waiting but keeps finished items for the summary', () => {
  let q = build(['a', 'b']);
  q = setCurrent(q, q.items[0].id, 20);
  q = advance(q, 'completed', all, 21).queue;
  const out = applySmartQueue(q, { items: [{ documentId: 'z', source: 'smart_new' }], totalMin: 10, overTarget: false }, 30, 40, mk);
  assert.deepEqual(docs(out), ['a', 'z']);
  assert.equal(out.mode, 'smart');
  assert.equal(out.durationTargetMin, 30);
});

test('summary: count, time left, and whether it is all done', () => {
  const q = build(['a', 'b', 'c']);
  const s = summarize(q, (d) => ({ a: 600, b: 1200, c: 60 }[d] ?? 0));
  assert.deepEqual(s, { waiting: 3, total: 3, remainingSec: 1860, allDone: false });
  assert.deepEqual(summarize(emptyQueue(0, 'e'), () => 0), { waiting: 0, total: 0, remainingSec: 0, allDone: false });
});

test('two devices: the newer revision wins and the other copy is kept as a backup', () => {
  const base = build(['a', 'b']);
  const phone = moveBy(base, base.items[1].id, -1, 50);
  const laptop = removeItem(moveBy(base, base.items[0].id, 1, 60), base.items[0].id, 61);
  const r = resolveQueueConflict(phone, laptop);
  assert.equal(r.keep, laptop);
  assert.equal(r.backup, phone);
  const r2 = resolveQueueConflict(laptop, phone);
  assert.equal(r2.keep, laptop);
  assert.equal(r2.backup, phone);
});

test('two devices with the same list are not a conflict; nothing to lose when one side is empty', () => {
  const q = build(['a', 'b']);
  assert.equal(resolveQueueConflict(q, { ...q }).backup, null);
  assert.deepEqual(resolveQueueConflict(null, q), { keep: q, backup: null });
  assert.deepEqual(resolveQueueConflict(q, null), { keep: q, backup: null });
  const fresh = emptyQueue(0, 'q');
  assert.deepEqual(resolveQueueConflict(fresh, q), { keep: q, backup: null }, 'a new device with an empty queue takes the cloud one, with nothing to back up');
  const cleared = { ...emptyQueue(0, 'q'), revision: 9, updatedAt: 99 };
  const r = resolveQueueConflict(cleared, q);
  assert.equal(r.keep, cleared, 'a queue the person cleared on purpose is the newer one');
  assert.equal(r.backup, q, 'and the list it replaced can be restored');
});

test('queue arriving from the cloud is cleaned: junk dropped, duplicates removed, bad current cleared', () => {
  assert.equal(sanitizeQueue(null), null);
  assert.equal(sanitizeQueue({ id: 5 }), null);
  const q = sanitizeQueue({ id: 'q', revision: 3.7, currentId: 'ghost', items: [{ id: 'a', documentId: 'd1', status: 'weird', source: 'x' }, { id: 'a', documentId: 'd2' }, 7, { id: 'b' }, { id: 'c', documentId: 'd3', status: 'completed', source: 'well', addedAt: 5 }] });
  assert.ok(q);
  assert.equal(q!.revision, 3);
  assert.equal(q!.currentId, null);
  assert.deepEqual(q!.items.map((i) => [i.id, i.status, i.source]), [['a', 'queued', 'manual'], ['c', 'completed', 'well']]);
});
