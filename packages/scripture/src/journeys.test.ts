import test from 'node:test';
import assert from 'node:assert/strict';
import { JOURNEYS, availableDays, checkJourney, completeDay, daysBetween, emptyJourneys, enrolmentFor, journeyProgress, leaveJourney, nextDay, pauseJourney, readJourneys, resumeJourney, startJourney, upgradeEnrolment, versionStatus, visibleJourneys, type JourneyDefinition } from './journeys.ts';
import { parseRefKey } from './reference.ts';
import { breaksBoundaries } from './guard.ts';

const NOW = 1_000_000;
const gratitude = JOURNEYS.find((j) => j.kind === 'challenge')!;
const peace = JOURNEYS[0];

test('every journey is well formed: valid references with verse ranges, numbered days, no promised outcomes', () => {
  assert.ok(JOURNEYS.length >= 5 && JOURNEYS.length <= 8, 'a small, careful set');
  for (const j of JOURNEYS) assert.deepEqual(checkJourney(j), [], j.id);
  assert.equal(new Set(JOURNEYS.map((j) => j.id)).size, JOURNEYS.length);
});

test('no journey passes as reviewed or published until a person has said so', () => {
  for (const j of JOURNEYS) { assert.notEqual(j.status, 'published', j.id); assert.equal(j.reviewedBy, null, j.id); }
  assert.deepEqual(visibleJourneys(false), []);
  assert.equal(visibleJourneys(true).length, JOURNEYS.length);
  const live = { ...peace, status: 'published' as const, reviewedBy: 'Reviewer' };
  assert.deepEqual(visibleJourneys(false, [live, { ...peace, id: 'x', status: 'retired' }]).map((j) => j.id), [peace.id]);
  assert.ok(checkJourney({ ...peace, status: 'published', reviewedBy: null }).some((p) => /named reviewer/.test(p)));
});

test('a passage within a day does not repeat inside one journey, and no reference is empty text', () => {
  for (const j of JOURNEYS) {
    const refs = j.days.flatMap((d) => d.passageRefs);
    assert.equal(new Set(refs).size, refs.length, `${j.id} repeats a passage`);
    for (const d of j.days) for (const t of [d.title, d.intro ?? '', d.prayerPrompt ?? '', ...d.reflectionPrompts]) assert.equal(typeof t, 'string');
  }
});

test('the prompts pass the same boundary check the AI prompts must pass (no promised outcomes, no medical claims, no claiming authority)', () => {
  for (const j of JOURNEYS) for (const d of j.days) for (const t of [d.title, d.prayerPrompt ?? '', ...d.reflectionPrompts]) assert.equal(breaksBoundaries(t), false, `${j.id} day ${d.dayNumber}: ${t}`);
});

test('references that are not real are caught', () => {
  const bad: JourneyDefinition = { ...peace, days: peace.days.map((d, i) => (i === 0 ? { ...d, passageRefs: ['XXX.1.1', 'JHN.99.1', 'PSA.23'] } : d)) };
  const problems = checkJourney(bad);
  assert.equal(problems.filter((p) => /not a valid reference/.test(p)).length, 2);
  assert.ok(problems.some((p) => /no verse range/.test(p)));
  assert.equal(parseRefKey('JHN.99.1'), null);
});

test('starting, completing days, and finishing: user-paced journeys open every day', () => {
  let s = startJourney(emptyJourneys(), peace, { now: NOW, localDate: '2026-12-07', id: 'e1' });
  assert.equal(startJourney(s, peace, { now: NOW + 1, localDate: '2026-12-07', id: 'e2' }), s, 'not started twice');
  const e = enrolmentFor(s, peace.id)!;
  assert.deepEqual(availableDays(e, peace, '2026-12-07'), [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(nextDay(e, peace, '2026-12-07')?.dayNumber, 1);
  s = completeDay(s, peace, 'e1', 3, { now: NOW, localDate: '2026-12-07' }); // out of order is fine
  assert.equal(nextDay(s.enrolments[0], peace, '2026-12-07')?.dayNumber, 1);
  const again = completeDay(s, peace, 'e1', 3, { now: NOW + 5, localDate: '2026-12-07' });
  assert.equal(again, s, 'completing twice changes nothing');
  for (const d of [1, 2, 4, 5, 6, 7]) s = completeDay(s, peace, 'e1', d, { now: NOW + d, localDate: '2026-12-07' });
  assert.equal(s.enrolments[0].status, 'completed'); assert.ok(s.enrolments[0].completedAt);
  assert.deepEqual(Object.keys(s.enrolments[0].completedAtByDay ?? {}).map(Number).sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(journeyProgress(s.enrolments[0], peace), { done: 7, total: 7, fraction: 1 });
  assert.equal(enrolmentFor(s, peace.id), undefined, 'a finished journey is not "under way"');
  const second = startJourney(s, peace, { now: NOW + 99, localDate: '2026-12-20', id: 'e3' });
  assert.equal(second.enrolments.find((x) => x.id === 'e3')?.attempt, 2);
});

test('a challenge opens one day per calendar day, and a missed day closes nothing', () => {
  let s = startJourney(emptyJourneys(), gratitude, { now: NOW, localDate: '2026-12-01', id: 'c1' });
  const e = s.enrolments[0];
  assert.deepEqual(availableDays(e, gratitude, '2026-12-01'), [1]);
  assert.deepEqual(availableDays(e, gratitude, '2026-12-03'), [1, 2, 3]);
  assert.equal(completeDay(s, gratitude, 'c1', 3, { now: NOW, localDate: '2026-12-01' }), s, 'a day not open yet is refused');
  s = completeDay(s, gratitude, 'c1', 1, { now: NOW, localDate: '2026-12-01' });
  assert.equal(nextDay(s.enrolments[0], gratitude, '2026-12-01'), null, 'day 2 opens tomorrow');
  assert.equal(nextDay(s.enrolments[0], gratitude, '2026-12-10')?.dayNumber, 2, 'ten days later nothing was lost');
  assert.equal(availableDays(s.enrolments[0], gratitude, '2026-12-10').length, 7);
});

test('pause, resume, leave: progress is kept, and nothing can be completed while paused', () => {
  let s = startJourney(emptyJourneys(), peace, { now: NOW, localDate: '2026-12-07', id: 'e1' });
  s = completeDay(s, peace, 'e1', 1, { now: NOW, localDate: '2026-12-07' });
  s = pauseJourney(s, 'e1', NOW + 1);
  assert.equal(s.enrolments[0].status, 'paused');
  assert.equal(completeDay(s, peace, 'e1', 2, { now: NOW + 2, localDate: '2026-12-07' }), s);
  s = resumeJourney(s, 'e1', NOW + 3);
  assert.deepEqual(s.enrolments[0].completedDays, [1]);
  s = leaveJourney(s, 'e1', NOW + 4);
  assert.equal(s.enrolments[0].status, 'left'); assert.deepEqual(s.enrolments[0].completedDays, [1]);
  assert.equal(enrolmentFor(s, peace.id), undefined);
});

test('a person keeps the version they started; an upgrade is allowed only when their progress still fits', () => {
  const s = startJourney(emptyJourneys(), peace, { now: NOW, localDate: '2026-12-07', id: 'e1' });
  const v2 = { ...peace, contentVersion: 2 };
  assert.equal(versionStatus(s.enrolments[0], peace), 'current');
  assert.equal(versionStatus(s.enrolments[0], v2), 'newer');
  assert.equal(versionStatus(s.enrolments[0], { ...peace, status: 'retired' }), 'retired');
  assert.equal(upgradeEnrolment(s, v2, 'e1', NOW + 1).enrolments[0].contentVersion, 2);
  const shorter = { ...v2, days: v2.days.slice(0, 2) };
  const done = completeDay(s, peace, 'e1', 6, { now: NOW, localDate: '2026-12-07' });
  assert.equal(upgradeEnrolment(done, shorter, 'e1', NOW + 2), done, 'day 6 would no longer exist');
});

test('days between local dates, and reading odd saved data safely', () => {
  assert.equal(daysBetween('2026-12-01', '2026-12-03'), 2);
  assert.equal(daysBetween('2026-12-05', '2026-12-01'), 0);
  assert.equal(daysBetween('2026-02-27', '2026-03-02'), 3);
  assert.deepEqual(readJourneys(null), emptyJourneys());
  const r = readJourneys({ enrolments: [{ id: 'a', journeyId: 'j', status: 'active', completedDays: [3, 1, 3, -1, 'x', 2.5], startDate: '2026-12-01', startedAt: 1, contentVersion: 1, updatedAt: 1 }, 7, null] });
  assert.deepEqual(r.enrolments[0].completedDays, [1, 3]); assert.equal(r.enrolments.length, 1);
  const timed = readJourneys({ enrolments: [{ id: 'b', journeyId: 'j', status: 'active', completedDays: [1, 2], startDate: '2026-12-01', startedAt: 1, contentVersion: 1, updatedAt: 1, completedAtByDay: { 1: 10, 2: 'bad', 3: 30, 0: 40 } }] });
  assert.deepEqual(timed.enrolments[0].completedAtByDay, { 1: 10 });
});
