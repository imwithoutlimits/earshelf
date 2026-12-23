import { currentSession } from './api';
import { dataApiGet, dataApiPut } from './dataApi';
import { db, getSetting, setSetting } from './db';

type Note = { id: string; updatedAt: number };
type Box = { items: Note[]; deleted: Record<string, number> };

/** Delete notes here and remember it, so other devices delete them too instead of sending them back. */
export async function removeNotes(ids: string[]) {
  const gone = await getSetting<Record<string, number>>('deletedNotes', {});
  for (const id of ids) gone[id] = Date.now();
  await setSetting('deletedNotes', gone);
  await db.notes.bulkDelete(ids);
}

/** Two-way merge, note by note: the newest edit wins and deletions stick. The server encrypts what it stores. */
export async function syncNotes(): Promise<void> {
  const { session } = await currentSession();
  const user = session?.user?.id;
  if (!user) return;
  // Never copy one person's notes into another account that signs in on the same device.
  const owner = await getSetting<string>('notesOwner', '');
  if (owner && owner !== user) return;
  const cloud = (await dataApiGet<{ box: Box | null }>('/v1/private-notes')).box ?? { items: [], deleted: {} };
  const deleted = { ...cloud.deleted, ...(await getSetting<Record<string, number>>('deletedNotes', {})) };
  const local = (await db.notes.toArray()) as unknown as Note[];
  const byId = new Map<string, Note>();
  for (const n of [...cloud.items, ...local]) if (!deleted[n.id] && (byId.get(n.id)?.updatedAt ?? -1) < n.updatedAt) byId.set(n.id, n);
  const items = [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
  const mine = new Map(local.map((n) => [n.id, n.updatedAt]));
  const incoming = items.filter((n) => (mine.get(n.id) ?? -1) < n.updatedAt);
  if (incoming.length) await db.notes.bulkPut(incoming as never);
  await db.notes.bulkDelete(local.filter((n) => deleted[n.id]).map((n) => n.id));
  await setSetting('deletedNotes', deleted);
  await setSetting('notesOwner', user);
  const next: Box = { items, deleted };
  if (JSON.stringify(next) !== JSON.stringify(cloud)) await dataApiPut('/v1/private-notes', { box: next });
}
