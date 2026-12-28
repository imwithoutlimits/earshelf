import { currentSession } from './api';
import { dataApiGet, dataApiPut } from './dataApi';
import { db, getSetting, setSetting } from './db';
import { emptyLibrary, mergeLibrary, type LibraryBox } from './libraryMerge';

/**
 * Wells, their passages, bookmarks, highlights, memorisation and progress follow the person
 * between devices, the same way notes already do (see notesSync.ts): one encrypted box on the
 * server (`/v1/private-library`, stored in the person's preferences row so account deletion
 * covers it), merged newest-wins on every sync. A fresh install or a new device therefore
 * restores the library on first sign-in instead of starting empty.
 * Runs from syncPrefs (app start, back online, brought to front, every 30s), so a change is
 * sent within half a minute even though the screens write straight to Dexie.
 */

/** Remember bookmark/highlight deletions so other devices delete them too instead of sending them back. Call before deleting the rows. */
export async function forgetBookmarks(refs: string[]) {
  const gone = await getSetting<Record<string, number>>('deletedBookmarks', {});
  for (const ref of refs) gone[ref] = Date.now();
  await setSetting('deletedBookmarks', gone);
}
export async function forgetHighlights(refs: string[]) {
  const gone = await getSetting<Record<string, number>>('deletedHighlights', {});
  for (const ref of refs) gone[ref] = Date.now();
  await setSetting('deletedHighlights', gone);
}

async function localBox(): Promise<LibraryBox> {
  const [wells, items, bookmarks, highlights, memo, progress, deletedBookmarks, deletedHighlights] = await Promise.all([
    db.wells.toArray(), db.items.toArray(), db.bookmarks.toArray(), db.highlights.toArray(),
    db.memo.toArray(), db.progress.toArray(),
    getSetting<Record<string, number>>('deletedBookmarks', {}),
    getSetting<Record<string, number>>('deletedHighlights', {}),
  ]);
  return { wells, items, bookmarks, highlights, memo, progress, deletedBookmarks, deletedHighlights };
}

export async function syncLibrary(): Promise<void> {
  const { session } = await currentSession();
  const user = session?.user?.id;
  if (!user) return;
  // Never copy one person's library into another account that signs in on the same device.
  const owner = await getSetting<string>('libraryOwner', '');
  if (owner && owner !== user) return;
  const cloud = (await dataApiGet<{ box: LibraryBox | null }>('/v1/private-library')).box ?? emptyLibrary();
  const local = await localBox();
  const merged = mergeLibrary(cloud, local);

  // Apply the merged library here. Items are replaced per well, because the winning copy of a
  // well carries its own passages and the losing copy's must not linger.
  await db.transaction('rw', [db.wells, db.items, db.bookmarks, db.highlights, db.memo, db.progress], async () => {
    await db.wells.bulkPut(merged.wells);
    const keepItems = new Set(merged.items.map((i) => i.id));
    const staleItems = local.items.filter((i) => !keepItems.has(i.id)).map((i) => i.id);
    if (staleItems.length) await db.items.bulkDelete(staleItems);
    if (merged.items.length) await db.items.bulkPut(merged.items);
    const keepBookmarks = new Set(merged.bookmarks.map((b) => b.id));
    const staleBookmarks = local.bookmarks.filter((b) => !keepBookmarks.has(b.id)).map((b) => b.id);
    if (staleBookmarks.length) await db.bookmarks.bulkDelete(staleBookmarks);
    if (merged.bookmarks.length) await db.bookmarks.bulkPut(merged.bookmarks);
    const keepHighlights = new Set(merged.highlights.map((h) => h.id));
    const staleHighlights = local.highlights.filter((h) => !keepHighlights.has(h.id)).map((h) => h.id);
    if (staleHighlights.length) await db.highlights.bulkDelete(staleHighlights);
    if (merged.highlights.length) await db.highlights.bulkPut(merged.highlights);
    if (merged.memo.length) await db.memo.bulkPut(merged.memo);
    if (merged.progress.length) await db.progress.bulkPut(merged.progress);
  });
  await setSetting('deletedBookmarks', merged.deletedBookmarks);
  await setSetting('deletedHighlights', merged.deletedHighlights);
  await setSetting('libraryOwner', user);
  if (JSON.stringify(merged) !== JSON.stringify(cloud)) await dataApiPut('/v1/private-library', { box: merged });
}
