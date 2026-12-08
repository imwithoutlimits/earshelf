import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_REMINDERS, REMINDER_COPY, dueReminders, inQuiet, localParts, markShown, readReminderPrefs, type ReminderContext, type ReminderPrefs } from './reminders.ts';

const on = (over: Partial<ReminderPrefs> = {}, cats: Partial<Record<'daily' | 'journey' | 'memorize' | 'weekly', boolean>> = { daily: true }): ReminderPrefs => {
  const p = readReminderPrefs({ ...DEFAULT_REMINDERS, tz: 'Africa/Lagos', ...over });
  for (const [c, e] of Object.entries(cats)) p.categories[c as 'daily'].enabled = !!e;
  return p;
};
const ctx = (now: number, over: Partial<ReminderContext> = {}): ReminderContext => ({ now, doneToday: { daily: false, journey: false, memorize: false, weekly: false }, available: { daily: true, journey: true, memorize: true, weekly: true }, shown: { date: '', categories: [] }, ...over });
// Lagos is UTC+1 all year. 2026-12-08 is a Tuesday.
const lagos = (h: number, m = 0, day = 8) => Date.UTC(2026, 11, day, h - 1, m);

test('everything is off until the person turns it on', () => {
  assert.deepEqual(dueReminders(readReminderPrefs(null), ctx(lagos(12))), []);
  assert.deepEqual(dueReminders(on({}, { daily: false }), ctx(lagos(12))), []);
});

test('a reminder is due once its time has passed, not before, and only inside waking hours', () => {
  const p = on();
  assert.deepEqual(dueReminders(p, ctx(lagos(7, 59))), [], 'before 08:00');
  assert.deepEqual(dueReminders(p, ctx(lagos(8, 0))), ['daily']);
  assert.deepEqual(dueReminders(p, ctx(lagos(15, 0))), ['daily'], 'opened mid-afternoon: still shown once');
  assert.deepEqual(dueReminders(p, ctx(lagos(22, 0))), [], 'quiet hours (21:30 to 06:30)');
});

test('quiet hours across midnight, and when the range is empty', () => {
  assert.ok(inQuiet(23 * 60, '21:30', '06:30')); assert.ok(inQuiet(60, '21:30', '06:30')); assert.ok(!inQuiet(12 * 60, '21:30', '06:30'));
  assert.ok(inQuiet(13 * 60, '12:00', '14:00')); assert.ok(!inQuiet(15 * 60, '12:00', '14:00'));
  assert.ok(!inQuiet(60, '08:00', '08:00'));
});

test('a reminder whose time is inside quiet hours never fires', () => {
  const p = on(); p.categories.daily.times = ['23:00'];
  assert.deepEqual(dueReminders(p, ctx(lagos(23, 30))), []);
});

test('chosen days only', () => {
  const p = on(); p.categories.daily.days = [1, 3]; // Monday and Wednesday
  assert.deepEqual(dueReminders(p, ctx(lagos(9, 0, 8))), [], 'Tuesday');
  assert.deepEqual(dueReminders(p, ctx(lagos(9, 0, 9))), ['daily'], 'Wednesday');
});

test('the daily cap and once-each hold; a new local day starts fresh', () => {
  const p = on({}, { daily: true, journey: true, memorize: true }); p.categories.journey.times = ['08:00']; p.categories.memorize.times = ['08:00'];
  assert.deepEqual(dueReminders(p, ctx(lagos(10))), ['daily'], 'cap of 1');
  assert.deepEqual(dueReminders({ ...p, maxPerDay: 2 }, ctx(lagos(10))), ['daily', 'journey'], 'cap of 2, most important first');
  const shown = markShown(null, 'daily', lagos(10), 'Africa/Lagos');
  assert.deepEqual(dueReminders(p, ctx(lagos(11), { shown })), [], 'the cap is used up today');
  assert.deepEqual(dueReminders(p, ctx(lagos(10, 0, 9), { shown })), ['daily'], 'tomorrow is fresh');
  assert.equal(markShown(shown, 'daily', lagos(12), 'Africa/Lagos').categories.length, 1, 'not recorded twice');
});

test('nothing is shown when the thing is already done, or there is nothing to remind about', () => {
  const p = on({}, { daily: true, journey: true }); p.maxPerDay = 4;
  assert.deepEqual(dueReminders(p, ctx(lagos(10), { doneToday: { daily: true, journey: false, memorize: false, weekly: false } })), ['journey']);
  assert.deepEqual(dueReminders(p, ctx(lagos(10), { available: { daily: true, journey: false, memorize: true, weekly: true } })), ['daily'], 'an archived or finished journey is never reminded');
});

test('pause and snooze silence everything', () => {
  assert.deepEqual(dueReminders(on({ paused: true }), ctx(lagos(10))), []);
  assert.deepEqual(dueReminders(on({ snoozedUntil: lagos(12) }), ctx(lagos(10))), []);
  assert.deepEqual(dueReminders(on({ snoozedUntil: lagos(12) }), ctx(lagos(12, 1))), ['daily']);
});

test('time zones: the same moment is a different local day in different places', () => {
  const t = Date.UTC(2026, 11, 8, 23, 30); // 23:30 UTC on the 8th
  assert.deepEqual(localParts(t, 'UTC'), { date: '2026-12-08', minutes: 23 * 60 + 30, dow: 2 });
  assert.deepEqual(localParts(t, 'Africa/Lagos'), { date: '2026-12-09', minutes: 30, dow: 3 });
  assert.deepEqual(localParts(t, 'America/New_York'), { date: '2026-12-08', minutes: 18 * 60 + 30, dow: 2 });
  assert.equal(localParts(t, 'Not/AZone').date, '2026-12-08', 'an unknown zone falls back to UTC');
});

test('daylight saving: local time follows the zone, so 08:00 stays 08:00 across the change', () => {
  // New York springs forward on 2026-03-08 (02:00 becomes 03:00).
  const before = Date.UTC(2026, 2, 7, 13, 0), after = Date.UTC(2026, 2, 8, 12, 0); // 08:00 EST and 08:00 EDT
  assert.equal(localParts(before, 'America/New_York').minutes, 8 * 60);
  assert.equal(localParts(after, 'America/New_York').minutes, 8 * 60);
  const p = on({ tz: 'America/New_York' });
  assert.deepEqual(dueReminders(p, ctx(Date.UTC(2026, 2, 8, 11, 59))), [], '07:59 EDT');
  assert.deepEqual(dueReminders(p, ctx(Date.UTC(2026, 2, 8, 12, 0))), ['daily'], '08:00 EDT');
  // and back: 2026-11-01 falls back
  assert.equal(localParts(Date.UTC(2026, 10, 1, 13, 0), 'America/New_York').minutes, 8 * 60);
});

test('saved preferences are read safely, and the wording never blames or mentions content', () => {
  const r = readReminderPrefs({ paused: 'yes', tz: 'Nope/Nope', maxPerDay: 99, quietFrom: '25:00', categories: { daily: { enabled: true, times: ['8:00', '07:30', 5], days: [9, 2, 2, -1] } } });
  assert.equal(r.paused, false); assert.equal(r.tz, 'UTC'); assert.equal(r.maxPerDay, 4); assert.equal(r.quietFrom, '21:30');
  assert.deepEqual(r.categories.daily, { enabled: true, times: ['07:30'], days: [2] });
  assert.equal(r.categories.journey.enabled, false);
  for (const c of Object.values(REMINDER_COPY)) assert.doesNotMatch(c.text, /miss|fail|broke|streak|behind|God is waiting/i);
});
