import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTapestryTimeline, journeyActivityDays } from './activity.ts';

test('Tapestry timeline maps server records and journey metadata without private content', () => {
  const timeline = buildTapestryTimeline({
    userId: 'u1', timezone: 'Africa/Lagos', now: Date.parse('2026-12-08T12:00:00Z'),
    xpEvents: [{ id: 'x1', kind: 'save_passage', ref: 'PSA.23.1-6', amount: 10, day: '2026-12-08', created_at: '2026-12-08T09:00:00Z' }, { id: 'x2', kind: 'write_note', ref: 'PSA.23.1', amount: 5, day: '2026-12-08' }],
    listeningSessions: [{ id: 's1', started_at: '2026-12-08T10:00:00Z', seconds: 180 }],
    badgeAwards: [{ badge_id: 'first-strand', earned_at: '2026-12-07T10:00:00Z' }],
    journeys: { v: 1, enrolments: [{ id: 'e1', journeyId: 'hope-in-difficult-seasons', startDate: '2026-12-01', startedAt: Date.parse('2026-12-01T08:00:00Z'), status: 'completed', completedAt: Date.parse('2026-12-07T08:00:00Z'), completedDays: [1, 2, 3, 4, 5, 6, 7], completedAtByDay: { 1: Date.parse('2026-12-01T09:00:00Z'), 2: Date.parse('2026-12-02T09:00:00Z') }, attempt: 1, privateReflection: 'must never appear' }] },
  });
  assert.ok(timeline.some((e) => e.eventName === 'passage_saved' && e.entityId === 'PSA.23.1-6'));
  assert.ok(timeline.some((e) => e.eventName === 'note_created'));
  assert.ok(timeline.some((e) => e.eventName === 'listening_session'));
  assert.ok(timeline.some((e) => e.eventName === 'milestone_earned'));
  assert.ok(timeline.some((e) => e.eventName === 'journey_started'));
  assert.ok(timeline.some((e) => e.eventName === 'journey_day_completed' && e.properties?.dayNumber === 1));
  assert.ok(timeline.some((e) => e.eventName === 'journey_completed'));
  assert.equal(JSON.stringify(timeline).includes('must never appear'), false);
  assert.equal(timeline[0].schemaVersion, 1);
});

test('Tapestry timeline is bounded and ignores unknown XP event kinds', () => {
  const xpEvents = Array.from({ length: 130 }, (_, i) => ({ id: `x${i}`, kind: i === 0 ? 'unknown' : 'save_passage', ref: `REF.${i}`, amount: 1, day: '2026-12-08' }));
  const timeline = buildTapestryTimeline({ userId: 'u1', timezone: 'UTC', xpEvents, listeningSessions: [], badgeAwards: [] });
  assert.equal(timeline.length, 100);
  assert.ok(timeline.every((e) => e.eventName === 'passage_saved'));
});

test('journey completion dates count as local engagement days without exposing journey content', () => {
  const days = journeyActivityDays({ enrolments: [{ id: 'e1', journeyId: 'j1', startDate: '2026-12-01', startedAt: 1, status: 'active', completedDays: [1, 2], completedAtByDay: { 1: Date.parse('2026-12-02T02:00:00Z'), 2: Date.parse('2026-12-03T02:00:00Z') } }] }, 'Africa/Lagos');
  assert.deepEqual(days.sort(), ['2026-12-01', '2026-12-02', '2026-12-03']);
});
