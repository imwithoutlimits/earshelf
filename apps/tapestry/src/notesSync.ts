import { sessionUserId } from './api';
import { dataApiGet, dataApiPut } from './dataApi';
import { db, getSetting, setSetting } from './db';
import { mergeNotes, type NotesBox } from './notesMerge';

type Note = { id: string; updatedAt: number };
type Box = NotesBox<Note>;

/** Delete notes here and remember it, so other devices delete them too instead of sending them back. */
export async function removeNotes(ids: string[]) {
  const gone = await getSetting<Record<string, number>>('deletedNotes', {});
  for (const id of ids) gone[id] = Date.now();
  await setSetting('deletedNotes', gone);
  await db.notes.bulkDelete(ids);
  notesChanged();
}

let running: Promise<void> | null = null;
let rerun = false;
let timer: ReturnType<typeof setTimeout> | null = null;

/** A note was just written or deleted: send it now, not at the next 30s poll, so closing or
 *  uninstalling the app right after writing cannot strand the only copy on this device. */
export function notesChanged() {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void syncNotes().catch(() => {}), 800);
}

/** Two-way merge, note by note: the newest edit wins and deletions stick. The server encrypts what it stores. */
export function syncNotes(): Promise<void> {
  if (running) { rerun = true; return running; }
  running = (async () => {
    try {
      do { rerun = false; await syncNotesOnce(); } while (rerun);
    } catch (error) {
      // Never fail silently: the last failure stays on the device where support can see it,
      // and the 30s poll keeps retrying. Local notes are untouched either way.
      await setSetting('notesSyncStatus', { ok: false, at: Date.now(), error: error instanceof Error ? error.message : 'Notes could not sync.' }).catch(() => {});
      throw error;
    } finally { running = null; }
  })();
  return running;
}

async function syncNotesOnce(): Promise<void> {
  const user = await sessionUserId();
  if (!user) return;
  // Never copy one person's notes into another account that signs in on the same device.
  const owner = await getSetting<string>('notesOwner', '');
  if (owner && owner !== user) {
    await setSetting('notesSyncStatus', { ok: false, at: Date.now(), error: 'These notes belong to a different account signed in on this device, so they are not syncing.' });
    return;
  }
  const cloud = (await dataApiGet<{ box: Box | null }>('/v1/private-notes')).box ?? { items: [], deleted: {} };
  const local = (await db.notes.toArray()) as unknown as Note[];
  const next = mergeNotes(cloud, local, await getSetting<Record<string, number>>('deletedNotes', {}));
  const mine = new Map(local.map((n) => [n.id, n.updatedAt]));
  const incoming = next.items.filter((n) => (mine.get(n.id) ?? -1) < n.updatedAt);
  if (incoming.length) await db.notes.bulkPut(incoming as never);
  const keep = new Set(next.items.map((n) => n.id));
  await db.notes.bulkDelete(local.filter((n) => !keep.has(n.id)).map((n) => n.id));
  await setSetting('deletedNotes', next.deleted);
  await setSetting('notesOwner', user);
  if (JSON.stringify(next) !== JSON.stringify(cloud)) await dataApiPut('/v1/private-notes', { box: next });
  const status = await getSetting<{ ok?: boolean } | null>('notesSyncStatus', null);
  if (status && !status.ok) await setSetting('notesSyncStatus', { ok: true, at: Date.now() });
}
