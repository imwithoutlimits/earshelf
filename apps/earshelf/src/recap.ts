import { useSyncExternalStore } from 'react';
import { activeItems } from '@wells/core';
import { db, getSetting, setSetting } from './db';
import { player } from './hooks';
import { readQueue } from '@wells/core';
import { say } from './queue';

/**
 * The offer that appears when you finish a book. Once per finish: a reopened book, a replay of the last minute or a sync does not offer it again;
 * only finishing it afresh (after starting over) does. If a listening queue is moving on to the next book, nothing interrupts: the offer
 * stays one tap away in the book's menu. Nothing is generated until you choose something.
 */
const KEY = 'recapOffered';
let offer: string | null = null;
const listeners = new Set<() => void>();
const set = (v: string | null) => { offer = v; listeners.forEach((f) => f()); };
export const useRecapOffer = (): string | null => useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; }, () => offer);
export const closeRecap = () => set(null);

async function offered(): Promise<Record<string, number>> { const v = await getSetting<unknown>(KEY, {}); return v && typeof v === 'object' ? (v as Record<string, number>) : {}; }

export async function onBookProgress(docId: string, index: number, total: number, completed: boolean): Promise<void> {
  if (docId.startsWith('sample-') || (await db.docs.get(docId))?.ephemeral) return;
  const seen = await offered();
  if (!completed) {
    // Started again from near the beginning: the next finish is a new one.
    if (seen[docId] && index < Math.max(0, total - 3)) { const { [docId]: _gone, ...rest } = seen; await setSetting(KEY, rest); }
    return;
  }
  if (seen[docId]) return;
  const entries = Object.entries({ ...seen, [docId]: Date.now() }).sort((a, b) => b[1] - a[1]).slice(0, 200);
  await setSetting(KEY, Object.fromEntries(entries));
  const q = readQueue(await getSetting<unknown>('listeningQueue', null));
  if (activeItems(q).some((i) => i.status === 'queued')) { const d = await db.docs.get(docId); say(`Finished ${d?.title ?? 'your book'}. “Help me understand” is waiting in your Library.`); return; }
  set(docId);
}

let installed = false;
export function installRecap() {
  if (installed) return; installed = true;
  const prev = player.onProgress;
  player.onProgress = (docId, index, completed) => { prev(docId, index, completed); void onBookProgress(docId, index, player.getSnapshot().length, completed); };
}
