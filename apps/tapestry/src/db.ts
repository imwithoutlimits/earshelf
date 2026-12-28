import Dexie, { type Table } from 'dexie';
import { queueOf, settingsOf } from '@wells/offline';
import type { SavedPart } from './narrationCache';

export interface WellRow { id: string; name: string; description: string; kind: 'mine' | 'ai' | 'copy'; sourceId?: string; createdAt: number; updatedAt: number; deleted?: boolean }
export interface ItemRow { id: string; wellId: string; ref: string; position: number; link?: string; note?: string; updatedAt: number }
export interface VerseRow { key: string; tr: string; book: number; chapter: number; verse: number; text: string }
export interface NoteRow { id: string; ref: string; body: string; createdAt: number; updatedAt: number }
export interface BookmarkRow { id: string; ref: string; createdAt: number }
export interface HighlightRow { id: string; ref: string; color: string; createdAt: number; updatedAt: number }
export interface ProgressRow { wellId: string; index: number; updatedAt: number }
export interface MemoRow { ref: string; level: number; confidence: number; reviewAt: number; updatedAt: number; /** Pro spaced recall (see @wells/scripture recall.ts). Absent on passages scheduled the basic way. */ ease?: number; intervalDays?: number; reps?: number; lapses?: number }
export interface EventRow { id: string; kind: string; ref: string; day: string; amount: number; at: number; synced: 0 | 1 }
export interface ListenRow { id: string; day: string; at: number; seconds: number; wellName?: string; synced: 0 | 1 }
/** Listening total the server holds for one day, across all of the person's devices. A cache so the thread survives a fresh install. */
export interface RemoteDayRow { day: string; seconds: number }

class WellGemsDb extends Dexie {
  /** Narration audio kept on this device (see narrationCache.ts). */
  audio!: Table<SavedPart, string>;
  wells!: Table<WellRow, string>; items!: Table<ItemRow, string>; verses!: Table<VerseRow, string>; notes!: Table<NoteRow, string>;
  bookmarks!: Table<BookmarkRow, string>; highlights!: Table<HighlightRow, string>; progress!: Table<ProgressRow, string>; memo!: Table<MemoRow, string>;
  events!: Table<EventRow, string>; listens!: Table<ListenRow, string>; remoteDays!: Table<RemoteDayRow, string>; settings!: Table<{ key: string; value: unknown; updatedAt?: number }, string>;
  outbox!: Table<{ id?: number; table: string; recordId: string; op: 'put' | 'delete'; createdAt: number }, number>;
  constructor() {
    super('tapestry');
    this.version(1).stores({ wells: 'id,updatedAt', items: 'id,wellId', verses: 'key,[tr+book+chapter]', notes: 'id,ref', bookmarks: 'id,ref', progress: 'wellId', memo: 'ref,reviewAt', events: 'id,day,synced', listens: 'id,day,synced', settings: 'key', outbox: '++id' });
    this.version(2).stores({ wells: 'id,updatedAt', items: 'id,wellId', verses: 'key,[tr+book+chapter]', notes: 'id,ref', bookmarks: 'id,ref', highlights: 'id,ref,color', progress: 'wellId', memo: 'ref,reviewAt', events: 'id,day,synced', listens: 'id,day,synced', settings: 'key', outbox: '++id' });
    this.version(3).stores({ audio: 'key,savedAt' });
    this.version(4).stores({ remoteDays: 'day' });
  }
}
export const db = new WellGemsDb();
export const { getSetting } = settingsOf(db.settings);
/** Called after a setting changes, so settings that follow the person between devices can be sent (set by sync.ts). */
export const settingsChanged: { run: (key: string) => void } = { run: () => {} };
/** Saves a setting with the time it changed. That time is what lets the newest change win when two devices disagree. */
export async function setSetting(key: string, value: unknown) { await db.settings.put({ key, value, updatedAt: Date.now() }); settingsChanged.run(key); }
export const queue = queueOf(db.outbox);
