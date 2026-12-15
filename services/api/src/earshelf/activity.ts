import { addDays, isDay, localDay, validTimeZone } from '../../../../packages/activity/src/index.ts';
import { rest } from '../persistence.ts';
import type { HttpError } from '../entitlements.ts';

// Listening time for earshelf, kept in the shared activity_days table under product 'earshelf' so it follows the person across devices.
// Tapestry's own activity route is not touched. Writes go through the authenticated private Worker bridge and its record_activity RPC.
type Json = Record<string, unknown>;
interface Ctx { user: { id: string }; body: Json; query: URLSearchParams }
interface Route { auth: boolean; run: (c: Ctx) => Promise<unknown> }
interface Deps { limit: (key: string, max: number, windowMs: number) => void; bad: (m: string) => HttpError }

/** How far back a device that was offline may report. Older time is refused rather than moved to a different day. */
export const REPORT_WINDOW_DAYS = 30;

export type Checked = { ok: true; day: string; seconds: number } | { ok: false; message: string };
/** Checks one report from a device: a day inside the window and between 1 second and 4 hours of listening. */
export function checkReport(body: Json, now: number): Checked {
  const tz = typeof body.tz === 'string' && validTimeZone(body.tz) ? body.tz : 'UTC';
  const today = localDay(now, tz);
  if (!isDay(body.day) || body.day < addDays(today, -REPORT_WINDOW_DAYS) || body.day > addDays(today, 1)) return { ok: false, message: 'That day is outside the days that can be reported.' };
  const seconds = Math.round(Number(body.seconds));
  if (!(seconds >= 1 && seconds <= 14400)) return { ok: false, message: 'Listening time must be between 1 second and 4 hours.' };
  return { ok: true, day: body.day, seconds };
}


const LEARNING_KINDS = new Set(['reading', 'document_completed', 'bookmark', 'highlight', 'note', 'flashcard_review']);
export type LearningDayChecked = { ok: true; day: string; kind: string } | { ok: false; message: string };
/** Validates metadata-only learning activity reports from a device. */
export function checkLearningDay(body: Json, now: number): LearningDayChecked {
  const tz = typeof body.tz === 'string' && validTimeZone(body.tz) ? body.tz : 'UTC';
  const today = localDay(now, tz);
  if (!isDay(body.day) || body.day < addDays(today, -REPORT_WINDOW_DAYS) || body.day > addDays(today, 1)) return { ok: false, message: 'That day is outside the days that can be reported.' };
  if (typeof body.kind !== 'string' || !LEARNING_KINDS.has(body.kind)) return { ok: false, message: 'That learning activity type is not supported.' };
  return { ok: true, day: body.day, kind: body.kind };
}

export function earshelfActivityRoutes({ limit, bad }: Deps): Record<string, Route> {
  return {
    'GET /v1/earshelf/activity': { auth: true, run: async (c) => {
      const from = c.query.get('from') ?? addDays(localDay(Date.now(), 'UTC'), -400);
      if (!isDay(from)) throw bad('The activity start date is invalid.');
      const days = await rest<Array<{ day: string; seconds: number; learning_active?: boolean }>>(
        `activity_days?select=day,seconds,learning_active&user_id=eq.${encodeURIComponent(c.user.id)}&product=eq.earshelf&day=gte.${encodeURIComponent(from)}&order=day.asc`,
      );
      return { days: days ?? [] };
    } },
    'POST /v1/earshelf/learning-day': { auth: true, run: async (c) => {
      limit(`e-learn:${c.user.id}`, 600, 3600_000);
      const r = checkLearningDay(c.body, Date.now());
      if (!r.ok) throw bad(r.message);
      await rest('rpc/record_learning_day', { method: 'POST', body: { p_user: c.user.id, p_product: 'earshelf', p_day: r.day } });
      return { ok: true };
    } },
    'POST /v1/earshelf/activity': { auth: true, run: async (c) => {
      limit(`e-act:${c.user.id}`, 600, 3600_000);
      const r = checkReport(c.body, Date.now());
      if (!r.ok) throw bad(r.message);
      // No points are awarded in earshelf: amount 0 only adds the seconds to the day.
      await rest('rpc/record_activity', { method: 'POST', body: { p_user: c.user.id, p_product: 'earshelf', p_kind: 'listen', p_ref: null, p_day: r.day, p_seconds: r.seconds, p_amount: 0, p_cap: 0 } });
      return { ok: true };
    } },
  };
}
