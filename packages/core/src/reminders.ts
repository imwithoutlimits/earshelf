/**
 * Tapestry reminders: which gentle reminders are due right now, from the person's own choices. Pure and tested.
 * A reminder only ever appears because the person switched its category on, at a time they chose, on days they chose, outside their quiet
 * hours, within their daily cap, and only if the thing it reminds about is still there and not already done. Nothing here knows what the
 * person prayed or wrote: the wording is fixed and never mentions content, so it is safe to show on a lock screen too.
 * No guilt: there is no "you missed" and nothing counts days.
 */
export type ReminderCategory = 'daily' | 'journey' | 'memorize' | 'weekly';
export const REMINDER_CATEGORIES: readonly ReminderCategory[] = ['daily', 'journey', 'memorize', 'weekly'];
export interface CategoryPrefs { enabled: boolean; /** "HH:MM" local times */ times: string[]; /** 0 = Sunday ... 6 = Saturday */ days: number[] }
export interface ReminderPrefs {
  v: 1; paused: boolean; /** IANA time zone, e.g. "Africa/Lagos" */ tz: string;
  quietFrom: string; quietUntil: string; maxPerDay: number; snoozedUntil: number;
  categories: Record<ReminderCategory, CategoryPrefs>;
}
const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
/** Everything is off until the person turns it on. */
export const DEFAULT_REMINDERS: ReminderPrefs = {
  v: 1, paused: false, tz: 'UTC', quietFrom: '21:30', quietUntil: '06:30', maxPerDay: 1, snoozedUntil: 0,
  categories: {
    daily: { enabled: false, times: ['08:00'], days: ALL_DAYS },
    journey: { enabled: false, times: ['09:00'], days: ALL_DAYS },
    memorize: { enabled: false, times: ['12:00'], days: ALL_DAYS },
    weekly: { enabled: false, times: ['18:00'], days: [0] },
  },
};
export const REMINDER_COPY: Record<ReminderCategory, { text: string; action: string }> = {
  daily: { text: 'Your quiet moment with Scripture is ready.', action: 'Open' },
  journey: { text: 'A new step in your Scripture journey is available.', action: 'Continue' },
  memorize: { text: 'A Scripture review is ready when you are.', action: 'Review' },
  weekly: { text: 'Take a moment to reflect on your week.', action: 'Reflect' },
};

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
export const reminderMinutes = (t: string): number | null => { const m = TIME.exec(t); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
export function validZone(tz: string): boolean { try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; } }

/** The person's local date, minutes since midnight and weekday at a moment, in their time zone. Daylight-saving changes are handled by the time zone database, not by adding hours. */
export function localParts(now: number, tz: string): { date: string; minutes: number; dow: number } {
  const zone = validZone(tz) ? tz : 'UTC';
  const f = new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' });
  const p = Object.fromEntries(f.formatToParts(new Date(now)).map((x) => [x.type, x.value]));
  const dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday);
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: (Number(p.hour) % 24) * 60 + Number(p.minute), dow };
}

/** Is this minute inside quiet hours? A range that crosses midnight (21:30 to 06:30) is handled. */
export function inQuiet(minutes: number, from: string, until: string): boolean {
  const a = reminderMinutes(from), b = reminderMinutes(until);
  if (a === null || b === null || a === b) return false;
  return a < b ? minutes >= a && minutes < b : minutes >= a || minutes < b;
}

/** Reads saved preferences, whatever shape they are in. Anything missing or odd falls back to "off". */
export function readReminderPrefs(v: unknown): ReminderPrefs {
  const o = (v && typeof v === 'object' ? v : {}) as Partial<ReminderPrefs> & { categories?: Record<string, Partial<CategoryPrefs>> };
  const base = DEFAULT_REMINDERS;
  const cats = {} as Record<ReminderCategory, CategoryPrefs>;
  for (const c of REMINDER_CATEGORIES) {
    const x: Partial<CategoryPrefs> = o.categories?.[c] ?? {};
    const times = Array.isArray(x.times) ? x.times.filter((t): t is string => typeof t === 'string' && TIME.test(t)).slice(0, 3) : base.categories[c].times;
    const days = Array.isArray(x.days) ? [...new Set(x.days.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6))].sort() : base.categories[c].days;
    cats[c] = { enabled: x.enabled === true, times: times.length ? times : base.categories[c].times, days: days.length ? days : base.categories[c].days };
  }
  return {
    v: 1, paused: o.paused === true, tz: typeof o.tz === 'string' && validZone(o.tz) ? o.tz : base.tz,
    quietFrom: typeof o.quietFrom === 'string' && TIME.test(o.quietFrom) ? o.quietFrom : base.quietFrom,
    quietUntil: typeof o.quietUntil === 'string' && TIME.test(o.quietUntil) ? o.quietUntil : base.quietUntil,
    maxPerDay: Number.isInteger(o.maxPerDay) ? Math.min(4, Math.max(1, o.maxPerDay as number)) : base.maxPerDay,
    snoozedUntil: typeof o.snoozedUntil === 'number' && Number.isFinite(o.snoozedUntil) ? o.snoozedUntil : 0, categories: cats,
  };
}

/** What the app knows right now about each thing a reminder could be about. */
export interface ReminderContext {
  now: number;
  /** The reminder is dropped when the person has already done the thing today. */
  doneToday: Record<ReminderCategory, boolean>;
  /** The reminder is dropped when there is nothing to remind about (no journey under way, nothing to review). */
  available: Record<ReminderCategory, boolean>;
  /** Reminders already shown on this local date, so the cap and "once each" hold. */
  shown: { date: string; categories: ReminderCategory[] };
}

/**
 * The reminders to show now, in order of importance and no more than the daily cap allows.
 * A time that has already passed today still counts until quiet hours begin, so a person who opens the app mid-morning still sees the morning reminder once.
 * Yesterday's reminders are never carried over.
 */
export function dueReminders(prefs: ReminderPrefs, ctx: ReminderContext): ReminderCategory[] {
  if (prefs.paused || ctx.now < prefs.snoozedUntil) return [];
  const here = localParts(ctx.now, prefs.tz);
  if (inQuiet(here.minutes, prefs.quietFrom, prefs.quietUntil)) return [];
  const already = ctx.shown.date === here.date ? ctx.shown.categories : [];
  const room = prefs.maxPerDay - already.length;
  if (room <= 0) return [];
  const out: ReminderCategory[] = [];
  for (const c of REMINDER_CATEGORIES) {
    const p = prefs.categories[c];
    if (!p.enabled || !p.days.includes(here.dow) || already.includes(c) || ctx.doneToday[c] || !ctx.available[c]) continue;
    const reached = p.times.some((t) => { const m = reminderMinutes(t); return m !== null && m <= here.minutes && !inQuiet(m, prefs.quietFrom, prefs.quietUntil); });
    if (reached) out.push(c);
    if (out.length >= room) break;
  }
  return out;
}

/** Remembers that a reminder was shown (or put off for today), so it is not shown again. A new local date starts fresh. */
export function markShown(prev: { date: string; categories: ReminderCategory[] } | null | undefined, category: ReminderCategory, now: number, tz: string): { date: string; categories: ReminderCategory[] } {
  const date = localParts(now, tz).date;
  const base = prev && prev.date === date ? prev.categories : [];
  return { date, categories: base.includes(category) ? base : [...base, category] };
}
