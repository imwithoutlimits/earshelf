import { db } from './db';
import { api, currentSession, sessionUserId } from './api';
import { uid } from '@wells/offline';
import { buildSummary, listenedDays, localDay, xpAward, isXpKind, DEFAULT_TARGET_DAYS, type XpKind, type Session } from '@wells/activity';
import { getSetting } from './db';
import { readJourneys } from '@wells/scripture';
import { mergeDaySeconds, mergeEvents, type RemoteDay, type RemoteXpEvent } from './activityMerge';

const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
export const today = () => localDay(Date.now(), tz());
export type Toast = (msg: string) => void; let toast: Toast = () => {}; export const setToast = (t: Toast) => { toast = t; };

/** Points for capturing and organising Scripture. Once per passage per day, and capped per day. The server repeats the same rules and is the record of truth. */
export async function award(kind: XpKind, ref: string): Promise<number> {
  if (!isXpKind(kind)) return 0;
  const day = today(); const events = await db.events.where('day').equals(day).toArray();
  if (events.some((e) => e.kind === kind && e.ref === ref)) return 0;
  const amount = xpAward(kind, events.reduce((n, e) => n + e.amount, 0)); if (!amount) return 0;
  await db.events.add({ id: uid(), kind, ref, day, amount, at: Date.now(), synced: 0 });
  toast(`+${amount} XP`); void flush(); return amount;
}
export async function logListen(seconds: number, wellName?: string) {
  if (seconds < 1) return; const day = today(); const before = await daySeconds(day);
  await db.listens.add({ id: uid(), day, at: Date.now(), seconds: Math.round(seconds), wellName, synced: 0 });
  if (before < 60 && before + seconds >= 60) { await award('listen_day', ''); toast('Your thread is kept for today'); }
  void flush();
}
const daySeconds = async (day: string) => Math.max((await db.listens.where('day').equals(day).toArray()).reduce((n, l) => n + l.seconds, 0), (await db.remoteDays.get(day))?.seconds ?? 0);

export async function summary() {
  const [events, listens, remoteDays, target, journeySetting] = await Promise.all([db.events.toArray(), db.listens.toArray(), db.remoteDays.toArray(), getSetting<number>('targetDays', DEFAULT_TARGET_DAYS), getSetting<unknown>('journeys', null)]);
  const localByDay = new Map<string, number>(); listens.forEach((l) => localByDay.set(l.day, (localByDay.get(l.day) ?? 0) + l.seconds));
  const byDay = mergeDaySeconds(localByDay, remoteDays);
  const t = today(); const weekAgo = Date.now() - 8 * 86_400_000;
  const sessions: Session[] = listens.filter((l) => l.at >= weekAgo).map((l) => ({ ts: l.at, seconds: l.seconds, wellName: l.wellName }));
  const from = (() => { const d = new Date(`${t}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); })();
  const listened = listenedDays([...byDay].map(([day, seconds]) => ({ day, seconds })));
  const journeys = readJourneys(journeySetting);
  const journeyDays = journeys.enrolments.flatMap((e) => [...(Number.isFinite(Date.parse(`${e.startDate}T00:00:00Z`)) ? [e.startDate] : []), ...Object.values(e.completedAtByDay ?? {}).filter((at) => Number.isFinite(at) && at > 0).map((at) => localDay(at, tz()))]);
  const activeDays = [...new Set([...listened, ...events.map((e) => e.day), ...journeyDays])];
  return { ...buildSummary({ today: t, tz: tz(), listenedDays: listened, activeDays, xpTotal: events.reduce((n, e) => n + e.amount, 0), xpWeek: events.filter((e) => e.day >= from).reduce((n, e) => n + e.amount, 0), target, sessions }), weekEvents: events.filter((e) => e.day >= from) };
}

let flushing = false;
/** Sends what happened on this device to the server when signed in and online. Safe to call any time; failures just try again later. */
export async function flush() {
  if (flushing || !navigator.onLine || !api.apiUrl) return;
  const { session } = await currentSession(); if (!session) return;
  flushing = true;
  try {
    for (const e of await db.events.where('synced').equals(0).toArray()) { await api.apiPost('/v1/tapestry/activity', { kind: e.kind, ref: e.ref || undefined, day: e.day, tz: tz() }); await db.events.update(e.id, { synced: 1 }); }
    for (const l of await db.listens.where('synced').equals(0).toArray()) { await api.apiPost('/v1/tapestry/activity', { id: l.id, kind: 'listen', seconds: l.seconds, day: l.day, wellName: l.wellName, tz: tz() }); await db.listens.update(l.id, { synced: 1 }); }
  } catch { /* offline or server busy: stays queued */ } finally { flushing = false; }
}

export interface ActivitySnapshotData { days?: RemoteDay[]; xpEvents?: RemoteXpEvent[]; targetDays?: number }

/**
 * Copies a server activity snapshot onto this device, so Home and Activity show
 * the person's real thread and XP after a fresh install or sign-in instead of
 * starting from zero. Snapshots from an older server (no days/xpEvents) are
 * ignored rather than wiping what is here.
 */
export async function applyActivitySnapshot(snap: ActivitySnapshotData, userId: string): Promise<void> {
  if (!Array.isArray(snap?.days) || !Array.isArray(snap?.xpEvents)) return;
  const owner = await getSetting<string>('activityOwner', '');
  await db.transaction('rw', [db.events, db.remoteDays, db.settings], async () => {
    if (owner && owner !== userId) {
      // A different person signed in on this device: their server activity must
      // not merge with the previous person's. Unsent local rows are left alone.
      await db.remoteDays.clear();
      await db.events.where('synced').equals(1).delete();
    }
    const merged = mergeEvents(await db.events.toArray(), snap.xpEvents!);
    await db.events.clear();
    if (merged.length) await db.events.bulkPut(merged);
    await db.remoteDays.clear();
    if (snap.days!.length) await db.remoteDays.bulkPut(snap.days!.map((d) => ({ day: d.day, seconds: Number(d.seconds) || 0 })));
    const pendingTarget = await db.settings.get('pendingTargetDays');
    if (!pendingTarget && Number.isInteger(snap.targetDays) && snap.targetDays! >= 1 && snap.targetDays! <= 7) {
      await db.settings.put({ key: 'targetDays', value: snap.targetDays, updatedAt: Date.now() });
    }
    await db.settings.put({ key: 'activityOwner', value: userId, updatedAt: Date.now() });
  });
}

let lastPullAt = 0;
/** Brings the server's activity record onto this device. Best effort; throttled because sync calls it often. */
export async function pullActivity(force = false): Promise<void> {
  if (!navigator.onLine || !api.apiUrl) return;
  if (!force && Date.now() - lastPullAt < 5 * 60_000) return;
  const userId = await sessionUserId();
  if (!userId) return;
  lastPullAt = Date.now();
  const snap = await api.apiGet<ActivitySnapshotData>('/v1/tapestry/activity');
  await applyActivitySnapshot(snap, userId);
}
