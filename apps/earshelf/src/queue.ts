import { useSyncExternalStore } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { EMPTY_RECOVERY, addToQueue, advanceQueue, buildSmartQueue, clearQueue, dismiss, emptyQueue, markUnavailable, currentItem, moveItem, playNext, previousQueueItem, pruneRecovery, readQueue, readRecovery, reconcileQueue, removeItem, restoreQueue, restore, retreatQueue, retryItem, shouldAdvanceQueueOnFinish, snooze, startQueue,
  type ListeningQueue, type QueueSource, type RecoveryState, type SmartMode } from '@wells/core';
import { db, getSetting, setSetting, uid } from './db';
import { player } from './hooks';

/**
 * The listening queue and the "pick up where you left off" choices. Both are plain settings (`listeningQueue`, `recoveryState`),
 * so they are kept on this device first and follow the person between devices with the other synced settings: the newest change wins
 * as a whole, it is never half-merged. No new table is needed.
 */
export const QUEUE_KEY = 'listeningQueue';
const RECOVERY_KEY = 'recoveryState';

export const useQueue = (): ListeningQueue => readQueue(useLiveQuery(() => getSetting<unknown>(QUEUE_KEY, null), [], null));
export const useRecoveryState = (): RecoveryState => readRecovery(useLiveQuery(() => getSetting<unknown>(RECOVERY_KEY, null), [], null));

/* ---------- a short message the screens can show ("Added to your queue.", "Skipped: needs a connection.") ---------- */
let notice = '';
const listeners = new Set<() => void>();
export function say(message: string) { notice = message; listeners.forEach((f) => f()); if (message) setTimeout(() => { if (notice === message) { notice = ''; listeners.forEach((f) => f()); } }, 5000); }
export const useQueueNotice = (): string => useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; }, () => notice);

/* ---------- changing the queue ---------- */
async function mutate<T>(fn: (q: ListeningQueue, now: number) => { queue: ListeningQueue; value: T }): Promise<T> {
  const orig = readQueue(await getSetting<unknown>(QUEUE_KEY, null));
  const q = reconcileQueue(orig, new Set((await db.docs.filter((doc) => !doc.ephemeral).primaryKeys()) as string[]), Date.now());
  const { queue, value } = fn(q, Date.now());
  if (queue.rev !== orig.rev) await setSetting(QUEUE_KEY, queue); // saved only when something really changed
  return value;
}

export async function queueAdd(docId: string, source: QueueSource = 'manual'): Promise<string> {
  if (docId.startsWith('sample-') || (await db.docs.get(docId))?.ephemeral) { const msg = 'The sample is for listening on its own and cannot be queued.'; say(msg); return msg; }
  const msg = await mutate((q, now) => { const r = addToQueue(q, docId, { now, id: uid(), source }); return { queue: r.queue, value: r.added ? 'Added to your listening queue.' : r.reason === 'full' ? 'Your queue is full (100 items). Remove one first.' : 'Already in your queue.' }; });
  say(msg); return msg;
}
export async function queueAddMany(docIds: string[]): Promise<string> {
  const eligible = docIds.filter((id) => !id.startsWith('sample-'));
  if (docIds.length > 0 && eligible.length === 0) { const msg = 'The sample is for listening on its own and cannot be queued.'; say(msg); return msg; }
  const msg = await mutate((q, now) => { let cur = q, n = 0; for (const d of eligible) { const r = addToQueue(cur, d, { now, id: uid() }); if (r.added) { cur = r.queue; n++; } } return { queue: cur, value: n ? `Added ${n} ${n === 1 ? 'item' : 'items'} to your listening queue.` : 'Those are already in your queue.' }; });
  say(msg); return msg;
}
export async function queuePlayNext(docId: string): Promise<void> { if (docId.startsWith('sample-') || (await db.docs.get(docId))?.ephemeral) { say('The sample is for listening on its own and cannot be queued.'); return; } await mutate((q, now) => ({ queue: playNext(q, docId, { now, id: uid() }), value: null })); say('It will play next.'); }
export const queueRemove = (itemId: string) => mutate((q, now) => ({ queue: removeItem(q, itemId, now), value: null }));
export const queueMove = (itemId: string, dir: -1 | 1) => mutate((q, now) => ({ queue: moveItem(q, itemId, dir, now), value: null }));
export const queueClear = () => mutate((q, now) => ({ queue: clearQueue(q, now), value: null }));
export const queueRestore = () => mutate((q, now) => ({ queue: restoreQueue(q, now), value: null }));
export const queueRetry = (itemId: string) => mutate((q, now) => ({ queue: retryItem(q, itemId, now), value: null }));

/** Builds a queue for the person, only when they ask. `replace` swaps what is there (it can be undone); otherwise the picks go to the end. */
export async function queueBuild(o: { mode: SmartMode; targetMin?: number; wellId?: string; replace: boolean }): Promise<number> {
  const [docs, progress, rec] = await Promise.all([db.docs.filter((doc) => !doc.ephemeral).toArray(), db.progress.toArray(), getSetting<unknown>(RECOVERY_KEY, null)]);
  const wellDocIds = o.wellId ? (await db.wellItems.where('wellId').equals(o.wellId).toArray()).sort((a, b) => a.position - b.position).map((i) => i.docId) : undefined;
  const n = await mutate((q, now) => {
    const base = o.replace ? clearQueue(q, now) : q;
    const waiting = new Set(base.items.filter((i) => i.status === 'queued' || i.status === 'playing').map((i) => i.docId));
    const picks = buildSmartQueue(docs, progress, { mode: o.mode, targetMin: o.targetMin, wellDocIds, recovery: readRecovery(rec), now, skip: waiting });
    let cur = base; let added = 0;
    for (const p of picks) { const r = addToQueue(cur, p.docId, { now, id: uid(), source: p.source }); if (r.added) { cur = r.queue; added++; } }
    return { queue: cur, value: added };
  });
  say(n ? `Built a queue of ${n} ${n === 1 ? 'item' : 'items'}.` : 'Nothing suitable was found. Try another choice, or add something to your library.');
  return n;
}

/* ---------- playing it ---------- */
type StartFn = (docId: string, opts: { open: boolean }) => void;
let startDoc: StartFn | null = null;
/** The app registers how to start a document, so the queue can start the next one by itself. */
export const setQueueStarter = (fn: StartFn | null) => { startDoc = fn; };

/** Can this document be played right now? A natural voice needs a connection unless its audio was saved on this device. */
async function whyNotPlayable(docId: string): Promise<string | null> {
  const doc = await db.docs.get(docId);
  if (!doc) return 'This document was deleted from your library.';
  if (doc.ephemeral) return 'The sample is for listening on its own and cannot be added to the queue.';
  if (!navigator.onLine && (await getSetting('useServerVoice', false)) && (await db.audio.where('docId').equals(docId).count()) === 0) return 'Needs a connection for the natural voice, and no audio is saved on this device.';
  return null;
}

/** Throws away the queue (it can be put back) and plays this one book now, as the first item of a new queue. */
export async function queueReplaceWith(docId: string): Promise<void> {
  if (docId.startsWith('sample-') || (await db.docs.get(docId))?.ephemeral) { say('The sample is for listening on its own and cannot be queued.'); return; }
  const item = await mutate((q, now) => {
    const added = addToQueue(clearQueue(q, now), docId, { now, id: uid() });
    const s = startQueue(added.queue, now);
    return { queue: s.queue, value: s.item };
  });
  if (item) startDoc?.(item.docId, { open: true });
}

/** Starts the queue (or one chosen item). Unplayable items are marked and the next one is tried; the listener is told what was passed over. */
export async function queueStart(itemId?: string, opts: { open?: boolean } = {}): Promise<boolean> {
  for (let guard = 0; guard < 120; guard++) {
    const picked = await mutate((q, now) => { const s = startQueue(q, now, guard === 0 ? itemId : undefined); return { queue: s.queue, value: s.item }; });
    if (!picked) { say('Nothing is waiting in your queue.'); return false; }
    const why = await whyNotPlayable(picked.docId);
    if (!why) { startDoc?.(picked.docId, { open: opts.open ?? true }); return true; }
    await mutate((q, now) => ({ queue: markUnavailable(q, picked.id, why, now), value: null }));
    say(`Skipped: ${why}`);
  }
  return false;
}

/**
 * Starts an item advanceQueue/retreatQueue already picked, through the same
 * path as a manual start (which checks it can be played and passes over
 * unplayable items), without popping the full player open over whatever the
 * person is doing — on the lock screen that would be nobody.
 */
async function startPickedItem(itemId: string): Promise<void> {
  await mutate((qq, now) => ({ queue: { ...qq, items: qq.items.map((i) => (i.id === itemId ? { ...i, status: 'queued' as const } : i)), currentId: null, rev: qq.rev + 1, updatedAt: now }, value: null }));
  await queueStart(itemId, { open: false });
}

/** The book that was playing has ended. If it was the queue's current item, the next one starts. A sleep timer or a pause never ends a book, so they never advance the queue. */
export async function onDocFinished(docId: string): Promise<void> {
  const q = readQueue(await getSetting<unknown>(QUEUE_KEY, null));
  // Research Listen (and any other in-place playback) finishes without
  // touching the queue: only the queue's own current item advances it.
  if (!shouldAdvanceQueueOnFinish(q, docId)) return;
  const next = await mutate((qq, now) => { const r = advanceQueue(qq, now, 'completed'); return { queue: r.queue, value: r.next }; });
  if (!next) { say('Your listening queue is finished.'); return; }
  await startPickedItem(next.id);
}

/**
 * Lock-screen next/previous-book buttons (Android media card; the native
 * session emits queueNext/queuePrevious and NativePlayerController routes
 * them here). Next skips the current book and starts the next one waiting
 * in the listening queue; previous goes back one book, leaving the current
 * one waiting so next returns to it. When the playing document is not the
 * queue's current item (a book opened on its own, Research Listen), the
 * buttons move by section inside the document instead — they must never
 * silently reorder a queue the listener is not playing from. At the ends
 * of the queue they say so and keep playing: losing your place to a stray
 * lock-screen tap would be worse than the button doing nothing.
 */
export async function onQueueNavigation(direction: 'next' | 'previous', docId: string): Promise<void> {
  const q = readQueue(await getSetting<unknown>(QUEUE_KEY, null));
  if (currentItem(q)?.docId !== docId) {
    if (direction === 'next') player.nextSection(); else player.previousSection();
    return;
  }
  if (direction === 'next') {
    // Peek first: with nothing waiting after this book, next must not mark
    // the playing book skipped while it keeps playing.
    const at = q.items.findIndex((i) => i.id === q.currentId);
    if (!q.items.slice(at + 1).some((i) => i.status === 'queued')) { say('No next book in your queue.'); return; }
    const next = await mutate((qq, now) => { const r = advanceQueue(qq, now, 'skipped'); return { queue: r.queue, value: r.next }; });
    if (!next) { say('No next book in your queue.'); return; }
    await startPickedItem(next.id);
    return;
  }
  const prev = previousQueueItem(q);
  if (!prev) { player.previousSection(); return; } // first book: previous means restart this section
  const why = await whyNotPlayable(prev.docId);
  if (why) { say(`Skipped: ${why}`); return; }
  const back = await mutate((qq, now) => { const r = retreatQueue(qq, now); return { queue: r.queue, value: r.previous }; });
  if (!back) { player.previousSection(); return; }
  await startPickedItem(back.id);
}

let installed = false;
/** Watches for a finished book. Call once. */
export function installQueueAdvance() {
  if (installed) return;
  installed = true;
  const prev = player.onProgress;
  player.onProgress = (docId, index, completed) => { prev(docId, index, completed); if (completed) void onDocFinished(docId); };
  // Android lock-screen previous/next-book buttons (native player only; the
  // browser player has no such surface, so the property simply is not there).
  if ('onQueueNavigation' in player) {
    player.onQueueNavigation = (direction, docId) => { void onQueueNavigation(direction, docId); };
  }
}

/* ---------- pick up where you left off ---------- */
async function mutateRecovery(fn: (s: RecoveryState, now: number, ids: Set<string>) => RecoveryState) {
  const ids = new Set((await db.docs.toCollection().primaryKeys()) as string[]);
  const now = Date.now();
  await setSetting(RECOVERY_KEY, pruneRecovery(fn(readRecovery(await getSetting<unknown>(RECOVERY_KEY, null)), now, ids), ids, now));
}
export const WEEK = 7 * 86_400_000;
export const recoverySnooze = (docId: string, ms = WEEK) => mutateRecovery((s, now) => snooze(s, docId, now + ms));
export const recoveryDismiss = (docId: string) => mutateRecovery((s) => dismiss(s, docId));
export const recoveryRestore = (docId: string) => mutateRecovery((s) => restore(s, docId));
export { EMPTY_RECOVERY, emptyQueue };
