import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLearningActivity } from './learningActivity.ts';

const docs = [{ id: 'book-1', title: 'A useful book' }] as never;
const t = (value: string) => Date.parse(value);

test('learning activity combines completed books, annotations, AI resources, reviews and cross-device listening days', () => {
  const result = buildLearningActivity({
    docs,
    progress: [{ docId: 'book-1', index: 9, total: 9, completed: true, updatedAt: t('2026-12-08T17:00:00Z') }] as never,
    annotations: [{ id: 'a1', docId: 'book-1', kind: 'highlight', blockId: 'b1', utteranceIndex: 0, text: 'private passage text', createdAt: t('2026-12-08T14:00:00Z'), updatedAt: t('2026-12-08T14:00:00Z') }] as never,
    resources: [{ id: 'r1', docId: 'book-1', title: 'Key ideas', kind: 'summary', status: 'complete', createdAt: t('2026-12-08T13:00:00Z'), updatedAt: t('2026-12-08T13:00:00Z'), expiresAt: 999 }] as never,
    cards: [{ id: 'c1', docId: 'book-1', front: 'private question', back: 'private answer', reps: 2, lapses: 0, ease: 2.5, intervalDays: 3, dueAt: 900, createdAt: t('2026-12-08T12:00:00Z'), updatedAt: t('2026-12-08T18:00:00Z') }] as never,
    listening: [{ day: '2026-12-07', seconds: 120, updatedAt: t('2026-12-07T12:00:00Z'), pushed: 60 }] as never,
    remoteDays: [{ day: '2026-12-07', seconds: 60 }, { day: '2026-12-08', seconds: 180 }],
  });
  assert.deepEqual({ completed: result.completed, reviewed: result.reviewed, saved: result.saved, resources: result.resources }, { completed: 1, reviewed: 1, saved: 2, resources: 1 });
  assert.equal(result.entries[0].title, 'Reviewed a flashcard');
  assert.ok(result.entries.some((e) => e.title === 'Spent time listening' && e.detail.includes('3 min')));
  assert.equal(JSON.stringify(result).includes('private passage text'), false);
  assert.equal(JSON.stringify(result).includes('private question'), false);
});

test('deleted annotations and flashcards and unfinished resources are excluded', () => {
  const result = buildLearningActivity({
    docs: [], progress: [], annotations: [{ id: 'a', docId: 'd', kind: 'note', blockId: 'b', utteranceIndex: 0, text: 'x', createdAt: 1, updatedAt: 1, deletedAt: 2 }] as never,
    resources: [{ id: 'r', docId: 'd', title: 'Pending', kind: 'quiz', status: 'working', createdAt: 1, updatedAt: 1, expiresAt: 2 }] as never,
    cards: [{ id: 'c', front: 'q', back: 'a', reps: 0, lapses: 0, ease: 2.5, intervalDays: 0, dueAt: 1, createdAt: 1, updatedAt: 1, deletedAt: 2 }] as never,
    listening: [], remoteDays: [],
  });
  assert.deepEqual(result, { completed: 0, reviewed: 0, saved: 0, resources: 0, entries: [] });
});
