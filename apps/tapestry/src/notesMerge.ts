export type NoteLike = { id: string; updatedAt: number };
export type NotesBox<T extends NoteLike = NoteLike> = { items: T[]; deleted: Record<string, number> };

/**
 * Two-way merge, note by note: the newest edit wins.
 * A deletion only wins over edits made before it: a note edited after it was
 * deleted on another device (which had not seen that edit yet) survives,
 * instead of the tombstone silently destroying the newer writing.
 * An empty device merges to exactly the cloud box, so a fresh install
 * restores and never overwrites.
 */
export function mergeNotes<T extends NoteLike>(cloud: NotesBox<T>, local: T[], localDeleted: Record<string, number>): NotesBox<T> {
  const deleted: Record<string, number> = { ...cloud.deleted };
  for (const [id, at] of Object.entries(localDeleted)) deleted[id] = Math.max(deleted[id] ?? 0, at);
  const byId = new Map<string, T>();
  for (const n of [...cloud.items, ...local]) {
    if ((byId.get(n.id)?.updatedAt ?? -1) <= n.updatedAt) byId.set(n.id, n);
  }
  const items: T[] = [];
  for (const n of byId.values()) {
    const goneAt = deleted[n.id];
    if (goneAt !== undefined && goneAt >= n.updatedAt) continue;
    if (goneAt !== undefined) delete deleted[n.id]; // edited after the deletion: the note lives, tombstone is spent
    items.push(n);
  }
  items.sort((a, b) => a.id.localeCompare(b.id));
  return { items, deleted };
}
