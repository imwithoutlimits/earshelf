import { useSyncExternalStore } from 'react';
import { db, deleteAllUserContent, getSetting, setSetting, type AnnotationRecord, type DocRecord } from './db';
import { syncListening } from './activitySync';
import { reportError } from './monitor';
import { dataApiGet as apiGet, dataApiPost as apiPost, dataApiPut as apiPut, dataApiUpload as apiUpload, dataApiDownload as apiDownload } from './dataApi';
import type { AppSession } from '@wells/auth';
import type { Plan } from '@wells/billing/src/plans.ts';
import { canonicalSyncTable as canon, coalesceOutbox, makeStatusStore, mergePrefsForPush, prefsToApply, type LocalPref } from '@wells/offline';
import { normalizeDocumentFileKey } from './documentSyncPath';

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const PRODUCT = 'earshelf';
export const SYNCED_SETTINGS = ['theme', 'homeLayout', 'weeklyTarget', 'notifyPrefs', 'voiceProfile', 'rate', 'pauseScale', 'defaultMode', 'voiceURI', 'useServerVoice', 'ttsProvider', 'ttsVoice', 'narrCitations', 'narrEquations', 'narrTables', 'dialogueVoice', 'pinnedWells', 'readingInterests', 'dailyMinutes', 'prepareAhead', 'ambient', 'ambientVol', 'listeningQueue', 'recoveryState', 'readerSize', 'readerWeight'];
const iso = (value: number | undefined) => value ? new Date(value).toISOString() : null;
const ms = (value: string | null | undefined) => value ? Date.parse(value) : undefined;
const json = <T,>(value: unknown): T => value as T;

export type { SyncStatus } from '@wells/offline';
const statusStore = makeStatusStore();
const setStatus = statusStore.set;
export const useSyncStatus = () => useSyncExternalStore(statusStore.subscribe, statusStore.get);

let suppress = false;
const annotationKinds = new Map<string, AnnotationRecord['kind']>();
function enqueue(table: string, recordId: string, op: 'put' | 'delete' = 'put') {
  if (suppress || !recordId) return;
  void db.outbox.add({ table: canon(table), recordId, op, createdAt: Date.now() });
}
function watch<T>(table: import('dexie').Table<T, string>, remote: string, key: (o: T) => string, only?: (o: T) => boolean) {
  /* eslint-disable @typescript-eslint/no-explicit-any */
  table.hook('creating', function (this: any, _pk: any, obj: T) { if (suppress || (only && !only(obj))) return; this.onsuccess = () => enqueue(remote, key(obj)); });
  table.hook('updating', function (this: any, _mods: any, _pk: any, obj: T) { if (suppress || (only && !only(obj))) return; this.onsuccess = () => enqueue(remote, key(obj)); });
  table.hook('deleting', function (this: any, _pk: any, obj: T) { if (suppress || (only && !only(obj))) return; if (remote === 'annotations') annotationKinds.set(key(obj), (obj as AnnotationRecord).kind); this.onsuccess = () => enqueue(remote, key(obj), 'delete'); });
  /* eslint-enable @typescript-eslint/no-explicit-any */
}
watch(db.docs, 'documents', o => o.id, o => o.ephemeral !== true);
watch(db.progress, 'playback_progress', o => o.docId, o => !o.docId.startsWith('sample-'));
watch(db.wells, 'wells', o => o.id);
watch(db.wellItems, 'well_items', o => o.id);
watch(db.annotations, 'annotations', o => o.id, o => !o.docId.startsWith('sample-'));
watch(db.pron, 'document_pronunciations', o => o.id);
watch(db.cards, 'review_cards', o => o.id, o => !o.docId?.startsWith('sample-'));
watch(db.settings, 'user_preferences', () => 'prefs', o => SYNCED_SETTINGS.includes(o.key));

let uid: string | null = null;
const pushedContent = new Map<string, number>();
const deviceKey = 'earshelf-device';
function deviceId() {
  let id = localStorage.getItem(deviceKey);
  if (!id) { id = crypto.randomUUID(); localStorage.setItem(deviceKey, id); }
  return id;
}

async function pushDocument(id: string, deleted: boolean) {
  if (!uid) return;
  const doc = deleted ? undefined : await db.docs.get(id);
  if (doc?.ephemeral) return;
  if (!doc) {
    await apiPost('/v1/sync/documents', { records: [{ id, deleted: true, data: {} }] });
    return;
  }
  const source = await db.sources.get(id);
  const contentPath = `originals/${uid}/${id}/content.json`;
  const safeOriginalName = source?.fileName.replace(/[^\w.\- ]+/g, '_');
  const originalPath = source?.blob && source.blob.size <= 50 * 1024 * 1024
    ? `originals/${uid}/${id}/original/${safeOriginalName}` : null;
  if (pushedContent.get(id) !== doc.updatedAt) {
    const rawContent = new Blob([JSON.stringify({
      parsed: doc.parsed, pages: source?.pages ?? [], cleanup: doc.cleanup, report: doc.report,
      researchProjectId: doc.researchProjectId, researchRevision: doc.researchRevision,
    })], { type: 'application/json' });
    // Large imported documents can exceed browser/edge request limits as plain JSON.
    // Compress the private R2 payload in transit; R2 stores the encoding metadata so
    // the normal download response is transparently decompressed by fetch().
    let content = rawContent;
    let contentEncoding: 'gzip' | undefined;
    if (typeof CompressionStream !== 'undefined') {
      try {
        content = await new Response(rawContent.stream().pipeThrough(new CompressionStream('gzip'))).blob();
        content = new Blob([content], { type: 'application/json' });
        contentEncoding = 'gzip';
      } catch {
        content = rawContent; // Older/incomplete browser implementations use plain JSON.
      }
    }
    try {
      await apiUpload(`/v1/files/upload?key=${encodeURIComponent(`${id}/content.json`)}`, content, contentEncoding);
    } catch (error) {
      throw new Error(`content payload upload: ${error instanceof Error ? error.message : 'network request failed'}`);
    }
    if (source?.blob && originalPath && !(await getSetting(`sync:orig:${id}`, false))) {
      try {
        await apiUpload(`/v1/files/upload?key=${encodeURIComponent(`${id}/original/${safeOriginalName}`)}`, source.blob);
        await setSetting(`sync:orig:${id}`, true);
      } catch (error) {
        throw new Error(`original file upload: ${error instanceof Error ? error.message : 'network request failed'}`);
      }
    }
    pushedContent.set(id, doc.updatedAt);
  }
  try {
    await apiPost('/v1/sync/documents', { records: [{ id, deleted: false, data: {
    title: doc.title, author: doc.author ?? null, source_type: doc.sourceType, language: doc.language ?? null,
    word_count: doc.wordCount, page_count: doc.pageCount ?? null, duration_min: doc.durationMin,
    status: 'ready', reading_mode: doc.readingMode, tags: doc.tags, last_played_at: iso(doc.lastPlayedAt),
    content_path: contentPath, original_path: originalPath, source_name: source?.fileName ?? null,
    source_mime: source?.mime ?? null, created_at: iso(doc.createdAt), updated_at: iso(doc.updatedAt),
  } }] });
  } catch (error) {
    throw new Error(`document metadata sync: ${error instanceof Error ? error.message : 'network request failed'}`);
  }
  await setSetting(`sync:doc:${id}`, iso(doc.updatedAt));
}

export async function ensureDocumentSynced(id: string) {
  if (!uid) return;
  const doc = await db.docs.get(id);
  if (doc && !doc.ephemeral && pushedContent.get(id) !== doc.updatedAt) await pushDocument(id, false);
}

async function localPrefs(): Promise<Map<string, LocalPref>> {
  const result = new Map<string, LocalPref>();
  for (const key of SYNCED_SETTINGS) {
    const setting = await db.settings.get(key);
    if (setting) result.set(key, { value: setting.value, updatedAt: setting.updatedAt });
  }
  return result;
}

async function isLocalOnlyDoc(docId: string | undefined): Promise<boolean> {
  if (!docId) return false;
  if (docId.startsWith('sample-')) return true;
  return (await db.docs.get(docId))?.ephemeral === true;
}

async function pushRecord(table: string, recordId: string, deleted: boolean) {
  if (table === 'documents') return pushDocument(recordId, deleted);
  if (table === 'user_preferences') {
    const remote = await apiGet<{ prefs: Row }>('/v1/preferences');
    const cloud = remote.prefs ?? {};
    const local = await localPrefs();
    const prefs = mergePrefsForPush(SYNCED_SETTINGS, local, cloud);
    await apiPut('/v1/preferences', { prefs });
    return;
  }

  let data: Row | undefined;
  if (table === 'wells') {
    const row = deleted ? undefined : await db.wells.get(recordId);
    data = row ? { name: row.name, kind: row.kind, smart_rule: row.rule ? { rule: row.rule } : null, voice_id: row.voiceProfile ?? null, created_at: iso(row.createdAt) } : {};
  } else if (table === 'well_items') {
    const row = deleted ? undefined : await db.wellItems.get(recordId);
    if (row && await isLocalOnlyDoc(row.docId)) return; // sample/ephemeral docs never exist server-side; pushing would 409 forever
    if (row && !(await db.wells.get(row.wellId))) throw new Error(`Well ${row.wellId} must sync before its items.`);
    data = row ? { well_id: row.wellId, item_type: 'document', item_id: row.docId, position: row.position } : {};
  } else if (table === 'playback_progress') {
    const row = deleted ? undefined : await db.progress.get(recordId);
    if (row && await isLocalOnlyDoc(row.docId)) return;
    data = row ? { item_type: 'document', item_id: row.docId, utterance_index: row.index, total: row.total, completed: row.completed, device_id: deviceId() } : {};
  } else if (table === 'annotations') {
    const row = await db.annotations.get(recordId); // keep timestamps on deletes too, so the server can reject a stale delete
    if (row && await isLocalOnlyDoc(row.docId)) return;
    const kind = row?.kind ?? annotationKinds.get(recordId) ?? 'note';
    const remoteTable = kind === 'bookmark' ? 'bookmarks' : kind === 'highlight' ? 'highlights' : 'notes';
    data = row ? { item_type: 'document', item_id: row.docId, locator: { blockId: row.blockId, utteranceIndex: row.utteranceIndex, text: row.text }, label: kind === 'bookmark' ? row.text : null, text: kind === 'highlight' ? row.text : null, body: row.body ?? '', created_at: iso(row.createdAt), updated_at: iso(row.updatedAt), deleted_at: iso(row.deletedAt) } : {};
    await apiPost(`/v1/sync/${remoteTable}`, { records: [{ id: recordId, deleted: deleted || !!row?.deletedAt, data }] });
    return;
  } else if (table === 'review_cards') {
    const row = deleted ? undefined : await db.cards.get(recordId);
    if (row && await isLocalOnlyDoc(row.docId)) return;
    data = row ? { item_type: 'document', item_id: row.docId ?? '', document_id: row.docId ?? null, front: row.front, back: row.back, block_ref: row.blockId ?? null, ease: row.ease, interval_days: row.intervalDays, reps: row.reps, lapses: row.lapses, due_at: iso(row.dueAt), created_at: iso(row.createdAt), updated_at: iso(row.updatedAt), deleted_at: iso(row.deletedAt) } : {};
  } else if (table === 'document_pronunciations') {
    const row = deleted ? undefined : await db.pron.get(recordId);
    if (row && await isLocalOnlyDoc(row.docId)) return;
    data = row ? { document_id: row.docId ?? '', word: row.term, ipa: null, respelling: row.say } : {};
  } else {
    throw new Error(`Unsupported sync table: ${table}`);
  }
  await apiPost(`/v1/sync/${table}`, { records: [{ id: recordId, deleted, data: data ?? {} }] });
}

let pushing = false;
export async function push() {
  if (!uid || pushing) return;
  pushing = true;
  try {
    const all = (await db.outbox.toArray()).map(row => ({ ...row, table: canon(row.table) }));
    const latest = coalesceOutbox(all);
    const order = ['documents', 'wells', 'well_items', 'playback_progress', 'annotations', 'review_cards', 'document_pronunciations', 'user_preferences'];
    const failures: Array<{ table: string; error: string }> = [];
    for (const table of order) {
      const items = [...latest.values()].filter(item => item.table === table);
      for (const item of items) {
        try {
          await pushRecord(table, item.recordId, item.op === 'delete');
          await db.outbox.bulkDelete(item.ids);
        } catch (error) {
          failures.push({ table, error: error instanceof Error ? error.message : 'Unknown server error' });
        }
      }
    }
    for (const item of [...latest.values()].filter(item => !order.includes(item.table))) failures.push({ table: item.table, error: 'Unsupported sync table.' });
    if (failures.length) throw new Error(`${failures.length} change(s) could not sync. First issue: ${failures[0].table} — ${failures[0].error}`);
  } finally { pushing = false; }
}

function fromRemote<T>(row: Row): T {
  const stored = row.sync_data ? json<Row>(JSON.parse(row.sync_data)) : {};
  const merged: Row = { ...stored, ...row, sync_data: undefined };
  // Columns the sync writer never sets (e.g. source_name) come back null and must not
  // erase the value preserved in sync_data, or a fresh device loses it on restore.
  for (const [key, value] of Object.entries(stored)) if ((merged[key] === null || merged[key] === undefined) && value !== null && value !== undefined) merged[key] = value;
  if (typeof merged.smart_rule === 'string') { try { merged.smart_rule = JSON.parse(merged.smart_rule); } catch { /* preserve legacy value */ } }
  if (typeof merged.tags === 'string') { try { merged.tags = JSON.parse(merged.tags); } catch { merged.tags = []; } }
  return merged as T;
}

async function pullTable(table: string): Promise<Row[]> {
  const records: Row[] = [];
  for (let offset = 0; ; offset += 5000) {
    const response = await apiGet<{ records: Row[] }>(`/v1/sync/${table}?offset=${offset}`);
    const page = response.records ?? [];
    records.push(...page);
    if (page.length < 5000) return records;
  }
}

async function applyDocuments(rows: Row[], pending: Set<string>): Promise<string[]> {
  const failures: string[] = [];
  for (const remote of rows) {
   try {
    const r = fromRemote<Row>(remote);
    if (pending.has(`documents:${r.id}`)) continue;
    if (r.deleted_at) {
      await db.transaction('rw', [db.docs, db.sources, db.progress, db.wellItems, db.annotations, db.pron, db.cards], async () => {
        await db.docs.delete(r.id); await db.sources.delete(r.id); await db.progress.delete(r.id);
        await db.wellItems.where('docId').equals(r.id).delete(); await db.annotations.where('docId').equals(r.id).delete();
        await db.pron.where('docId').equals(r.id).delete(); await db.cards.where('docId').equals(r.id).delete();
      });
      continue;
    }
    const existing = await db.docs.get(r.id);
    if (existing && (await getSetting(`sync:doc:${r.id}`, '')) === r.updated_at) {
      // Content is current, but metadata-only changes (lastPlayedAt, tags) do not bump
      // updated_at; apply them so Continue/history and tags follow the person.
      await db.docs.update(r.id, {
        title: r.title ?? existing.title, author: r.author ?? existing.author,
        tags: Array.isArray(r.tags) ? r.tags : existing.tags,
        readingMode: r.reading_mode ?? existing.readingMode,
        lastPlayedAt: ms(r.last_played_at) ?? existing.lastPlayedAt,
      });
      continue;
    }
    if (!r.content_path) { if (!existing) failures.push(`document ${r.id}: no content_path on server`); continue; }
    const wasSuppressed = suppress;
    suppress = false;
    let blob: Blob;
    try { blob = await apiDownload(`/v1/files/download?key=${encodeURIComponent(normalizeDocumentFileKey(r.content_path, uid, r.id))}`); }
    finally { suppress = wasSuppressed; }
    const content = JSON.parse(await blob.text()) as { parsed: DocRecord['parsed']; pages: string[]; cleanup: DocRecord['cleanup']; report: DocRecord['report']; researchProjectId?: string; researchRevision?: number };
    const doc: DocRecord = {
      id: r.id, title: r.title, author: r.author ?? undefined, sourceType: r.source_type, language: r.language ?? undefined,
      wordCount: r.word_count ?? content.parsed.wordCount, pageCount: r.page_count ?? undefined, durationMin: r.duration_min ?? 1,
      readingMode: r.reading_mode, cleanup: content.cleanup, report: content.report, tags: Array.isArray(r.tags) ? r.tags : [], parsed: content.parsed,
      createdAt: ms(r.created_at) ?? Date.now(), updatedAt: ms(r.updated_at) ?? Date.now(), lastPlayedAt: ms(r.last_played_at),
      researchProjectId: content.researchProjectId, researchRevision: content.researchRevision,
    };
    await db.docs.put(doc);
    const existingSource = await db.sources.get(r.id);
    let originalBlob = existingSource?.blob;
    if (!originalBlob && r.original_path) {
      const previousSuppress = suppress;
      suppress = false;
      try { originalBlob = await apiDownload(`/v1/files/download?key=${encodeURIComponent(normalizeDocumentFileKey(r.original_path, uid, r.id))}`); }
      catch { /* original is optional; parsed content remains available */ }
      finally { suppress = previousSuppress; }
    }
    await db.sources.put({
      docId: r.id, pages: content.pages ?? existingSource?.pages ?? [],
      fileName: r.source_name ?? existingSource?.fileName ?? `${r.title}.txt`,
      mime: r.source_mime ?? existingSource?.mime ?? 'text/plain', blob: originalBlob,
    });
    pushedContent.set(r.id, doc.updatedAt);
    await setSetting(`sync:doc:${r.id}`, r.updated_at);
   } catch (error) {
     // One missing/corrupt payload must not block restoring the rest of the library.
     failures.push(`document ${remote.id}: ${error instanceof Error ? error.message : 'download failed'}`);
   }
  }
  return failures;
}

export async function pull() {
  if (!uid) return;
  // Fetch each table independently: one failing endpoint must not discard the rest
  // of the restore (previously Promise.all made pull all-or-nothing).
  const failures: string[] = [];
  const grab = async <T,>(label: string, run: () => Promise<T>, fallback: T): Promise<T> => {
    try { return await run(); } catch (error) { failures.push(`${label}: ${error instanceof Error ? error.message : 'request failed'}`); return fallback; }
  };
  const [documents, wells, wellItems, playback, bookmarks, highlights, notes, cards, pronunciations, preferences, entitlement] = await Promise.all([
    grab('documents', () => pullTable('documents'), [] as Row[]), grab('wells', () => pullTable('wells'), [] as Row[]),
    grab('well_items', () => pullTable('well_items'), [] as Row[]), grab('playback_progress', () => pullTable('playback_progress'), [] as Row[]),
    grab('bookmarks', () => pullTable('bookmarks'), [] as Row[]), grab('highlights', () => pullTable('highlights'), [] as Row[]),
    grab('notes', () => pullTable('notes'), [] as Row[]), grab('review_cards', () => pullTable('review_cards'), [] as Row[]),
    grab('document_pronunciations', () => pullTable('document_pronunciations'), [] as Row[]),
    grab('preferences', () => apiGet<{ prefs: Row }>('/v1/preferences'), { prefs: {} as Row }),
    grab('entitlements', () => apiGet<{ plan: Plan; active: boolean; expires_at: string | null }>('/v1/entitlements'), null as { plan: Plan; active: boolean; expires_at: string | null } | null),
  ]);
  const pending = new Set((await db.outbox.toArray()).map(row => `${canon(row.table)}:${row.recordId}`));
  suppress = true;
  try {
    failures.push(...await applyDocuments(documents, pending));
    for (const remote of wells) {
      const r = fromRemote<Row>(remote); if (pending.has(`wells:${r.id}`)) continue;
      if (r.deleted_at) { await db.wells.delete(r.id); await db.wellItems.where('wellId').equals(r.id).delete(); }
      else await db.wells.put({ id: r.id, name: r.name, kind: r.kind, rule: r.smart_rule?.rule, voiceProfile: r.voice_id ?? undefined, createdAt: ms(r.created_at) ?? Date.now() });
    }
    for (const remote of wellItems) {
      const r = fromRemote<Row>(remote); if (pending.has(`well_items:${r.id}`)) continue;
      if (r.deleted_at) await db.wellItems.delete(r.id);
      else if (await db.wells.get(r.well_id)) await db.wellItems.put({ id: r.id, wellId: r.well_id, docId: r.item_id, position: Number(r.position) });
    }
    for (const remote of playback) {
      const r = fromRemote<Row>(remote); if (pending.has(`playback_progress:${r.item_id}`)) continue;
      const local = await db.progress.get(r.item_id); const remoteAt = ms(r.updated_at) ?? 0;
      if (!local || local.updatedAt < remoteAt) await db.progress.put({ docId: r.item_id, index: r.utterance_index, total: r.total, completed: !!r.completed, updatedAt: remoteAt });
    }
    for (const [rows, kind] of [[bookmarks, 'bookmark'], [highlights, 'highlight'], [notes, 'note']] as const) {
      for (const remote of rows) {
        const r = fromRemote<Row>(remote); if (pending.has(`annotations:${r.id}`)) continue;
        // Never let an older server copy (or an older tombstone) overwrite a newer local note.
        const localAnn = await db.annotations.get(r.id);
        const remoteAt = ms(r.updated_at) ?? 0;
        if (localAnn && localAnn.updatedAt > remoteAt) continue;
        if (r.deleted_at) { await db.annotations.delete(r.id); continue; }
        await db.annotations.put({ id: r.id, docId: r.item_id, kind, blockId: r.locator?.blockId ?? '', utteranceIndex: r.locator?.utteranceIndex ?? 0, text: r.locator?.text ?? r.text ?? r.label ?? '', body: kind === 'note' ? r.body : undefined, createdAt: ms(r.created_at) ?? Date.now(), updatedAt: ms(r.updated_at) ?? Date.now(), deletedAt: ms(r.deleted_at) });
      }
    }
    for (const remote of cards) {
      const r = fromRemote<Row>(remote); if (pending.has(`review_cards:${r.id}`)) continue;
      if (r.deleted_at) { await db.cards.delete(r.id); continue; }
      await db.cards.put({ id: r.id, docId: r.document_id ?? undefined, front: r.front ?? '', back: r.back ?? '', blockId: r.block_ref ?? undefined, ease: r.ease ?? 2.5, intervalDays: r.interval_days ?? 0, reps: r.reps ?? 0, lapses: r.lapses ?? 0, dueAt: ms(r.due_at) ?? Date.now(), createdAt: ms(r.created_at) ?? Date.now(), updatedAt: ms(r.updated_at) ?? Date.now(), deletedAt: ms(r.deleted_at) });
    }
    for (const remote of pronunciations) {
      const r = fromRemote<Row>(remote); if (pending.has(`document_pronunciations:${r.id}`)) continue;
      if (r.deleted_at) await db.pron.delete(r.id); else await db.pron.put({ id: r.id, term: r.word, say: r.respelling ?? r.ipa ?? '', docId: r.document_id || undefined });
    }
    for (const item of prefsToApply(SYNCED_SETTINGS, await localPrefs(), preferences.prefs ?? {})) await db.settings.put({ key: item.key, value: item.value, updatedAt: item.updatedAt });
    if (entitlement) {
      const valid = entitlement.active && (!entitlement.expires_at || Date.parse(entitlement.expires_at) > Date.now());
      await db.settings.put({ key: 'plan', value: valid ? entitlement.plan : 'free' });
    }
  } finally { suppress = false; }
  if (failures.length) throw new Error(`Restore incomplete (${failures.length}): ${failures[0]}`);
}

let timer: ReturnType<typeof setInterval> | null = null;
let tick = 0;
let activeSync: Promise<void> | null = null;
let activeSyncFullPull = false;
let syncGeneration = 0;
export function syncNow(fullPull = true): Promise<void> {
  if (activeSync) {
    // A caller that needs a pull must not be handed an earlier push-only (or
    // pre-existing) run and then conclude a just-created server document is
    // missing locally. Chain a fresh full sync after the in-flight one.
    if (!fullPull || activeSyncFullPull) return activeSync;
    return activeSync.then(() => syncNow(true));
  }
  if (!uid) return Promise.resolve();
  if (!navigator.onLine) { setStatus({ ...statusStore.get(), state: 'offline' }); return Promise.resolve(); }
  const generation = syncGeneration;
  let run: Promise<void> = Promise.resolve();
  run = (async () => {
    setStatus({ ...statusStore.get(), state: 'syncing' });
    try {
      // A stuck outbox item must never block restoring the account library:
      // push first, but pull regardless, then surface the push error.
      let pushError: unknown = null;
      try { await push(); } catch (error) { pushError = error; }
      if (fullPull) await pull();
      void syncListening();
      if (pushError) throw pushError;
      // A stopped or superseded sync must not overwrite the current UI state.
      if (generation === syncGeneration && uid) setStatus({ state: 'idle', lastSyncedAt: Date.now() });
    } catch (error) {
      const message = error instanceof Error ? error.message : (error as { message?: string })?.message ?? 'Sync failed';
      if (generation === syncGeneration && uid) {
        setStatus({ state: 'error', lastSyncedAt: statusStore.get().lastSyncedAt, error: message });
      }
      reportError(error instanceof Error ? error : new Error(message), 'sync');
    } finally {
      if (activeSync === run) { activeSync = null; activeSyncFullPull = false; }
    }
  })();
  activeSync = run;
  activeSyncFullPull = fullPull;
  return run;
}

async function enqueueEverything() {
  const add = (table: string, ids: string[]) => db.outbox.bulkAdd(ids.map(recordId => ({ table, recordId, op: 'put' as const, createdAt: Date.now() })));
  const samples = new Set((await db.docs.filter(doc => doc.ephemeral === true).primaryKeys()) as string[]);
  await add('documents', (await db.docs.filter(doc => !doc.ephemeral).primaryKeys()) as string[]);
  await add('wells', (await db.wells.toCollection().primaryKeys()) as string[]);
  await add('well_items', (await db.wellItems.toCollection().primaryKeys()) as string[]);
  await add('playback_progress', (await db.progress.filter(row => !row.docId.startsWith('sample-') && !samples.has(row.docId)).primaryKeys()) as string[]);
  await add('annotations', (await db.annotations.filter(row => !row.docId.startsWith('sample-') && !samples.has(row.docId)).primaryKeys()) as string[]);
  await add('review_cards', (await db.cards.filter(row => !row.docId || (!row.docId.startsWith('sample-') && !samples.has(row.docId))).primaryKeys()) as string[]);
  await add('document_pronunciations', (await db.pron.toCollection().primaryKeys()) as string[]);
  await add('user_preferences', ['prefs']);
}

/** Download one account document to this device on demand (reader/listen entry points). */
export async function ensureDocumentLocal(id: string): Promise<DocRecord | undefined> {
  const existing = await db.docs.get(id);
  if (existing || !uid) return existing;
  if (activeSync) await activeSync;
  const downloaded = await db.docs.get(id);
  if (downloaded) return downloaded;
  const pendingRows = (await db.outbox.toArray()).filter((row) => canon(row.table) === 'documents' && row.recordId === id);
  if (pendingRows.some((row) => row.op === 'delete')) return undefined;
  const rows = (await pullTable('documents')).filter((row) => row.id === id);
  if (rows.length) {
    const pending = new Set((await db.outbox.toArray()).map((row) => `${canon(row.table)}:${row.recordId}`));
    pending.delete(`documents:${id}`);
    const wasSuppressed = suppress;
    suppress = true;
    try { await applyDocuments(rows, pending); } finally { suppress = wasSuppressed; }
  }
  const local = await db.docs.get(id);
  if (local) return local;
  await syncNow(true);
  return db.docs.get(id);
}

export async function startSync(session: Exclude<AppSession, null>) {
  const previous = await getSetting<string | null>('sync:user', null);
  if (previous && previous !== session.user.id) await deleteAllUserContent();
  uid = session.user.id;
  if (previous !== uid) { await setSetting('sync:user', uid); await enqueueEverything(); }
  await syncNow(true);
  if (timer) clearInterval(timer);
  timer = setInterval(() => { if (document.visibilityState === 'visible') void syncNow(++tick % 6 === 0); }, 5000);
  window.addEventListener('online', onWake); document.addEventListener('visibilitychange', onWake);
}
function onWake() { if (document.visibilityState === 'visible' && navigator.onLine) void syncNow(true); }
export function stopSync() {
  if (timer) clearInterval(timer); timer = null; uid = null;
  // Invalidate any in-flight sync's ability to change the profile status after
  // logout or account switching. The request may finish in the background.
  syncGeneration++;
  window.removeEventListener('online', onWake); document.removeEventListener('visibilitychange', onWake);
  setStatus({ state: 'off' });
}
export async function pendingChanges(): Promise<number> { return db.outbox.count(); }
