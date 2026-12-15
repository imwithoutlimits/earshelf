import { analyze, cleanPages, DEFAULT_CLEANUP, estimateMinutes, parseStructure } from '@wells/core';
import type { CleanupOptions, ParseMeta, ReadingMode } from '@wells/core';
import { db, queueSync, uid, type DocRecord } from './db';

export interface Imported {
  pages: string[];
  meta: ParseMeta;
  fileName: string;
  mime: string;
  blob?: Blob;
  /** Where an article came from (web links only). */
  sourceUrl?: string;
}

/** The list-order stamp: the moment it was last played, or the moment it was added. Kept on its own index (see db.ts v6). */
function docSortAt(rec: { lastPlayedAt?: number }, now: number): number { return rec.lastPlayedAt ?? now; }

export function defaultCleanup(): CleanupOptions {
  return { ...DEFAULT_CLEANUP };
}

export function buildRecord(imp: Imported, cleanup: CleanupOptions, readingMode: ReadingMode, existingId?: string): Omit<DocRecord, 'createdAt' | 'updatedAt'> & { id: string } {
  const text = cleanPages(imp.pages, cleanup);
  const parsed = parseStructure(text, imp.meta);
  return {
    id: existingId ?? uid(),
    title: parsed.title,
    author: imp.meta.author,
    sourceType: imp.meta.sourceType,
    language: imp.meta.language,
    wordCount: parsed.wordCount,
    pageCount: imp.meta.pageCount ?? (imp.pages.length > 1 ? imp.pages.length : undefined),
    durationMin: estimateMinutes(parsed.wordCount),
    readingMode,
    cleanup,
    report: analyze(imp.pages),
    tags: [],
    sourceUrl: imp.sourceUrl,
    parsed,
  };
}

export async function saveImport(
  imp: Imported,
  cleanup: CleanupOptions,
  readingMode: ReadingMode,
  wellId?: string,
  options: { ephemeral?: boolean } = {},
): Promise<string> {
  const ephemeral = options.ephemeral === true;
  const rec = buildRecord(imp, cleanup, readingMode, ephemeral ? `sample-${uid()}` : undefined);
  const now = Date.now();
  await db.transaction('rw', [db.docs, db.sources, db.wellItems, db.outbox, db.progress, db.annotations, db.audio, db.cards], async () => {
    await db.docs.add({ ...rec, ...(ephemeral ? { ephemeral: true } : {}), createdAt: now, updatedAt: now, sortAt: docSortAt(rec, now) });
    await db.sources.put({ docId: rec.id, pages: imp.pages, fileName: imp.fileName, mime: imp.mime, blob: imp.blob });
    if (wellId && !ephemeral) await db.wellItems.add({ id: uid(), wellId, docId: rec.id, position: now });
    if (!ephemeral) {
      await queueSync('documents', rec.id);
      // A real import ends the sample's lifecycle. Remove its local reading state and cached audio as well.
      const samples = await db.docs.where('id').startsWith('sample-').toArray(); // index lookup: no scan of every record
      for (const sample of samples) {
        await Promise.all([
          db.progress.delete(sample.id),
          db.annotations.where('docId').equals(sample.id).delete(),
          db.audio.where('docId').equals(sample.id).delete(),
          db.cards.where('docId').equals(sample.id).delete(),
          db.sources.delete(sample.id),
          db.docs.delete(sample.id),
        ]);
      }
    }
  });
  return rec.id;
}

/** Re-run cleanup with new options from the stored raw pages. */
export async function reprocess(docId: string, cleanup: CleanupOptions, readingMode: ReadingMode) {
  const [doc, src] = await Promise.all([db.docs.get(docId), db.sources.get(docId)]);
  if (!doc || !src) throw new Error('The original text for this document is missing, so it cannot be re-cleaned. Import it again.');
  const rec = buildRecord({ pages: src.pages, meta: { title: doc.title, author: doc.author, sourceType: doc.sourceType, language: doc.language, pageCount: doc.pageCount }, fileName: src.fileName, mime: src.mime }, cleanup, readingMode, docId);
  // Cleaning again must never wipe what the person added on top: their tags, and where the article came from.
  const { tags: _tags, sourceUrl: _src, ...fresh } = rec;
  await db.docs.update(docId, { ...fresh, createdAt: doc.createdAt, updatedAt: Date.now() });
  await queueSync('documents', docId);
}
