import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeNotes } from './notesMerge.ts';

const note = (id: string, updatedAt: number, body = id) => ({ id, ref: 'JHN.1.1', body, createdAt: 1, updatedAt });

test('fresh install (empty device) restores every cloud note and changes nothing', () => {
  const cloud = { items: [note('a', 10), note('b', 20)], deleted: { c: 5 } };
  assert.deepEqual(mergeNotes(cloud, [], {}), cloud);
});

test('empty cloud takes the device notes (first upload)', () => {
  const merged = mergeNotes({ items: [], deleted: {} }, [note('a', 10)], {});
  assert.deepEqual(merged.items.map((n) => n.id), ['a']);
});

test('newest edit wins; a deletion beats older copies on other devices', () => {
  const cloud = { items: [note('a', 10, 'old'), note('b', 10)], deleted: {} };
  const merged = mergeNotes(cloud, [note('a', 30, 'new'), note('b', 10)], { b: 40 });
  assert.deepEqual(merged.items.map((n) => [n.id, n.body]), [['a', 'new']]);
  assert.equal(merged.deleted.b, 40);
});

test('a note edited after it was deleted elsewhere is not destroyed by the tombstone', () => {
  const cloud = { items: [], deleted: { a: 50 } };
  const merged = mergeNotes(cloud, [note('a', 60, 'written after')], {});
  assert.deepEqual(merged.items.map((n) => n.body), ['written after']);
  assert.deepEqual(merged.deleted, {});
});

test('delete-all (forgot PIN) tombstones every note', () => {
  const cloud = { items: [note('a', 10), note('b', 10)], deleted: {} };
  const merged = mergeNotes(cloud, [], { a: 99, b: 99 });
  assert.deepEqual(merged.items, []);
});
