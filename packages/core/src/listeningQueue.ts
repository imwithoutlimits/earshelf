import { fractionOf, isHidden, isPlayable, type RecDoc, type RecProgress, type RecoveryState } from './recovery.ts';

/**
 * The listening queue: a list of whole documents that play one after another.
 * Pure: every function takes a queue and returns a new one, so it is easy to test and to save as one value.
 * The order of `items` IS the order of play. Nothing here reorders by itself: only the person (or a "build me a queue" they asked for) does.
 */
export type QueueSource = 'manual' | 'smart_continue' | 'smart_new' | 'well';
export type QueueStatus = 'queued' | 'playing' | 'completed' | 'skipped' | 'unavailable';
export interface QueueItem { id: string; docId: string; addedAt: number; source: QueueSource; status: QueueStatus; /** Why it is unavailable, in words for the listener. */ note?: string }
export interface ListeningQueue {
  v: 1;
  /** Goes up on every change, so two copies of the queue can be told apart. */
  rev: number; updatedAt: number;
  items: QueueItem[];
  currentId: string | null;
  /** What "Clear" removed, so it can be put back. */
  previous?: { at: number; items: QueueItem[] };
}
export const MAX_ACTIVE = 100;
const KEEP_FINISHED = 20;

export const emptyQueue = (): ListeningQueue => ({ v: 1, rev: 0, updatedAt: 0, items: [], currentId: null });
const isActive = (i: QueueItem) => i.status === 'queued' || i.status === 'playing' || i.status === 'unavailable';
const touch = (q: ListeningQueue, now: number, items: QueueItem[], currentId: string | null = q.currentId): ListeningQueue => {
  // Old finished and skipped entries are dropped so the saved queue never grows without limit.
  const finished = items.filter((i) => !isActive(i)), keep = new Set(finished.slice(-KEEP_FINISHED).map((i) => i.id));
  const kept = items.filter((i) => isActive(i) || keep.has(i.id));
  return { ...q, rev: q.rev + 1, updatedAt: now, items: kept, currentId: kept.some((i) => i.id === currentId) ? currentId : null };
};

/** Reads a saved queue, whatever shape it is in. */
export function readQueue(v: unknown): ListeningQueue {
  const o = (v && typeof v === 'object' ? v : {}) as Partial<ListeningQueue>;
  const items = Array.isArray(o.items) ? o.items.filter((i): i is QueueItem => !!i && typeof i.id === 'string' && typeof i.docId === 'string' && typeof i.status === 'string').slice(0, 300) : [];
  return { v: 1, rev: typeof o.rev === 'number' ? o.rev : 0, updatedAt: typeof o.updatedAt === 'number' ? o.updatedAt : 0, items, currentId: typeof o.currentId === 'string' && items.some((i) => i.id === o.currentId) ? o.currentId : null, previous: o.previous && Array.isArray(o.previous.items) ? o.previous : undefined };
}

export const activeItems = (q: ListeningQueue) => q.items.filter(isActive);
export const waitingItems = (q: ListeningQueue) => q.items.filter((i) => i.status === 'queued');
export const currentItem = (q: ListeningQueue) => q.items.find((i) => i.id === q.currentId) ?? null;
export const inQueue = (q: ListeningQueue, docId: string) => activeItems(q).some((i) => i.docId === docId);

/** Adds a document at the end. A document that is already waiting is not added twice. */
export function addToQueue(q: ListeningQueue, docId: string, o: { now: number; id: string; source?: QueueSource }): { queue: ListeningQueue; added: boolean; reason?: 'duplicate' | 'full' } {
  if (inQueue(q, docId)) return { queue: q, added: false, reason: 'duplicate' };
  if (activeItems(q).length >= MAX_ACTIVE) return { queue: q, added: false, reason: 'full' };
  return { queue: touch(q, o.now, [...q.items, { id: o.id, docId, addedAt: o.now, source: o.source ?? 'manual', status: 'queued' }]), added: true };
}

/** Puts a document right after the one playing (or first, when nothing is playing). If it was already waiting, it moves up. */
export function playNext(q: ListeningQueue, docId: string, o: { now: number; id: string; source?: QueueSource }): ListeningQueue {
  const existing = activeItems(q).find((i) => i.docId === docId && i.id !== q.currentId);
  const rest = q.items.filter((i) => i !== existing);
  const item: QueueItem = existing ? { ...existing, status: 'queued' } : { id: o.id, docId, addedAt: o.now, source: o.source ?? 'manual', status: 'queued' };
  const at = q.currentId ? rest.findIndex((i) => i.id === q.currentId) + 1 : firstActiveIndex(rest);
  return touch(q, o.now, [...rest.slice(0, at), item, ...rest.slice(at)]);
}
const firstActiveIndex = (items: QueueItem[]) => { const i = items.findIndex(isActive); return i < 0 ? items.length : i; };

export function removeItem(q: ListeningQueue, itemId: string, now: number): ListeningQueue {
  return touch(q, now, q.items.filter((i) => i.id !== itemId), q.currentId === itemId ? null : q.currentId);
}

/** Moves an item one place up (-1) or down (+1) among the items still to come. */
export function moveItem(q: ListeningQueue, itemId: string, dir: -1 | 1, now: number): ListeningQueue {
  const at = q.items.findIndex((i) => i.id === itemId);
  if (at < 0) return q;
  let to = at + dir;
  while (to >= 0 && to < q.items.length && !isActive(q.items[to])) to += dir; // step over finished entries
  if (to < 0 || to >= q.items.length) return q;
  const items = [...q.items]; [items[at], items[to]] = [items[to], items[at]];
  return touch(q, now, items);
}

/** Empties the queue, but keeps what was in it so it can be put back. */
export function clearQueue(q: ListeningQueue, now: number): ListeningQueue {
  const was = activeItems(q);
  return { ...touch(q, now, [], null), previous: was.length ? { at: now, items: was.map((i) => ({ ...i, status: i.status === 'playing' ? 'queued' : i.status })) } : q.previous };
}
export function restoreQueue(q: ListeningQueue, now: number): ListeningQueue {
  if (!q.previous?.items.length) return q;
  return { ...touch(q, now, q.previous.items, null), previous: undefined };
}

/** Starts at a chosen item, or the first one waiting. Anything that was playing goes back to waiting. */
export function startQueue(q: ListeningQueue, now: number, itemId?: string): { queue: ListeningQueue; item: QueueItem | null } {
  const target = itemId ? q.items.find((i) => i.id === itemId && (i.status === 'queued' || i.status === 'playing')) : (currentItem(q)?.status === 'playing' ? currentItem(q)! : waitingItems(q)[0]);
  if (!target) return { queue: q, item: null };
  const items = q.items.map((i) => (i.id === target.id ? { ...i, status: 'playing' as const } : i.status === 'playing' ? { ...i, status: 'queued' as const } : i));
  return { queue: touch(q, now, items, target.id), item: { ...target, status: 'playing' } };
}

/**
 * The playing item ended (or was skipped): mark it, and move on to the next one waiting after it.
 * Items that cannot be played are passed over but stay in the list, marked, so the listener can see what was left out.
 */
export function advanceQueue(q: ListeningQueue, now: number, how: 'completed' | 'skipped' = 'completed'): { queue: ListeningQueue; next: QueueItem | null } {
  const cur = currentItem(q);
  if (!cur) return { queue: q, next: null };
  const at = q.items.findIndex((i) => i.id === cur.id);
  let items = q.items.map((i) => (i.id === cur.id ? { ...i, status: how } : i));
  const next = items.slice(at + 1).find((i) => i.status === 'queued') ?? null;
  if (!next) return { queue: touch(q, now, items, null), next: null };
  items = items.map((i) => (i.id === next.id ? { ...i, status: 'playing' as const } : i));
  return { queue: touch(q, now, items, next.id), next: { ...next, status: 'playing' } };
}

/**
 * The item before the playing one that could be played again (lock-screen
 * "previous book"): the nearest earlier entry that finished, was skipped, or
 * is still waiting. Unavailable entries are passed over — going back should
 * land on a book, not on a note about why one cannot play.
 */
export function previousQueueItem(q: ListeningQueue): QueueItem | null {
  const cur = currentItem(q);
  if (!cur) return null;
  const at = q.items.findIndex((i) => i.id === cur.id);
  for (let k = at - 1; k >= 0; k--) {
    if (q.items[k].status !== 'unavailable') return q.items[k];
  }
  return null;
}

/**
 * Go back one book (lock-screen previous): the previous item becomes the
 * playing one and the item left behind goes back to waiting — it was not
 * finished or skipped, so a later "next" returns to it. No previous item:
 * the queue is returned unchanged and `previous` is null.
 */
export function retreatQueue(q: ListeningQueue, now: number): { queue: ListeningQueue; previous: QueueItem | null } {
  const cur = currentItem(q);
  const prev = previousQueueItem(q);
  if (!cur || !prev) return { queue: q, previous: null };
  const items = q.items.map((i) =>
    i.id === prev.id ? { ...i, status: 'playing' as const, note: undefined }
    : i.id === cur.id ? { ...i, status: 'queued' as const }
    : i);
  return { queue: touch(q, now, items, prev.id), previous: { ...prev, status: 'playing' } };
}

/**
 * Should finishing `docId` advance the queue? Only when it is the queue's
 * current item. Research Listen plays in place without touching the queue,
 * so a research article finishing (or being paused/resumed) must never
 * complete, skip, or reorder the queue's current item; returning to the
 * queue afterwards resumes that same item via startQueue.
 */
export const shouldAdvanceQueueOnFinish = (q: ListeningQueue, docId: string): boolean => currentItem(q)?.docId === docId;

export function markUnavailable(q: ListeningQueue, itemId: string, note: string, now: number): ListeningQueue {
  const items = q.items.map((i) => (i.id === itemId ? { ...i, status: 'unavailable' as const, note } : i));
  return touch(q, now, items, q.currentId === itemId ? null : q.currentId);
}
/** Gives an unavailable item another chance. */
export function retryItem(q: ListeningQueue, itemId: string, now: number): ListeningQueue {
  return touch(q, now, q.items.map((i) => (i.id === itemId && i.status === 'unavailable' ? { ...i, status: 'queued' as const, note: undefined } : i)));
}

/** Marks items whose document no longer exists. Nothing is removed silently: the person sees them and decides. */
export function reconcileQueue(q: ListeningQueue, existing: ReadonlySet<string>, now: number): ListeningQueue {
  const gone = q.items.filter((i) => isActive(i) && i.status !== 'unavailable' && !existing.has(i.docId));
  if (!gone.length) return q;
  const ids = new Set(gone.map((i) => i.id));
  return touch(q, now, q.items.map((i) => (ids.has(i.id) ? { ...i, status: 'unavailable' as const, note: 'This document was deleted from your library.' } : i)), ids.has(q.currentId ?? '') ? null : q.currentId);
}

/** How many items wait and about how long they take, from the documents' lengths and how far the listener already is. */
export function queueSummary(q: ListeningQueue, docs: ReadonlyMap<string, RecDoc>, progress: ReadonlyMap<string, RecProgress>) {
  let minutes = 0, count = 0;
  for (const i of q.items) {
    if (i.status !== 'queued' && i.status !== 'playing') continue;
    const d = docs.get(i.docId); if (!d) continue;
    count++; minutes += Math.max(1, Math.round(d.durationMin * (1 - fractionOf(progress.get(i.docId)))));
  }
  return { count, minutes };
}

/* ---------- "build me a queue" ---------- */
export type SmartMode = 'continue' | 'new' | 'mix' | 'well';
export interface SmartOptions { mode: SmartMode; targetMin?: number; /** For 'well': the documents in that well, in the well's order. */ wellDocIds?: readonly string[]; recovery: RecoveryState; now: number; /** Documents already waiting are never picked again. */ skip?: ReadonlySet<string> }
export interface SmartPick { docId: string; source: QueueSource }

/**
 * Picks documents for a queue. The rules are plain and explainable: unfinished ones by most recent activity, new ones newest first,
 * a well in the well's own order. With a time target, items that fit are added in order and items that would go over are passed
 * over; if nothing fits, the shortest one is taken, so the queue is never empty for a reason the listener cannot see.
 */
export function buildSmartQueue(docs: readonly RecDoc[], progress: readonly RecProgress[], o: SmartOptions): SmartPick[] {
  const pm = new Map(progress.map((p) => [p.docId, p]));
  const ok = (d: RecDoc) => isPlayable(d) && !o.skip?.has(d.id) && !isHidden(o.recovery, d.id, o.now) && !pm.get(d.id)?.completed;
  const act = (d: RecDoc) => Math.max(d.lastPlayedAt ?? 0, pm.get(d.id)?.updatedAt ?? 0) || d.createdAt;
  const started = (d: RecDoc) => (pm.get(d.id)?.index ?? 0) > 0;
  const byId = new Map(docs.map((d) => [d.id, d]));
  const cont = docs.filter((d) => ok(d) && started(d)).sort((a, b) => act(b) - act(a) || (a.id < b.id ? -1 : 1));
  const fresh = docs.filter((d) => ok(d) && !started(d)).sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? -1 : 1));
  let ordered: SmartPick[];
  if (o.mode === 'continue') ordered = cont.map((d) => ({ docId: d.id, source: 'smart_continue' as const }));
  else if (o.mode === 'new') ordered = fresh.map((d) => ({ docId: d.id, source: 'smart_new' as const }));
  else if (o.mode === 'well') ordered = (o.wellDocIds ?? []).map((id) => byId.get(id)).filter((d): d is RecDoc => !!d && ok(d)).map((d) => ({ docId: d.id, source: 'well' as const }));
  else ordered = [...cont.map((d) => ({ docId: d.id, source: 'smart_continue' as const })), ...fresh.map((d) => ({ docId: d.id, source: 'smart_new' as const }))];
  if (!o.targetMin) return ordered.slice(0, MAX_ACTIVE);
  const left = (id: string) => Math.max(1, Math.round(byId.get(id)!.durationMin * (1 - fractionOf(pm.get(id)))));
  const out: SmartPick[] = []; let total = 0;
  for (const p of ordered) {
    const m = left(p.docId);
    if (total + m <= o.targetMin) { out.push(p); total += m; }
  }
  // Nothing fits the time asked for: take the shortest one rather than an empty queue.
  if (!out.length && ordered.length) out.push([...ordered].sort((a, b) => left(a.docId) - left(b.docId))[0]);
  return out;
}
