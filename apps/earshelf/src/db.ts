import Dexie, { type Table } from 'dexie';
import type { CleanupOptions, CleanupReport, ParsedDocument, ReadingMode, SourceType } from '@wells/core';
import type { AiResourceRecord } from './aiResources';
import { canonicalSyncTable } from '@wells/offline';
export { canonicalSyncTable } from '@wells/offline';

export interface DocRecord {
  id: string;
  title: string;
  author?: string;
  sourceType: SourceType;
  language?: string;
  wordCount: number;
  pageCount?: number;
  durationMin: number;
  readingMode: ReadingMode;
  cleanup: CleanupOptions;
  report: CleanupReport;
  tags: string[];
  /** The web address an article was added from, kept on this device so it can be shared as a link. */
  sourceUrl?: string;
  /** Local-only demonstration document; never synced or counted against library limits. */
  ephemeral?: boolean;
  /** Links a generated library document to its durable Wells research project. */
  researchProjectId?: string;
  /** Immutable research revision represented by this document. */
  researchRevision?: number;
  parsed: ParsedDocument;
  createdAt: number;
  updatedAt: number;
  lastPlayedAt?: number;
  /** lastPlayedAt ?? createdAt, kept in its own index so the library list can be read in order straight from the index instead of loading and sorting every record. */
  sortAt?: number;
}
export interface SourceRecord { docId: string; pages: string[]; fileName: string; mime: string; blob?: Blob }
export interface ProgressRecord { docId: string; index: number; total: number; completed: boolean; updatedAt: number }
export type SmartRule = 'in-progress' | 'finished' | 'unfinished-under-30' | 'added-this-month' | 'has-highlights' | 'not-opened-14d';
export interface WellRecord { id: string; name: string; kind: 'default' | 'custom' | 'smart'; rule?: SmartRule; voiceProfile?: string; createdAt: number }
export interface WellItemRecord { id: string; wellId: string; docId: string; position: number }
export interface AnnotationRecord {
  id: string; docId: string; kind: 'bookmark' | 'note' | 'highlight';
  blockId: string; utteranceIndex: number; text: string; body?: string;
  createdAt: number; updatedAt: number; deletedAt?: number;
}
/** Time spent listening on one local day. Kept on this device only; it feeds the Activity streak. */
export interface ListeningRecord { day: string; seconds: number; updatedAt: number; /** the part of `seconds` the server already has */ pushed?: number }
/** What the server holds for each day, across all of the person's devices. A cache for the Activity screen. */
export interface RemoteDayRecord { day: string; seconds: number; learningActive?: boolean }
export interface PronRecord { id: string; term: string; say: string; docId?: string }
/** Pending changes to push to the authenticated Cloudflare D1 sync Worker. Local writes never wait on the network. */
export interface OutboxRecord { id?: number; table: string; recordId: string; op: 'put' | 'delete'; createdAt: number }
export interface SettingRecord { key: string; value: unknown; /** When it was last changed, so synced settings can be merged by time. */ updatedAt?: number }
/** A flashcard scheduled for spaced review. */
export interface CardRecord { id: string; docId?: string; front: string; back: string; blockId?: string; ease: number; intervalDays: number; reps: number; lapses: number; dueAt: number; createdAt: number; updatedAt: number; deletedAt?: number }
/** A generated audio chunk kept on the device for offline listening. */
export interface AudioRecord { key: string; docId: string; chunkIndex: number; cacheKey: string; blob: Blob; items: Array<{ index: number; startMs: number }>; durationMs: number; bytes: number; /** Saved automatically while listening, so the next parts play without waiting. These are cleared as the book moves on; a part the person chose to download is never auto. */ auto?: boolean; savedAt?: number }

class EarshelfDb extends Dexie {
  docs!: Table<DocRecord, string>;
  sources!: Table<SourceRecord, string>;
  progress!: Table<ProgressRecord, string>;
  wells!: Table<WellRecord, string>;
  wellItems!: Table<WellItemRecord, string>;
  annotations!: Table<AnnotationRecord, string>;
  pron!: Table<PronRecord, string>;
  outbox!: Table<OutboxRecord, number>;
  settings!: Table<SettingRecord, string>;
  audio!: Table<AudioRecord, string>;
  cards!: Table<CardRecord, string>;
  listening!: Table<ListeningRecord, string>;
  remoteDays!: Table<RemoteDayRecord, string>;
  aiResources!: Table<AiResourceRecord, string>;
  constructor() {
    super('earshelf');
    this.version(1).stores({
      docs: 'id, updatedAt, lastPlayedAt, createdAt',
      sources: 'docId',
      progress: 'docId, updatedAt',
      wells: 'id, kind',
      wellItems: 'id, wellId, docId',
      annotations: 'id, docId, kind, deletedAt',
      pron: 'id, docId',
      outbox: '++id, table',
      settings: 'key',
    });
    this.version(2).stores({ audio: 'key, docId' });
    this.version(3).stores({ cards: 'id, docId, dueAt' });
    this.version(4).stores({ listening: 'day', remoteDays: 'day' });
    this.version(5).stores({ aiResources: 'id, docId, kind, status, createdAt, expiresAt' });
    // v6: the library list order (lastPlayedAt ?? createdAt) gets its own index, so list screens read a page
    // straight from the index instead of scanning the whole table and sorting it in memory.
    this.version(6).stores({ docs: 'id, updatedAt, lastPlayedAt, createdAt, sortAt' }).upgrade((tx) =>
      tx.table('docs').toCollection().modify((doc: DocRecord) => { doc.sortAt = doc.lastPlayedAt ?? doc.createdAt; })
    );
  }
}
export const db = new EarshelfDb();

export const uid = (): string => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);

export async function queueSync(table: string, recordId: string, op: 'put' | 'delete' = 'put') {
  const canonical = canonicalSyncTable(table);
  if (canonical === 'documents' && (recordId.startsWith('sample-') || (await db.docs.get(recordId))?.ephemeral)) return;
  if (canonical === 'playback_progress' && recordId.startsWith('sample-')) return;
  if (canonical === 'annotations') {
    const annotation = await db.annotations.get(recordId);
    if (annotation?.docId.startsWith('sample-')) return;
  }
  if (canonical === 'review_cards') {
    const card = await db.cards.get(recordId);
    if (card?.docId?.startsWith('sample-')) return;
  }
  await db.outbox.add({ table: canonical, recordId, op, createdAt: Date.now() });
}

export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const r = await db.settings.get(key);
  return (r ? (r.value as T) : fallback);
}
export async function setSetting(key: string, value: unknown) { await db.settings.put({ key, value, updatedAt: Date.now() }); }

export const DEFAULT_WELLS: Array<{ name: string; rule?: SmartRule }> = [
  { name: 'To listen' },
  { name: 'In progress', rule: 'in-progress' },
  { name: 'Finished', rule: 'finished' },
  { name: 'Research' }, { name: 'Work' }, { name: 'School' }, { name: 'Fiction' }, { name: 'Articles' },
  { name: 'Reference' }, { name: 'Language learning' }, { name: 'Personal development' }, { name: 'Saved for later' },
];

export async function ensureDefaultWells() {
  if (await db.wells.count()) return;
  const made = DEFAULT_WELLS.map((w) => ({
    id: uid(), name: w.name, kind: w.rule ? ('smart' as const) : ('default' as const), rule: w.rule, createdAt: Date.now(),
  }));
  await db.wells.bulkAdd(made);
  // Queued here as well as by the automatic watcher: that watcher is switched off while data from the server is being applied, and
  // these wells are often made at exactly that moment on a new phone. Without this they were never sent, and books put in them failed to sync.
  await db.outbox.bulkAdd(made.map((w) => ({ table: 'wells', recordId: w.id, op: 'put' as const, createdAt: Date.now() })));
}

export const SMART_WELL_TEMPLATES: Array<{ name: string; rule: SmartRule }> = [
  { name: 'Unfinished, under 30 minutes', rule: 'unfinished-under-30' },
  { name: 'Added this month', rule: 'added-this-month' },
  { name: 'With saved highlights', rule: 'has-highlights' },
  { name: 'Not opened in 14 days', rule: 'not-opened-14d' },
];

export function matchesRule(rule: SmartRule, d: DocRecord, p: ProgressRecord | undefined, highlightedDocIds: Set<string>, now = Date.now()): boolean {
  const started = !!p && p.index > 0;
  const done = !!p?.completed;
  const DAY = 86_400_000;
  switch (rule) {
    case 'in-progress': return started && !done;
    case 'finished': return done;
    case 'unfinished-under-30': return !done && d.durationMin < 30;
    case 'added-this-month': return new Date(d.createdAt).getUTCFullYear() === new Date(now).getUTCFullYear() && new Date(d.createdAt).getUTCMonth() === new Date(now).getUTCMonth();
    case 'has-highlights': return highlightedDocIds.has(d.id);
    case 'not-opened-14d': return (d.lastPlayedAt ?? d.createdAt) < now - 14 * DAY;
  }
}

export async function deleteDocument(id: string) {
  await db.transaction('rw', [db.docs, db.sources, db.progress, db.wellItems, db.annotations, db.pron, db.outbox], async () => {
    const wasEphemeral = (await db.docs.get(id))?.ephemeral === true;
    await db.docs.delete(id);
    await db.sources.delete(id);
    await db.progress.delete(id);
    await db.wellItems.where('docId').equals(id).delete();
    await db.annotations.where('docId').equals(id).delete();
    await db.pron.where('docId').equals(id).delete();
    if (!wasEphemeral) await queueSync('documents', id, 'delete');
  });
}

export async function deleteAllUserContent() {
  await Promise.all(db.tables.map((t) => t.clear()));
}
