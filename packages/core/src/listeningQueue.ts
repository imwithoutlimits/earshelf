/**
 * The cross-document listening queue (ES-01): a list of library items to listen to one after another.
 *
 * This is separate from the player's own queue, which moves through the sentences of ONE document. Everything here is a pure function
 * from one queue to the next, so the order, the edges and the conflicts can be tested without a screen. The person's manual order is
 * never rearranged by anything except the person; smart suggestions are only ever built when asked for.
 */

export type QueueSource = 'manual' | 'smart_continue' | 'smart_new' | 'well';
export type QueueItemStatus = 'queued' | 'playing' | 'completed' | 'skipped' | 'unavailable';
export interface QueueItem { id: string; documentId: string; addedAt: number; source: QueueSource; status: QueueItemStatus }
export interface ListeningQueue {
  id: string;
  /** Goes up by one on every change. Two devices compare this to tell whose copy is newer. */
  revision: number;
  mode: 'manual' | 'smart';
  durationTargetMin?: number;
  createdAt: number;
  updatedAt: number;
  /** The item being listened to now (or last), if any. */
  currentId: string | null;
  items: QueueItem[];
}

export const MAX_QUEUE = 200;
export const DURATION_TARGETS = [10, 20, 30, 45, 60] as const;

export function emptyQueue(now: number, id: string): ListeningQueue {
  return { id, revision: 0, mode: 'manual', createdAt: now, updatedAt: now, currentId: null, items: [] };
}

const touch = (q: ListeningQueue, now: number, patch: Partial<ListeningQueue>): ListeningQueue => ({ ...q, ...patch, revision: q.revision + 1, updatedAt: now });
const isLive = (s: QueueItemStatus) => s === 'queued' || s === 'playing' || s === 'unavailable';
const indexOfId = (q: ListeningQueue, id: string | null) => (id ? q.items.findIndex((i) => i.id === id) : -1);

/** Adds a document at the end. A document already waiting is not added twice; one that was finished or skipped goes back in line. */
export function addToQueue(q: ListeningQueue, documentId: string, source: QueueSource, now: number, makeId: () => string): { queue: ListeningQueue; added: boolean } {
  const existing = q.items.find((i) => i.documentId === documentId);
  if (existing && isLive(existing.status)) return { queue: q, added: false };
  if (!existing && q.items.filter((i) => isLive(i.status)).length >= MAX_QUEUE) return { queue: q, added: false };
  const fresh: QueueItem = { id: makeId(), documentId, addedAt: now, source, status: 'queued' };
  const items = existing ? [...q.items.filter((i) => i.id !== existing.id), fresh] : [...q.items, fresh];
  return { queue: touch(q, now, { items, currentId: q.currentId === existing?.id ? null : q.currentId }), added: true };
}

/** Puts a document right after the one being listened to (or first, if nothing is). If it is already in the queue it moves there. */
export function playNext(q: ListeningQueue, documentId: string, now: number, makeId: () => string): ListeningQueue {
  const existing = q.items.find((i) => i.documentId === documentId && isLive(i.status));
  const rest = existing ? q.items.filter((i) => i.id !== existing.id) : q.items.filter((i) => !(i.documentId === documentId));
  const item: QueueItem = existing ? { ...existing, status: existing.status === 'unavailable' ? 'unavailable' : 'queued' } : { id: makeId(), documentId, addedAt: now, source: 'manual', status: 'queued' };
  const at = indexOfId({ ...q, items: rest }, q.currentId);
  const items = [...rest.slice(0, at + 1), item, ...rest.slice(at + 1)];
  return touch(q, now, { items });
}

export function removeItem(q: ListeningQueue, itemId: string, now: number): ListeningQueue {
  const at = indexOfId(q, itemId);
  if (at < 0) return q;
  const items = q.items.filter((i) => i.id !== itemId);
  let currentId = q.currentId;
  if (currentId === itemId) currentId = items.slice(at).find((i) => i.status === 'queued')?.id ?? null;
  return touch(q, now, { items, currentId });
}

/** Moves one item to a new place (the place is a position in the list as it is after the item is taken out). */
export function moveItem(q: ListeningQueue, itemId: string, toIndex: number, now: number): ListeningQueue {
  const from = indexOfId(q, itemId);
  if (from < 0) return q;
  const items = q.items.filter((i) => i.id !== itemId);
  const to = Math.min(items.length, Math.max(0, Math.round(toIndex)));
  if (to === from) return q;
  items.splice(to, 0, q.items[from]);
  return touch(q, now, { items });
}
/** One step up or down, for the move buttons that work without dragging. */
export function moveBy(q: ListeningQueue, itemId: string, delta: -1 | 1, now: number): ListeningQueue {
  const from = indexOfId(q, itemId);
  if (from < 0) return q;
  const to = from + delta;
  if (to < 0 || to >= q.items.length) return q;
  return moveItem(q, itemId, to, now);
}

export function clearQueue(q: ListeningQueue, now: number): ListeningQueue {
  if (!q.items.length && !q.currentId) return q;
  return touch(q, now, { items: [], currentId: null });
}
/** Takes finished and skipped items out of the list, keeping what is still to come. */
export function clearFinished(q: ListeningQueue, now: number): ListeningQueue {
  const items = q.items.filter((i) => isLive(i.status));
  if (items.length === q.items.length) return q;
  return touch(q, now, { items });
}

/** Marks one item as the one playing now (and the previous one, if still marked playing, goes back to waiting). */
export function setCurrent(q: ListeningQueue, itemId: string, now: number): ListeningQueue {
  const at = indexOfId(q, itemId);
  if (at < 0) return q;
  const items = q.items.map((i) => (i.id === itemId ? { ...i, status: 'playing' as const } : i.status === 'playing' ? { ...i, status: 'queued' as const } : i));
  return touch(q, now, { items, currentId: itemId });
}
export const currentItem = (q: ListeningQueue): QueueItem | null => q.items.find((i) => i.id === q.currentId) ?? null;

/** What plays when the person presses Play on the queue: the current item if it can still be played, otherwise the first one that can. */
export function startTarget(q: ListeningQueue, isAvailable: (documentId: string) => boolean): QueueItem | null {
  const cur = currentItem(q);
  if (cur && cur.status !== 'completed' && cur.status !== 'skipped' && isAvailable(cur.documentId)) return cur;
  return q.items.find((i) => (i.status === 'queued' || i.status === 'playing') && isAvailable(i.documentId)) ?? null;
}

export interface AdvanceResult {
  queue: ListeningQueue;
  /** The next item to play, or null when the queue is done. */
  next: QueueItem | null;
  /** Items passed over because their document is not on this device any more. The person is told about each. */
  unavailable: QueueItem[];
}

/**
 * The current item is over (`how`: it finished, or the person skipped it). Moves on to the next one in line that can be played.
 * An item whose document is gone is marked unavailable and passed over, never silently dropped.
 * Items before the current one are left alone: the queue only moves forward from where it is.
 */
export function advance(q: ListeningQueue, how: 'completed' | 'skipped', isAvailable: (documentId: string) => boolean, now: number): AdvanceResult {
  const at = indexOfId(q, q.currentId);
  const items = q.items.map((i, n) => (n === at ? { ...i, status: how } : i));
  const unavailable: QueueItem[] = [];
  let next: QueueItem | null = null;
  for (let n = at + 1; n < items.length; n++) {
    const it = items[n];
    if (it.status !== 'queued' && it.status !== 'unavailable') continue;
    if (isAvailable(it.documentId)) { items[n] = { ...it, status: 'playing' }; next = items[n]; break; }
    if (it.status !== 'unavailable') items[n] = { ...it, status: 'unavailable' };
    unavailable.push(items[n]);
  }
  return { queue: touch(q, now, { items, currentId: next ? next.id : q.currentId }), next, unavailable };
}

/** Brings the list in line with what is on this device: a missing document becomes unavailable, one that returns becomes waiting again. */
export function reconcileAvailability(q: ListeningQueue, isAvailable: (documentId: string) => boolean, now: number): ListeningQueue {
  let changed = false;
  const items = q.items.map((i) => {
    if ((i.status === 'queued' || i.status === 'playing') && !isAvailable(i.documentId)) { changed = true; return { ...i, status: 'unavailable' as const }; }
    if (i.status === 'unavailable' && isAvailable(i.documentId)) { changed = true; return { ...i, status: 'queued' as const }; }
    return i;
  });
  return changed ? touch(q, now, { items }) : q;
}

export interface QueueSummary { waiting: number; total: number; remainingSec: number; allDone: boolean }
/** How many are still to come, how long they will take, and whether everything has been played. `secondsOf` gives the time left for a document. */
export function summarize(q: ListeningQueue, secondsOf: (documentId: string) => number): QueueSummary {
  const live = q.items.filter((i) => i.status === 'queued' || i.status === 'playing');
  return { waiting: live.length, total: q.items.length, remainingSec: live.reduce((n, i) => n + Math.max(0, secondsOf(i.documentId)), 0), allDone: q.items.length > 0 && live.length === 0 && q.items.every((i) => i.status !== 'unavailable') };
}

/* ---------- smart queue ---------- */
export interface SmartCandidate {
  documentId: string;
  createdAt: number;
  lastPlayedAt?: number;
  /** Minutes of audio left (the whole document if it was never started). */
  remainingMin: number;
  started: boolean;
  completed: boolean;
  wordCount: number;
  /** The place in the chosen well, if one was chosen. */
  wellPosition?: number;
  inWell?: boolean;
}
export interface SmartOptions { durationTargetMin?: number; wellId?: string; excludeDocumentIds?: Set<string> }
export interface SmartResult { items: Array<{ documentId: string; source: QueueSource }>; totalMin: number; /** Nothing fit the time asked for, so the first item alone was used. */ overTarget: boolean }

/**
 * Picks what to listen to, in an order that can be explained: unfinished items first (most recently played first), then, when a well was
 * chosen, the rest of that well in its own order, otherwise the newest items not yet started. Finished items are not suggested.
 * With a time target, items that would not fit are passed over, so the total stays within it.
 */
export function buildSmartQueue(candidates: SmartCandidate[], opts: SmartOptions = {}): SmartResult {
  const skip = opts.excludeDocumentIds ?? new Set<string>();
  const pool = candidates.filter((c) => !c.completed && c.wordCount > 0 && c.remainingMin > 0 && !skip.has(c.documentId) && (!opts.wellId || c.inWell));
  const byId = (a: SmartCandidate, b: SmartCandidate) => (a.documentId < b.documentId ? -1 : a.documentId > b.documentId ? 1 : 0);
  const cont = pool.filter((c) => c.started).sort((a, b) => (b.lastPlayedAt ?? 0) - (a.lastPlayedAt ?? 0) || byId(a, b));
  const rest = pool.filter((c) => !c.started).sort(opts.wellId ? (a, b) => (a.wellPosition ?? 0) - (b.wellPosition ?? 0) || byId(a, b) : (a, b) => b.createdAt - a.createdAt || byId(a, b));
  const ordered: Array<{ c: SmartCandidate; source: QueueSource }> = [...cont.map((c) => ({ c, source: 'smart_continue' as const })), ...rest.map((c) => ({ c, source: (opts.wellId ? 'well' : 'smart_new') as QueueSource }))];

  const target = opts.durationTargetMin;
  if (!target) {
    const picked = ordered.slice(0, MAX_QUEUE);
    return { items: picked.map(({ c, source }) => ({ documentId: c.documentId, source })), totalMin: sum(picked.map((p) => p.c.remainingMin)), overTarget: false };
  }
  const picked: typeof ordered = [];
  let total = 0;
  for (const o of ordered) { if (total + o.c.remainingMin <= target) { picked.push(o); total += o.c.remainingMin; } }
  if (!picked.length && ordered.length) return { items: [{ documentId: ordered[0].c.documentId, source: ordered[0].source }], totalMin: ordered[0].c.remainingMin, overTarget: true };
  return { items: picked.map(({ c, source }) => ({ documentId: c.documentId, source })), totalMin: total, overTarget: false };
}
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

/** Replaces the waiting items with a smart pick, keeping anything finished for the summary. Only ever called because the person asked. */
export function applySmartQueue(q: ListeningQueue, pick: SmartResult, durationTargetMin: number | undefined, now: number, makeId: () => string): ListeningQueue {
  const kept = q.items.filter((i) => i.status === 'completed' || i.status === 'skipped');
  const items: QueueItem[] = [...kept, ...pick.items.map((p) => ({ id: makeId(), documentId: p.documentId, addedAt: now, source: p.source, status: 'queued' as const }))];
  return touch(q, now, { items, mode: 'smart', durationTargetMin, currentId: null });
}

/* ---------- two devices ---------- */
const sameOrder = (a: ListeningQueue, b: ListeningQueue) => a.items.length === b.items.length && a.items.every((x, n) => x.documentId === b.items[n].documentId && x.status === b.items[n].status);

/**
 * Two copies of the queue exist (this device and the cloud). The newer revision wins; if they are not the same list, the losing copy is
 * handed back as `backup` so the person can restore it. Two orderings are never merged blindly.
 */
export function resolveQueueConflict(local: ListeningQueue | null, remote: ListeningQueue | null): { keep: ListeningQueue | null; backup: ListeningQueue | null } {
  if (!local) return { keep: remote, backup: null };
  if (!remote) return { keep: local, backup: null };
  if (sameOrder(local, remote)) return { keep: local.revision >= remote.revision ? local : remote, backup: null };
  const remoteWins = remote.revision > local.revision || (remote.revision === local.revision && remote.updatedAt > local.updatedAt);
  const [keep, lost] = remoteWins ? [remote, local] : [local, remote];
  return { keep, backup: lost.items.length ? lost : null };
}

/** The queue arrives from the cloud as plain JSON: keep only what is well formed. */
export function sanitizeQueue(raw: unknown): ListeningQueue | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== 'string' || !Array.isArray(r.items)) return null;
  const statuses: QueueItemStatus[] = ['queued', 'playing', 'completed', 'skipped', 'unavailable'];
  const sources: QueueSource[] = ['manual', 'smart_continue', 'smart_new', 'well'];
  const seen = new Set<string>();
  const items: QueueItem[] = [];
  for (const v of r.items.slice(0, MAX_QUEUE * 2)) {
    if (!v || typeof v !== 'object') continue;
    const i = v as Record<string, unknown>;
    if (typeof i.id !== 'string' || typeof i.documentId !== 'string' || seen.has(i.id)) continue;
    seen.add(i.id);
    items.push({ id: i.id, documentId: i.documentId, addedAt: typeof i.addedAt === 'number' ? i.addedAt : 0, source: sources.includes(i.source as QueueSource) ? (i.source as QueueSource) : 'manual', status: statuses.includes(i.status as QueueItemStatus) ? (i.status as QueueItemStatus) : 'queued' });
  }
  const num = (x: unknown, d: number) => (typeof x === 'number' && Number.isFinite(x) ? x : d);
  return {
    id: r.id, revision: Math.max(0, Math.floor(num(r.revision, 0))), mode: r.mode === 'smart' ? 'smart' : 'manual',
    durationTargetMin: typeof r.durationTargetMin === 'number' ? r.durationTargetMin : undefined,
    createdAt: num(r.createdAt, 0), updatedAt: num(r.updatedAt, 0), currentId: typeof r.currentId === 'string' && seen.has(r.currentId) ? r.currentId : null, items,
  };
}
