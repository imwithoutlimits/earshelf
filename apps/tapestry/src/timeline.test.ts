import test from 'node:test';
import assert from 'node:assert/strict';
import { timelineEntry, validTime } from './timeline.ts';

const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const T = Date.UTC(2026, 11, 9, 10, 0, 0);

test('a normal record becomes an entry, keeping its own date', () => {
  const e = timelineEntry(dayOf, 'a', 'passage_saved', T, '2026-12-08', 'Romans 12:2', { amount: 5 });
  assert.deepEqual(e, { id: 'a', eventName: 'passage_saved', occurredAt: '2026-12-09T10:00:00.000Z', localDate: '2026-12-08', entityId: 'Romans 12:2', properties: { amount: 5 } });
});

test('a journey with no start time no longer throws: it is simply left out', () => {
  // This is what used to take the whole Activity tab down: new Date(undefined).toISOString() throws.
  assert.equal(timelineEntry(dayOf, 'j', 'journey_started', undefined, '2026-12-01', 'j1'), null);
  assert.equal(timelineEntry(dayOf, 'j', 'journey_started', Number.NaN, '2026-12-01', 'j1'), null);
  assert.equal(timelineEntry(dayOf, 'j', 'journey_started', 0, '2026-12-01', 'j1'), null);
  assert.equal(timelineEntry(dayOf, 'j', 'journey_started', 1e20, '2026-12-01', 'j1'), null);
  assert.equal(timelineEntry(dayOf, 'j', 'journey_started', '2026-12-01', '2026-12-01', 'j1'), null);
});

test('a missing or unreadable date falls back to the day of the time, so grouping by month cannot fail', () => {
  for (const bad of [undefined, null, '', 'not-a-date', '12/08/2026', 20261208, '2026-1-8']) {
    assert.equal(timelineEntry(dayOf, 'a', 'x', T, bad)?.localDate, '2026-12-09', String(bad));
  }
});

test('records without a proper id or event name are dropped', () => {
  assert.equal(timelineEntry(dayOf, undefined, 'x', T, '2026-12-08'), null);
  assert.equal(timelineEntry(dayOf, 'a', undefined, T, '2026-12-08'), null);
});

test('a non-text entity id is ignored rather than trusted', () => {
  assert.equal(timelineEntry(dayOf, 'a', 'x', T, '2026-12-08', 42)?.entityId, undefined);
});

test('what counts as a valid time', () => {
  assert.equal(validTime(T), true);
  for (const v of [undefined, null, 0, -5, Number.NaN, Infinity, '5', 8.64e15 + 1]) assert.equal(validTime(v), false, String(v));
});
