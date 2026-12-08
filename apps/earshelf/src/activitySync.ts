import { db, getSetting, setSetting } from './db';
import { apiPost, supabase } from './supabase';
import { reportError } from './monitor';
import { isDay, localDay } from '@wells/activity';

// Listening time follows the person across devices. This device counts its own time in db.listening (works offline, works signed out).
// When signed in, the time the server has not seen yet is sent to the API, and the server's per-day totals are copied back for the Activity screen.
const PRODUCT = 'earshelf';
const LEARNING_QUEUE = 'pendingLearningDays';
type PendingLearningDay = { day: string; kinds: string[] };
const LEARNING_KINDS = new Set(['reading', 'document_completed', 'bookmark', 'highlight', 'note', 'flashcard_review']);
const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
let running: Promise<void> | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let learningTimer: ReturnType<typeof setTimeout> | null = null;
let learningFlush: Promise<void> | null = null;

async function signedIn(): Promise<boolean> {
  if (!supabase || (typeof navigator !== 'undefined' && !navigator.onLine)) return false;
  const { data } = await supabase.auth.getSession();
  return !!data.session;
}

/** Sends time the server has not seen. A failed send changes nothing, so it is simply tried again next time. */
export async function pushListening(): Promise<void> {
  for (const row of await db.listening.toArray()) {
    let sent = row.pushed ?? 0;
    while (row.seconds - sent >= 1) {
      const chunk = Math.min(14400, Math.floor(row.seconds - sent)); // the server accepts up to 4 hours per report
      await apiPost('/v1/earshelf/activity', { day: row.day, seconds: chunk, tz: tz() });
      sent += chunk;
      await db.listening.update(row.day, { pushed: sent });
    }
  }
}

/** Copies the server's per-day totals (all devices) for roughly the last 13 months. */
export async function pullListening(): Promise<void> {
  if (!supabase) return;
  const from = new Date(Date.now() - 400 * 86400000).toISOString().slice(0, 10);
  const { data, error } = await supabase.from('activity_days').select('day,seconds,learning_active').eq('product', PRODUCT).gte('day', from);
  if (error) throw error;
  await db.transaction('rw', db.remoteDays, async () => {
    await db.remoteDays.clear();
    await db.remoteDays.bulkPut((data ?? []).map((r: { day: string; seconds: number; learning_active?: boolean }) => ({ day: r.day, seconds: r.seconds, learningActive: !!r.learning_active })));
  });
}

/** Queue one metadata-only learning day locally, then send it when signed in and online. */
export async function markLearningDay(kind: string, at = Date.now()): Promise<void> {
  if (!LEARNING_KINDS.has(kind)) return;
  const zone = tz();
  const day = localDay(at, zone);
  const pending = await getSetting<PendingLearningDay[]>(LEARNING_QUEUE, []);
  const map = new Map(pending.filter((x) => isDay(x.day)).map((x) => [x.day, [...new Set(x.kinds.filter((k) => LEARNING_KINDS.has(k)))]]));
  map.set(day, [...new Set([...(map.get(day) ?? []), kind])]);
  const bounded = [...map.entries()].sort(([a], [b]) => b.localeCompare(a)).slice(0, 60).map(([d, kinds]) => ({ day: d, kinds }));
  await setSetting(LEARNING_QUEUE, bounded);
  if (!learningTimer) learningTimer = setTimeout(() => { learningTimer = null; void flushLearningDays(); }, 5000);
}

/** Retries queued learning days without ever blocking a local save. */
export function flushLearningDays(): Promise<void> {
  if (learningFlush) return learningFlush;
  learningFlush = (async () => {
    if (!(await signedIn())) return;
    const pending = await getSetting<PendingLearningDay[]>(LEARNING_QUEUE, []);
    if (!pending.length) return;
    const sentDays = new Set<string>();
    for (const item of pending) {
      if (!isDay(item.day)) continue;
      const kind = item.kinds.find((k) => LEARNING_KINDS.has(k));
      if (!kind) { sentDays.add(item.day); continue; }
      try { await apiPost('/v1/earshelf/learning-day', { day: item.day, kind, tz: tz() }); sentDays.add(item.day); }
      catch { /* Keep it queued for the next online sync. */ }
    }
    // Re-read before pruning so a learning day added while requests were in flight is not lost.
    const latest = await getSetting<PendingLearningDay[]>(LEARNING_QUEUE, []);
    await setSetting(LEARNING_QUEUE, latest.filter((item) => !sentDays.has(item.day) && isDay(item.day)));
  })().finally(() => { learningFlush = null; });
  return learningFlush;
}

export async function pendingLearningDays(): Promise<string[]> {
  const pending = await getSetting<PendingLearningDay[]>(LEARNING_QUEUE, []);
  return pending.filter((x) => isDay(x.day)).map((x) => x.day);
}

/** One round trip: send what is new, then bring back the totals. Never throws; the Activity screen keeps working from what is on the device. */
export function syncListening(): Promise<void> {
  if (running) return running;
  running = (async () => {
    try {
      if (!(await signedIn())) return;
      await pushListening();
      await flushLearningDays();
      await pullListening();
    } catch (e) {
      reportError(e instanceof Error ? e : new Error(String((e as { message?: string })?.message ?? e)), 'activity-sync');
    } finally { running = null; }
  })();
  return running;
}

/** Called after each local save while listening: sends a little later so a session goes up as one report, not many. */
export function syncListeningSoon(ms = 30_000): void {
  if (timer || !supabase) return;
  timer = setTimeout(() => { timer = null; void syncListening(); }, ms);
}

if (typeof window !== 'undefined') window.addEventListener('online', () => { void syncListening(); });
