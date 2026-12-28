import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { DEFAULT_REMINDERS, dueReminders, localParts, markShown, readReminderPrefs, type ReminderCategory, type ReminderPrefs } from '@wells/core';
import { dueRecall, enrolmentFor, nextDay } from '@wells/scripture';
import { db, getSetting, setSetting } from './db';
import { useJourneys, useVisibleJourneys } from './journeys';
import { today } from './activity';

export const deviceZone = (): string => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } };
export const useReminderPrefs = (): ReminderPrefs => readReminderPrefs(useLiveQuery(() => getSetting<unknown>('reminderPrefs', null), [], null));
export const saveReminderPrefs = (p: ReminderPrefs) => setSetting('reminderPrefs', p);
export { DEFAULT_REMINDERS };

const localDate = (ms: number, tz: string) => localParts(ms, tz).date;

/**
 * The one reminder to show on Home right now, or null. Everything the person has already done today, or that has nothing to remind
 * about (no journey under way, nothing to review), is left out by the rules in @wells/core. Shown inside the app: no phone push yet.
 */
export function useDueReminder(): { category: ReminderCategory; dismiss: () => void; open: () => void; saved: boolean } | null {
  const prefs = useReminderPrefs(); const jstate = useJourneys(); const defs = useVisibleJourneys();
  const [tick, setTick] = useState(0);
  useEffect(() => { const t = setInterval(() => setTick((x) => x + 1), 60_000); return () => clearInterval(t); }, []);
  const facts = useLiveQuery(async () => {
    const memos = await db.memo.toArray();
    const listened = (await db.listens.where('day').equals(today()).count()) > 0;
    const shown = (await getSetting<{ date: string; categories: ReminderCategory[] } | null>('reminderShown', null)) ?? null;
    const nest = (await getSetting<{ category: ReminderCategory; date: string } | null>('reminderNest', null)) ?? null;
    return { memos, listened, shown, nest };
  }, [tick], null);
  if (!facts) return null;
  const now = Date.now();
  const tz = prefs.tz;
  const going = defs.map((d) => ({ d, e: enrolmentFor(jstate, d.id) })).filter((x) => x.e && x.e.status === 'active');
  const journeyOpen = going.some((x) => nextDay(x.e!, x.d, today()) !== null);
  const journeyDoneToday = jstate.enrolments.some((e) => e.completedDays.length > 0 && localDate(e.updatedAt, tz) === localDate(now, tz) && e.status !== 'left');
  const memoDue = dueRecall(facts.memos, now).length > 0;
  const memoDoneToday = facts.memos.some((m) => (m.updatedAt ?? 0) > 0 && localDate(m.updatedAt!, tz) === localDate(now, tz));
  const due = dueReminders(prefs, {
    now,
    doneToday: { daily: facts.listened, journey: journeyDoneToday, memorize: memoDoneToday, weekly: false },
    available: { daily: true, journey: journeyOpen, memorize: memoDue, weekly: true },
    shown: facts.shown ?? { date: '', categories: [] },
  })[0];
  // Nest it: once due, it stays retrievable on Home until opened, even if the
  // person was on another tab or puts it off with "Not now".
  const category = due ?? facts.nest?.category;
  if (!category) return null;
  if (due && facts.nest?.category !== due) void setSetting('reminderNest', { category: due, date: localDate(now, tz) });
  return {
    category,
    saved: !due,
    dismiss: () => { void setSetting('reminderNest', { category, date: localDate(now, tz) }); void setSetting('reminderShown', markShown(facts.shown, category, Date.now(), prefs.tz)); },
    open: () => { void setSetting('reminderNest', null); void setSetting('reminderShown', markShown(facts.shown, category, Date.now(), prefs.tz)); },
  };
}
