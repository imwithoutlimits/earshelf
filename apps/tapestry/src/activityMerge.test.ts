import assert from 'node:assert/strict';
import test from 'node:test';
import { mergeDaySeconds, mergeEvents, type LocalEvent } from './activityMerge.ts';

const local = (over: Partial<LocalEvent>): LocalEvent => ({ id: 'l1', kind: 'save_passage', ref: 'GEN.1.1', day: '2026-12-28', amount: 10, at: 1, synced: 0, ...over });

test('fresh install: server XP comes back as synced events', () => {
  const out = mergeEvents([], [
    { id: 'a', kind: 'save_passage', ref: 'GEN.1.1', amount: 10, day: '2026-12-27', created_at: '2026-12-27T10:00:00Z' },
    { id: 'b', kind: 'listen_day', ref: null, amount: 5, day: '2026-12-28' },
  ]);
  assert.equal(out.length, 2);
  assert.equal(out.reduce((n, e) => n + e.amount, 0), 15);
  assert.ok(out.every((e) => e.synced === 1));
  assert.equal(out[1].ref, '');
});

test('unsent local work is kept, already-recorded work is not doubled', () => {
  const out = mergeEvents(
    [local({ id: 'pending', ref: 'PSA.23.1' }), local({ id: 'dup' }), local({ id: 'stale', ref: 'JHN.1.1', synced: 1 })],
    [{ id: 'a', kind: 'save_passage', ref: 'GEN.1.1', amount: 10, day: '2026-12-28' }],
  );
  assert.deepEqual(out.map((e) => e.id).sort(), ['pending', 'srv:a']);
});

test('a listen_day stored with both NULL and empty ref counts once', () => {
  const out = mergeEvents([], [
    { id: 'a', kind: 'listen_day', ref: null, amount: 5, day: '2026-12-28' },
    { id: 'b', kind: 'listen_day', ref: '', amount: 5, day: '2026-12-28' },
  ]);
  assert.equal(out.length, 1);
});

test('day seconds take the larger total, never the sum', () => {
  const out = mergeDaySeconds(new Map([['2026-12-28', 600], ['2026-12-29', 900]]), [
    { day: '2026-12-27', seconds: 4836 },
    { day: '2026-12-28', seconds: 56119 },
    { day: '2026-12-29', seconds: 300 },
  ]);
  assert.equal(out.get('2026-12-27'), 4836);
  assert.equal(out.get('2026-12-28'), 56119);
  assert.equal(out.get('2026-12-29'), 900);
});
