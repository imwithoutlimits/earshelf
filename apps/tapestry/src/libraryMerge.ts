import type { BookmarkRow, HighlightRow, ItemRow, MemoRow, ProgressRow, WellRow } from './db';

/**
 * The person's own library — personal wells and the passages in them, bookmarks, highlights,
 * memorisation schedule and well progress — as one box that can travel between devices.
 * Pure merge rules, kept apart from storage so they can be tested on their own.
 *
 * A well and its passages move as one unit: every change to a well's passages already stamps
 * the well's `updatedAt` (see data.ts), so the newer copy of the well wins whole and a passage
 * removed on one device is not sent back by another. Deleted wells travel as tombstones
 * (`deleted: true`) for the same reason. Bookmarks and highlights have no tombstone row, so
 * their deletions travel as ref -> time maps; re-adding one after deleting it wins because
 * the new row is newer than the deletion.
 */
export interface LibraryBox {
  wells: WellRow[];
  items: ItemRow[];
  bookmarks: BookmarkRow[];
  highlights: HighlightRow[];
  memo: MemoRow[];
  progress: ProgressRow[];
  deletedBookmarks: Record<string, number>;
  deletedHighlights: Record<string, number>;
}

export const emptyLibrary = (): LibraryBox => ({
  wells: [], items: [], bookmarks: [], highlights: [], memo: [], progress: [],
  deletedBookmarks: {}, deletedHighlights: {},
});

const byKey = <T,>(rows: T[], key: (r: T) => string) => new Map(rows.map((r) => [key(r), r]));
const sorted = <T,>(rows: T[], key: (r: T) => string) => [...rows].sort((a, b) => key(a).localeCompare(key(b)));
const mergeTombstones = (a: Record<string, number>, b: Record<string, number>) => {
  const out = { ...a };
  for (const [k, t] of Object.entries(b)) out[k] = Math.max(out[k] ?? 0, t);
  return out;
};
/** Newest row per key wins. */
function newest<T>(cloud: T[], local: T[], key: (r: T) => string, at: (r: T) => number): T[] {
  const m = byKey(cloud, key);
  for (const r of local) if ((m.get(key(r)) ? at(m.get(key(r))!) : -1) < at(r)) m.set(key(r), r);
  return sorted([...m.values()], key);
}

export function mergeLibrary(cloud: LibraryBox, local: LibraryBox): LibraryBox {
  const deletedBookmarks = mergeTombstones(cloud.deletedBookmarks ?? {}, local.deletedBookmarks ?? {});
  const deletedHighlights = mergeTombstones(cloud.deletedHighlights ?? {}, local.deletedHighlights ?? {});

  // Wells: newer copy wins whole, with its own passages.
  const cloudWells = byKey(cloud.wells, (w) => w.id), localWells = byKey(local.wells, (w) => w.id);
  const wells: WellRow[] = [], items: ItemRow[] = [];
  for (const id of new Set([...cloudWells.keys(), ...localWells.keys()])) {
    const c = cloudWells.get(id), l = localWells.get(id);
    const winner = !c ? l! : !l ? c : l.updatedAt > c.updatedAt ? l : c;
    wells.push(winner);
    if (!winner.deleted) items.push(...(winner === l ? local.items : cloud.items).filter((i) => i.wellId === id));
  }
  const liveWellIds = new Set(wells.filter((w) => !w.deleted).map((w) => w.id));

  return {
    wells: sorted(wells, (w) => w.id),
    items: sorted(items, (i) => `${i.wellId}:${String(i.position).padStart(6, '0')}:${i.id}`),
    bookmarks: newest(cloud.bookmarks, local.bookmarks, (b) => b.ref, (b) => b.createdAt)
      .filter((b) => (deletedBookmarks[b.ref] ?? 0) < b.createdAt),
    highlights: newest(cloud.highlights, local.highlights, (h) => h.ref, (h) => h.updatedAt)
      .filter((h) => (deletedHighlights[h.ref] ?? 0) < h.updatedAt),
    memo: newest(cloud.memo, local.memo, (m) => m.ref, (m) => m.updatedAt),
    progress: newest(cloud.progress, local.progress, (p) => p.wellId, (p) => p.updatedAt)
      .filter((p) => liveWellIds.has(p.wellId)),
    deletedBookmarks,
    deletedHighlights,
  };
}
