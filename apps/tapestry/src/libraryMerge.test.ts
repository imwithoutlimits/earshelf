import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyLibrary, mergeLibrary, type LibraryBox } from './libraryMerge.ts';

const well = (id: string, updatedAt: number, extra: object = {}) =>
  ({ id, name: id, description: '', kind: 'mine' as const, createdAt: 1, updatedAt, ...extra });
const item = (id: string, wellId: string, ref: string, position = 0) => ({ id, wellId, ref, position, updatedAt: 1 });
const box = (p: Partial<LibraryBox>): LibraryBox => ({ ...emptyLibrary(), ...p });

test('fresh install restores the whole library from the cloud box', () => {
  const cloud = box({
    wells: [well('w1', 10)], items: [item('i1', 'w1', 'JHN.14.27')],
    bookmarks: [{ id: 'b1', ref: 'PSA.46.1', createdAt: 5 }],
    highlights: [{ id: 'h1', ref: 'PSA.46.1', color: '#FDE68A', createdAt: 5, updatedAt: 6 }],
    memo: [{ ref: 'PHP.4.6-7', level: 2, confidence: 3, reviewAt: 99, updatedAt: 7 }],
    progress: [{ wellId: 'w1', index: 3, updatedAt: 8 }],
  });
  assert.deepEqual(mergeLibrary(cloud, emptyLibrary()), cloud);
});

test('newer well wins whole: a removed passage is not sent back', () => {
  const cloud = box({ wells: [well('w1', 10)], items: [item('i1', 'w1', 'A.1.1'), item('i2', 'w1', 'B.1.1', 1)] });
  const local = box({ wells: [well('w1', 20)], items: [item('i1', 'w1', 'A.1.1')] });
  const merged = mergeLibrary(cloud, local);
  assert.deepEqual(merged.items.map((i) => i.id), ['i1']);
});

test('deleted well tombstone beats an older live copy and drops its passages and progress', () => {
  const cloud = box({ wells: [well('w1', 10)], items: [item('i1', 'w1', 'A.1.1')], progress: [{ wellId: 'w1', index: 1, updatedAt: 9 }] });
  const local = box({ wells: [well('w1', 20, { deleted: true })] });
  const merged = mergeLibrary(cloud, local);
  assert.equal(merged.wells[0].deleted, true);
  assert.deepEqual(merged.items, []);
  assert.deepEqual(merged.progress, []);
});

test('bookmark and highlight deletions stick, but re-adding after deletion wins', () => {
  const cloud = box({
    bookmarks: [{ id: 'b1', ref: 'PSA.46.1', createdAt: 5 }, { id: 'b2', ref: 'JHN.1.1', createdAt: 30 }],
    highlights: [{ id: 'h1', ref: 'PSA.46.1', color: 'x', createdAt: 5, updatedAt: 6 }],
  });
  const local = box({ deletedBookmarks: { 'PSA.46.1': 20, 'JHN.1.1': 20 }, deletedHighlights: { 'PSA.46.1': 20 } });
  const merged = mergeLibrary(cloud, local);
  assert.deepEqual(merged.bookmarks.map((b) => b.ref), ['JHN.1.1']);
  assert.deepEqual(merged.highlights, []);
});

test('memorisation and progress take the newest row per ref/well', () => {
  const cloud = box({
    wells: [well('w1', 1)],
    memo: [{ ref: 'A.1.1', level: 1, confidence: 1, reviewAt: 10, updatedAt: 10 }],
    progress: [{ wellId: 'w1', index: 1, updatedAt: 10 }],
  });
  const local = box({
    wells: [well('w1', 1)],
    memo: [{ ref: 'A.1.1', level: 3, confidence: 4, reviewAt: 50, updatedAt: 20 }],
    progress: [{ wellId: 'w1', index: 4, updatedAt: 5 }],
  });
  const merged = mergeLibrary(cloud, local);
  assert.equal(merged.memo[0].level, 3);
  assert.equal(merged.progress[0].index, 1);
});
