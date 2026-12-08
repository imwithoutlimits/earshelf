import { useEffect, useSyncExternalStore } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  addToQueue, advance, applySmartQueue, buildSmartQueue, buildRecovery, clearFinished, clearQueue, currentItem, dismissDoc, emptyQueue, fractionOf, moveBy, moveItem, playNext, pruneMarks,
  reconcileAvailability, removeItem, resolveQueueConflict, restoreDoc, sanitizeMarks, sanitizeQueue, setCurrent, snoozeDoc, startTarget, summarize,
  type ListeningQueue, type QueueItem, type RecoveryMarks, type RecoveryResult, type SmartCandidate,
} from '@wells/core';
import { db, getSetting, queueSync, setSetting, uid, type DocRecord } from './db';

/*
 * The listening queue and the "worth coming back to" choices, kept as two settings so they sync with the person's other settings
 * (see SYNCED_SETTINGS in sync.ts). Nothing here touches the player's own sentence queue.
 */
export const QUEUE_KEY = 'listeningQueue';
export const QUEUE_BACKUP_KEY = 'listeningQueueBackup'; // this device only: the copy that lost a conflict, so it can be restored
export const MARKS_KEY = 'recoveryMarks';

/* ---------- reading and changing the queue (one change at a time, so two quick taps never overwrite each other) ---------- */
let chain: Promise<unknown> = Promise.resolve();
async function readQueue(): Promise<ListeningQueue> {
  return sanitizeQueue(await getSetting<unknown>(QUEUE_KEY, null)) ?? emptyQueue(Date.now(), uid());
}
async function onDevice(): Promise<(docId: string) => boolean> {
  const ids = new Set((await db.docs.toCollection().primaryKeys()) as string[]);
  return (d) => ids.has(d);
}
function mutate<T>(fn: (q: ListeningQueue, avail: (docId: string) => boolean) => { queue: ListeningQueue; result: T }): Promise<T> {
  const run = chain.then(async () => {
    const q = await readQueue();
    const { queue, result } = fn(q, await onDevice());
    // A brand-new empty queue is not worth saving until something is in it.
    if (queue !== q) await setSetting(QUEUE_KEY, queue);
    return result;
  });
  chain = run.catch(() => undefined);
  return run;
}

/* ---------- messages the person should see, and requests to start playing ---------- */
let notice: string | null = null;
let noticeTimer: ReturnType<typeof setTimeout> | null = null;
const noticeSubs = new Set<() => void>();
function say(text: string) {
  notice = text;
  noticeSubs.forEach((f) => f());
  if (noticeTimer) clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { notice = null; noticeSubs.forEach((f) => f()); }, 7000);
}
export const useQueueNotice = () => useSyncExternalStore((f) => { noticeSubs.add(f); return () => { noticeSubs.delete(f); }; }, () => notice);

export interface PlayRequest { docId: string; /** open the full player (a tap on Play) or keep going quietly (moving on to the next item) */ openPlayer: boolean }
const playSubs = new Set<(r: PlayRequest) => void>();
export const onPlayRequest = (f: (r: PlayRequest) => void) => { playSubs.add(f); return () => { playSubs.delete(f); }; };
const requestPlay = (r: PlayRequest) => playSubs.forEach((f) => f(r));

const sheetSubs = new Set<() => void>();
let sheetOpen = false;
export const openQueueSheet = () => { sheetOpen = true; sheetSubs.forEach((f) => f()); };
export const closeQueueSheet = () => { sheetOpen = false; sheetSubs.forEach((f) => f()); };
export const useQueueSheetOpen = () => useSyncExternalStore((f) => { sheetSubs.add(f); return () => { sheetSubs.delete(f); }; }, () => sheetOpen);

/* ---------- actions ---------- */
export async function addDocToQueue(docId: string): Promise<boolean> {
  const added = await mutate((q) => { const r = addToQueue(q, docId, 'manual', Date.now(), uid); return { queue: r.queue, result: r.added }; });
  say(added ? 'Added to your listening queue.' : 'Already in your listening queue.');
  return added;
}
export async function playDocNext(docId: string): Promise<void> {
  await mutate((q) => ({ queue: playNext(q, docId, Date.now(), uid), result: null }));
  say('It will play next.');
}
export const removeQueueItem = (id: string) => mutate((q) => ({ queue: removeItem(q, id, Date.now()), result: null }));
export const moveQueueItem = (id: string, delta: -1 | 1) => mutate((q) => ({ queue: moveBy(q, id, delta, Date.now()), result: null }));
export const clearTheQueue = () => mutate((q) => ({ queue: clearQueue(q, Date.now()), result: null }));
export const clearFinishedItems = () => mutate((q) => ({ queue: clearFinished(q, Date.now()), result: null }));

/** Plays the queue from where it is: the current item if it can still be played, otherwise the first one that can. */
export async function startQueue(openPlayer = true): Promise<void> {
  const target = await mutate((q, avail) => {
    const fixed = reconcileAvailability(q, avail, Date.now());
    const t = startTarget(fixed, avail);
    return t ? { queue: setCurrent(fixed, t.id, Date.now()), result: t } : { queue: fixed, result: null as QueueItem | null };
  });
  if (!target) { say('Nothing in your queue can be played right now.'); return; }
  requestPlay({ docId: target.documentId, openPlayer });
}
/** Starts one particular item in the queue. */
export async function playQueueItem(itemId: string): Promise<void> {
  const t = await mutate((q, avail) => {
    const it = q.items.find((i) => i.id === itemId);
    if (!it || !avail(it.documentId)) return { queue: q, result: null as QueueItem | null };
    return { queue: setCurrent(q, itemId, Date.now()), result: it };
  });
  if (!t) { say('That document is not on this device.'); return; }
  requestPlay({ docId: t.documentId, openPlayer: true });
}
/**
 * Plays a document now without losing the queue: it takes the place of the current item, which stays in the list right after it
 * (still waiting, and it picks up from its saved place), so the queue carries on as before once this one is over.
 */
export async function playNowInQueue(docId: string): Promise<void> {
  await mutate((q) => {
    const at = q.items.findIndex((i) => i.id === q.currentId);
    const withIt = playNext(q, docId, Date.now(), uid);
    const it = withIt.items.find((i) => i.documentId === docId && (i.status === 'queued' || i.status === 'playing'));
    if (!it) return { queue: withIt, result: null };
    const placed = at >= 0 ? moveItem(withIt, it.id, at, Date.now()) : withIt;
    return { queue: setCurrent(placed, it.id, Date.now()), result: null };
  });
  requestPlay({ docId, openPlayer: true });
}
/** Throws the queue away and starts over with just this document. */
export async function replaceQueueWith(docId: string): Promise<void> {
  await mutate((q) => {
    const r = addToQueue(clearQueue(q, Date.now()), docId, 'manual', Date.now(), uid);
    const it = r.queue.items[0];
    return { queue: it ? setCurrent(r.queue, it.id, Date.now()) : r.queue, result: null };
  });
  requestPlay({ docId, openPlayer: true });
}
export async function skipCurrent(): Promise<void> {
  await moveOn('skipped');
}

async function moveOn(how: 'completed' | 'skipped'): Promise<boolean> {
  const out = await mutate((q, avail) => {
    if (!currentItem(q)) return { queue: q, result: null };
    const r = advance(q, how, avail, Date.now());
    return { queue: r.queue, result: r };
  });
  if (!out) return false;
  if (out.unavailable.length) {
    const titles = (await db.docs.bulkGet(out.unavailable.map((i) => i.documentId))).map((d, k) => d?.title ?? `item ${k + 1}`);
    say(`Skipped ${out.unavailable.length === 1 ? `“${titles[0]}”, which is` : `${out.unavailable.length} items, which are`} not on this device.`);
  }
  if (out.next) requestPlay({ docId: out.next.documentId, openPlayer: false });
  else say('Your listening queue is finished.');
  return true;
}

/**
 * The player reports a document reached its end. It only counts for the queue if it is the queue's current item: a document played
 * outside the queue never moves the queue along. (A sleep timer pauses the player and never reports an end, so it never advances.)
 */
export async function onDocumentEnded(docId: string): Promise<void> {
  const q = await readQueue();
  const cur = currentItem(q);
  if (!cur || cur.documentId !== docId) return;
  await moveOn('completed');
}

/** True when the player is in the middle of a queue item that has more waiting after it, so starting something else should ask first. */
export async function queueIsPlaying(docId: string | null): Promise<boolean> {
  if (!docId) return false;
  const q = await readQueue();
  const cur = currentItem(q);
  return !!cur && cur.status === 'playing' && cur.documentId === docId && q.items.some((i) => i.status === 'queued');
}

/* ---------- smart queue ---------- */
export async function buildSmart(opts: { durationTargetMin?: number; wellId?: string }): Promise<{ count: number; totalMin: number; overTarget: boolean }> {
  const [docs, progress, items] = await Promise.all([db.docs.toArray(), db.progress.toArray(), opts.wellId ? db.wellItems.where('wellId').equals(opts.wellId).toArray() : Promise.resolve([])]);
  const pm = new Map<string, { index: number; total: number; completed: boolean; updatedAt: number }>(progress.map((p) => [p.docId, p]));
  const pos = new Map(items.map((i) => [i.docId, i.position]));
  const candidates: SmartCandidate[] = docs.map((d) => {
    const p = pm.get(d.id);
    const f = fractionOf(p);
    return { documentId: d.id, createdAt: d.createdAt, lastPlayedAt: d.lastPlayedAt, remainingMin: d.durationMin * (1 - f), started: !!p && p.index > 0 && !p.completed, completed: !!p?.completed, wordCount: d.wordCount, wellPosition: pos.get(d.id), inWell: pos.has(d.id) };
  });
  const pick = buildSmartQueue(candidates, { durationTargetMin: opts.durationTargetMin, wellId: opts.wellId });
  if (pick.items.length) await mutate((q) => ({ queue: applySmartQueue(q, pick, opts.durationTargetMin, Date.now(), uid), result: null }));
  return { count: pick.items.length, totalMin: Math.round(pick.totalMin), overTarget: pick.overTarget };
}

/* ---------- two devices ---------- */
/**
 * Called by the sync when the cloud has a queue that is newer than this device's setting. The newer revision wins, and the copy that
 * loses is kept on this device so the person can bring it back; two different orders are never merged.
 */
export async function applyRemoteQueue(value: unknown, remoteUpdatedAt: number): Promise<void> {
  const remote = sanitizeQueue(value);
  const run = chain.then(async () => {
    const local = sanitizeQueue(await getSetting<unknown>(QUEUE_KEY, null));
    const { keep, backup } = resolveQueueConflict(local, remote);
    if (backup) await db.settings.put({ key: QUEUE_BACKUP_KEY, value: backup, updatedAt: Date.now() });
    if (keep && keep === remote) await db.settings.put({ key: QUEUE_KEY, value: keep, updatedAt: remoteUpdatedAt || Date.now() });
    else if (keep && keep === local) {
      // This device's copy is the newer queue: stamp it as just changed so it goes up to the cloud instead of being offered back again.
      await db.settings.put({ key: QUEUE_KEY, value: keep, updatedAt: Date.now() });
      await queueSync('user_preferences', 'prefs');
    }
  });
  chain = run.catch(() => undefined);
  await run;
}
export async function restoreQueueBackup(): Promise<void> {
  const back = sanitizeQueue(await getSetting<unknown>(QUEUE_BACKUP_KEY, null));
  if (!back) return;
  await mutate((q) => ({ queue: { ...back, revision: Math.max(q.revision, back.revision) + 1, updatedAt: Date.now() }, result: null }));
  await db.settings.delete(QUEUE_BACKUP_KEY);
}
export const dropQueueBackup = () => db.settings.delete(QUEUE_BACKUP_KEY);

/* ---------- reading the queue on screen ---------- */
export interface QueueRow { item: QueueItem; title: string; author?: string; durationMin: number; remainingSec: number; present: boolean }
export function useQueueView() {
  const raw = useLiveQuery(() => db.settings.get(QUEUE_KEY), [], undefined);
  const backup = useLiveQuery(() => db.settings.get(QUEUE_BACKUP_KEY), [], undefined);
  const queue = sanitizeQueue(raw?.value);
  const ids = queue ? queue.items.map((i) => i.documentId) : [];
  const data = useLiveQuery(async () => {
    const [docs, progress] = await Promise.all([db.docs.bulkGet(ids), db.progress.bulkGet(ids)]);
    return { docs, progress };
  }, [ids.join('|')], undefined);
  const rows: QueueRow[] = (queue?.items ?? []).map((item, n) => {
    const d = data?.docs[n], p = data?.progress[n];
    const f = fractionOf(p ?? undefined);
    return { item, title: d?.title ?? 'Not on this device', author: d?.author, durationMin: d?.durationMin ?? 0, remainingSec: d ? d.durationMin * 60 * (1 - f) : 0, present: !!d };
  });
  const sum = queue ? summarize(queue, (id) => rows.find((r) => r.item.documentId === id)?.remainingSec ?? 0) : { waiting: 0, total: 0, remainingSec: 0, allDone: false };
  const live = new Set(rows.filter((r) => r.item.status === 'queued' || r.item.status === 'playing').map((r) => r.item.documentId));
  const current = rows.find((r) => r.item.id === queue?.currentId) ?? null;
  const next = rows.find((r) => r.item.status === 'queued' && r.present) ?? null;
  return { queue, rows, summary: sum, live, current, next, hasBackup: !!sanitizeQueue(backup?.value), ready: raw !== undefined || data !== undefined };
}

/* ---------- worth coming back to ---------- */
export function useRecovery(): { ready: boolean; result: RecoveryResult; docs: Map<string, DocRecord> } {
  const data = useLiveQuery(async () => {
    const [docs, progress, marks] = await Promise.all([db.docs.toArray(), db.progress.toArray(), getSetting<unknown>(MARKS_KEY, {})]);
    return { docs, progress, marks: sanitizeMarks(marks) };
  }, [], undefined);
  if (!data) return { ready: false, result: { items: [], snoozed: [], dismissed: [] }, docs: new Map() };
  const pm = new Map(data.progress.map((p) => [p.docId, p]));
  return { ready: true, result: buildRecovery(data.docs, pm, data.marks, Date.now()), docs: new Map(data.docs.map((d) => [d.id, d])) };
}
async function changeMarks(fn: (m: RecoveryMarks) => RecoveryMarks) {
  const cur = sanitizeMarks(await getSetting<unknown>(MARKS_KEY, {}));
  const ids = new Set((await db.docs.toCollection().primaryKeys()) as string[]);
  await setSetting(MARKS_KEY, pruneMarks(fn(cur), ids, Date.now()));
}
export const snoozeRecovery = (docId: string, days: number) => changeMarks((m) => snoozeDoc(m, docId, days, Date.now()));
export const dismissRecovery = (docId: string) => changeMarks((m) => dismissDoc(m, docId, Date.now()));
export const restoreRecovery = (docId: string) => changeMarks((m) => restoreDoc(m, docId));

/** Keeps the saved queue in line with what is on this device (a document deleted elsewhere shows as unavailable). Runs after sync. */
export function useQueueReconcile(syncedAt: number | undefined) {
  useEffect(() => { void mutate((q, avail) => ({ queue: reconcileAvailability(q, avail, Date.now()), result: null })); }, [syncedAt]);
}
