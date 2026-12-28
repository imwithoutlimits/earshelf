import { db, getSetting, setSetting, type ItemRow, type VerseRow, type WellRow } from './db';
import { publicApiGet } from './api';
import { BOOKS, STARTER_WELLS, estimateMinutes, formatReference, parseRefKey, refKey, refOf, verseCount, TRANSLATIONS, type Ref, type StarterWell, type TranslationInfo } from '@wells/scripture';
import { uid } from '@wells/offline';
import { award } from './activity';

// WellGems opens new installations on KJV; getTranslation still respects any saved choice.
export const DEFAULT_TR = 'eng-kjv2006';
export const infoOf = (id: string): TranslationInfo => TRANSLATIONS.find((t) => t.id === id) ?? TRANSLATIONS[0];
/** The translation the person chose (World English Bible until they change it). */
export async function getTranslation(): Promise<string> { const id = await getSetting<string>('translation', DEFAULT_TR); return TRANSLATIONS.some((t) => t.id === id) ? id : DEFAULT_TR; }
/** Translations that are loaded and licensed on the server. The last answer is kept so this works offline. */
export async function enabledTranslations(): Promise<string[]> {
  if (navigator.onLine) {
    try {
      const { translations } = await publicApiGet<{ translations: Array<{ id: string }> }>('/v1/translations');
      const have = translations.map((r) => r.id);
      const ordered = TRANSLATIONS.map((t) => t.id).filter((id) => have.includes(id));
      if (ordered.length) { await setSetting('enabledTranslations', ordered); return ordered; }
    } catch { /* offline or not configured: use what was saved last time */ }
  }
  return getSetting<string[]>('enabledTranslations', [DEFAULT_TR]);
}

export interface Passage { key: string; ref: Ref; title: string; verses: Array<{ n: number; text: string }>; text: string }
const build = (key: string, ref: Ref, rows: Array<{ verse: number; text: string }>): Passage => { const verses = rows.map((r) => ({ n: r.verse, text: r.text })); return { key, ref, title: formatReference(ref), verses, text: verses.map((v) => v.text).join(' ') }; };

// Scripture reads go through the public WellGems Worker/D1 route in both preview and production.
// Share concurrent requests for the same passage/translation. Home can pre-load a
// Well while a tap starts playback; both callers must await one fetch/cache operation.
const passageLoads = new Map<string, Promise<Passage | null>>();
const chapterCountKey = (tr: string, book: number, chapter: number) => `scripture-chapter-count:${tr}:${book}:${chapter}`;

/** Text comes from this device first, then the server (and is kept for offline), so a passage read once is always available. */
export async function loadPassage(key: string, trId?: string): Promise<Passage | null> {
  const ref = parseRefKey(key); if (!ref) return null;
  const tr = trId ?? await getTranslation();
  const requestKey = `${tr}:${key}`;
  const existing = passageLoads.get(requestKey);
  if (existing) return existing;

  const pending = (async (): Promise<Passage | null> => {
    const from = ref.verseStart ?? 1, to = ref.verseEnd ?? ref.verseStart ?? 999;
    const inRange = (r: { verse: number }) => r.verse >= from && r.verse <= to;
    let localChapter: VerseRow[] = [];
    try {
      localChapter = (await db.verses.where('[tr+book+chapter]').equals([tr, ref.book.n, ref.chapter]).toArray())
        .sort((a, b) => a.verse - b.verse);
    } catch (error) {
      // A broken/unavailable local cache must not block a network read.
      if (!navigator.onLine) throw error;
    }

    let cachedCount = 0;
    try {
      cachedCount = Number((await db.settings.get(chapterCountKey(tr, ref.book.n, ref.chapter)))?.value) || 0;
    } catch {
      // Cache metadata is optional; an online read can still recover the passage.
    }
    let fullyDownloaded = false;
    try {
      fullyDownloaded = await getSetting<boolean>(`downloaded:${tr}`, false);
    } catch {
      // A settings-store failure must not prevent a public Scripture fetch.
    }

    // Verse numbering is translation-specific. Some translations intentionally omit
    // numbered verses or use a different versification, so compare against the actual
    // chapter-row count saved from this translation, never the KJV chapter catalogue.
    const localComplete = localChapter.length > 0 && (
      (cachedCount > 0 && localChapter.length === cachedCount) ||
      fullyDownloaded ||
      !navigator.onLine // legacy cache entries were written as whole chapters
    );
    if (localComplete) {
      const selected = localChapter.filter(inRange);
      return selected.length ? build(key, ref, selected) : null;
    }
    if (!navigator.onLine) return null;

    const versesPath = `/v1/verses?translation=${encodeURIComponent(tr)}&book=${ref.book.n}&chapter=${ref.chapter}`;
    type VerseResponse = { verses: Array<{ book: number; chapter: number; verse: number; text: string }> };
    let response: VerseResponse;
    try {
      response = await publicApiGet<VerseResponse>(versesPath);
    } catch (error) {
      const status = error && typeof error === 'object' && 'status' in error
        ? Number((error as { status?: unknown }).status)
        : 0;
      const retryable = error instanceof TypeError || (status >= 500 && status <= 599);
      if (!retryable) throw error;
      // This is a safe, read-only request. Retry one transient network/5xx failure
      // so a brief Worker or connection hiccup does not require a second user tap.
      await new Promise((resolve) => setTimeout(resolve, 250));
      try {
        response = await publicApiGet<VerseResponse>(versesPath);
      } catch (retryError) {
        // If a complete chapter was already cached by an earlier app version, keep
        // it usable during a temporary outage rather than failing the playback tap.
        if (localChapter.length) {
          const selected = localChapter.filter(inRange);
          return selected.length ? build(key, ref, selected) : null;
        }
        throw retryError;
      }
    }
    if (!response || !Array.isArray(response.verses)) {
      throw new Error('The Scripture service returned an invalid passage response.');
    }

    const fetched = response.verses
      .filter((row) => row.book === ref.book.n && row.chapter === ref.chapter &&
        Number.isInteger(row.verse) && row.verse > 0 && typeof row.text === 'string' && row.text.trim().length > 0)
      .sort((a, b) => a.verse - b.verse);
    // A valid translation chapter starts at verse 1 and has strictly increasing
    // verse numbers. Gaps are allowed because they can be intentional in that text.
    const validChapter = fetched.length > 0 && fetched[0].verse === 1 &&
      fetched.every((row, index) => index === 0 || row.verse > fetched[index - 1].verse);
    if (!validChapter) {
      if (localChapter.length) {
        const selected = localChapter.filter(inRange);
        return selected.length ? build(key, ref, selected) : null;
      }
      if (fetched.length) throw new Error('The Scripture service returned an invalid verse sequence.');
      return null;
    }

    const selected = fetched.filter(inRange);
    // Playback uses the successful network response immediately. Local persistence
    // is best-effort: an IndexedDB quota/transaction failure must not discard Scripture
    // that D1 has already returned.
    try {
      await db.verses.bulkPut(fetched.map((row) => ({
        key: `${tr}:${row.book}:${row.chapter}:${row.verse}`,
        tr, book: row.book, chapter: row.chapter, verse: row.verse, text: row.text,
      })));
      await db.settings.put({
        key: chapterCountKey(tr, ref.book.n, ref.chapter),
        value: fetched.length,
        updatedAt: Date.now(),
      });
    } catch {
      // The passage remains usable for this session; a later request can retry caching.
    }
    return selected.length ? build(key, ref, selected) : null;
  })();

  passageLoads.set(requestKey, pending);
  try {
    return await pending;
  } finally {
    if (passageLoads.get(requestKey) === pending) passageLoads.delete(requestKey);
  }
}
/** The whole chapter around a passage, for context. */
export async function loadChapter(key: string): Promise<Passage | null> { const r = parseRefKey(key); return r ? loadPassage(`${r.book.code}.${r.chapter}`) : null; }
export async function downloadBible(onProgress: (pct: number) => void, trId?: string): Promise<void> {
  const tr = trId ?? await getTranslation();
  if (!navigator.onLine) throw new Error('Connect to the internet to download Scripture for offline use.');
  // Keep a separate next-page cursor per translation. Each committed batch is already
  // in IndexedDB, so an interrupted download resumes at the next page on the next tap.
  let offset = await getSetting<number>(`download-offset:${tr}`, 0);
  if (!Number.isSafeInteger(offset) || offset < 0) offset = 0;
  onProgress(Math.min(1, offset / 31102));
  while (true) {
    const { verses } = await publicApiGet<{ verses: Array<{ book: number; chapter: number; verse: number; text: string }> }>(`/v1/verses?translation=${encodeURIComponent(tr)}&offset=${offset}&limit=1000`);
    if (!verses.length) break;
    await db.verses.bulkPut(verses.map((r) => ({ key: `${tr}:${r.book}:${r.chapter}:${r.verse}`, tr, book: r.book, chapter: r.chapter, verse: r.verse, text: r.text })));
    offset += verses.length;
    await setSetting(`download-offset:${tr}`, offset);
    onProgress(Math.min(1, offset / 31102));
    if (verses.length < 1000) break;
  }
  onProgress(1);
  await setSetting(`downloaded:${tr}`, true);
  await db.settings.delete(`download-offset:${tr}`);
}
/** Exact phrase search over every verse stored on this device. */
export async function searchLocal(q: string, limit = 25): Promise<string[]> {
  const tr = await getTranslation();
  const needle = q.toLowerCase().replace(/[^\p{L}\p{N}' ]+/gu, ' ').replace(/\s+/g, ' ').trim(); if (needle.length < 3) return [];
  const out: string[] = [];
  await db.verses.filter((v) => { if (out.length >= limit || v.tr !== tr) return false; return v.text.toLowerCase().replace(/[^\p{L}\p{N}' ]+/gu, ' ').replace(/\s+/g, ' ').includes(needle); }).each((v) => { if (out.length < limit) out.push(`${BOOKS[v.book - 1].code}.${v.chapter}.${v.verse}`); });
  return out;
}

export interface WellView { id: string; name: string; description: string; intro?: string; starter: boolean; items: Array<{ key: string; link?: string; note?: string; id?: string }>; prompts: string[]; minutes: number; memorize?: string; source?: StarterWell }
/** Uses the same slow-listening estimate as curated starter Wells for personal and AI-created collections. */
export function estimateItemsMinutes(items: Array<{ ref: string }>): number {
  const secs = items.reduce((n, item) => { const r = parseRefKey(item.ref); return n + Math.max(1, r ? verseCount(r) : 1) * 10 + 4; }, 0);
  return Math.max(1, Math.round(secs / 60));
}
const starterView = (w: StarterWell): WellView => ({ id: w.id, name: w.name, description: w.description, intro: w.intro, starter: true, items: w.items.map((i) => ({ key: i.ref, link: i.link, note: i.note })), prompts: w.prompts, minutes: estimateMinutes(w), memorize: w.memorize, source: w });
export async function wellView(id: string): Promise<WellView | null> {
  const s = STARTER_WELLS.find((w) => w.id === id); if (s) return starterView(s);
  const w = await db.wells.get(id); if (!w || w.deleted) return null;
  const items = (await db.items.where('wellId').equals(id).toArray()).sort((a, b) => a.position - b.position);
  return { id, name: w.name, description: w.description, starter: false, items: items.map((i) => ({ key: i.ref, link: i.link, note: i.note, id: i.id })), prompts: [], minutes: estimateItemsMinutes(items) };
}

export async function createWell(name: string, description = '', keys: string[] = [], kind: WellRow['kind'] = 'mine', sourceId?: string): Promise<string> {
  const cleanName = name.trim().slice(0, 80) || 'Untitled well';
  const now = Date.now();
  const uniqueKeys = [...new Set(keys.map((key) => key.trim()).filter(Boolean))];
  // A title is the identity of a personal well. Check and create in one IndexedDB
  // transaction so two fast taps or overlapping AI callbacks cannot create copies.
  const result = await db.transaction('rw', db.wells, db.items, async () => {
    if (kind === 'mine') {
      const existing = await db.wells.filter((w) => !w.deleted && sameName(w.name) === sameName(cleanName)).first();
      if (existing) return { id: existing.id, created: false };
    }
    const id = uid();
    await db.wells.add({ id, name: cleanName, description, kind, sourceId, createdAt: now, updatedAt: now });
    await db.items.bulkAdd(uniqueKeys.map((ref, position) => ({ id: uid(), wellId: id, ref, position, updatedAt: now })));
    return { id, created: true };
  });
  if (result.created) {
    await award('create_well', result.id);
    for (const key of uniqueKeys) await award('save_passage', key);
  }
  return result.id;
}
export const copyStarter = async (id: string): Promise<string | null> => { const w = STARTER_WELLS.find((x) => x.id === id); if (!w) return null; const n = await createWell(w.name, w.description, w.items.map((i) => i.ref), 'copy', w.id); await db.items.where('wellId').equals(n).modify((i) => { i.link = w.items[i.position]?.link; i.note = w.items[i.position]?.note; }); return n; };
export async function addToWell(wellId: string, key: string): Promise<boolean> {
  const here = await db.items.where('wellId').equals(wellId).toArray(); if (here.some((i) => i.ref === key)) return false;
  // `ref` is not an index of the items table, so this is a filter. (A where('ref') here threw an error, and saving to a well silently did nothing.)
  const elsewhere = await db.items.filter((i) => i.ref === key).count();
  await db.items.add({ id: uid(), wellId, ref: key, position: here.length, updatedAt: Date.now() }); await db.wells.update(wellId, { updatedAt: Date.now() });
  await award(elsewhere ? 'add_to_well' : 'save_passage', key); return true;
}
export const removeItem = async (id: string) => { const it = await db.items.get(id); if (!it) return; const now = Date.now(); await db.transaction('rw', db.items, db.wells, async () => { await db.items.delete(id); const rest = (await db.items.where('wellId').equals(it.wellId).toArray()).sort((a, b) => a.position - b.position); await Promise.all(rest.map((r, i) => db.items.update(r.id, { position: i, updatedAt: now }))); await db.wells.update(it.wellId, { updatedAt: now }); }); };
/** Re-ordering a well is "structuring": it earns XP once per well per day. */
export async function moveItem(wellId: string, id: string, dir: -1 | 1) {
  const list = (await db.items.where('wellId').equals(wellId).toArray()).sort((a, b) => a.position - b.position); const i = list.findIndex((x) => x.id === id), j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return;
  await db.items.update(list[i].id, { position: j }); await db.items.update(list[j].id, { position: i }); await db.wells.update(wellId, { updatedAt: Date.now() }); await award('order_well', wellId);
}

/** Move a passage to an exact position, used by touch and mouse drag-and-drop. */
export async function moveItemTo(wellId: string, id: string, targetId: string): Promise<void> {
  if (id === targetId) return;
  const now = Date.now();
  const changed = await db.transaction('rw', db.items, db.wells, async () => {
    const list = (await db.items.where('wellId').equals(wellId).toArray()).sort((a, b) => a.position - b.position);
    const from = list.findIndex((item) => item.id === id);
    const to = list.findIndex((item) => item.id === targetId);
    if (from < 0 || to < 0) return false;
    const [moved] = list.splice(from, 1);
    list.splice(to, 0, moved);
    await Promise.all(list.map((item, position) => db.items.update(item.id, { position, updatedAt: now })));
    await db.wells.update(wellId, { updatedAt: now });
    return true;
  });
  if (changed) await award('order_well', wellId);
}
export async function renameWell(id: string, name: string): Promise<string | null> {
  const clean = name.trim().slice(0, 80); if (!clean) return null;
  const w = await db.wells.get(id); if (!w || w.deleted) return null;
  await db.wells.update(id, { name: clean, updatedAt: Date.now() });
  const names = await getSetting<Record<string, string>>('wellNames', {});
  await setSetting('wellNames', { ...names, [id]: clean }); // synced setting: name follows owner between devices
  return clean;
}
export const deleteWell = async (id: string) => { await db.wells.update(id, { deleted: true, updatedAt: Date.now() }); await db.items.where('wellId').equals(id).delete(); };
export const progressOf = async (wellId: string) => (await db.progress.get(wellId))?.index ?? 0;
export const setProgress = (wellId: string, index: number) => db.progress.put({ wellId, index, updatedAt: Date.now() });
export const minutesLabel = (m: number) => `${m} min`;
export { refKey, refOf, formatReference, parseRefKey };

/** The well the person listened to most recently: from the listening log (by name) or from the last passage finished, whichever is newer. */
export async function lastListenedWellId(): Promise<string | null> {
  const recent = await db.listens.orderBy('day').reverse().limit(300).toArray();
  const heard = recent.filter((l) => !!l.wellName).sort((a, b) => b.at - a.at)[0];
  const prog = (await db.progress.toArray()).sort((a, b) => b.updatedAt - a.updatedAt)[0];
  let byName: { id: string; at: number } | null = null;
  if (heard?.wellName) {
    const mine = (await db.wells.filter((w) => !w.deleted && w.name === heard.wellName).toArray())[0];
    const id = mine?.id ?? STARTER_WELLS.find((w) => w.name === heard.wellName)?.id;
    if (id) byName = { id, at: heard.at };
  }
  const best = byName && (!prog || byName.at >= prog.updatedAt) ? byName.id : prog?.wellId ?? byName?.id ?? null;
  return best && (await wellView(best)) ? best : null;
}

/** Changes every time the app is opened, and stays the same while it is open (switching tabs does not change the verse). */
export const LAUNCH_SEED = Math.random();

/** One verse from a well: which passage and which verse in it comes from the seed, so the same open of the app shows the same verse. */
export async function verseOfWell(w: WellView, seed = LAUNCH_SEED): Promise<{ itemIndex: number; passage: Passage; verse: { n: number; text: string }; key: string } | null> {
  if (!w.items.length) return null;
  const start = Math.floor(seed * w.items.length);
  for (let k = 0; k < w.items.length; k++) { // a passage not on this device yet is skipped, so the next one is used
    const itemIndex = (start + k) % w.items.length;
    const passage = await loadPassage(w.items[itemIndex].key);
    if (!passage?.verses.length) continue;
    const verse = passage.verses[Math.floor(((seed * 9973) % 1) * passage.verses.length)] ?? passage.verses[0];
    return { itemIndex, passage, verse, key: refKey({ ...passage.ref, verseStart: verse.n, verseEnd: verse.n }) };
  }
  return null;
}

/** Deletes several wells at once. Passages saved in other wells are not touched. */
export async function deleteWells(ids: string[]): Promise<void> { for (const id of ids) await deleteWell(id); }

/** Takes several passages out of one well in one go, then closes the gaps in the order. */
export async function removeItems(wellId: string, itemIds: string[]): Promise<void> {
  const gone = new Set(itemIds);
  await db.items.bulkDelete(itemIds);
  const rest = (await db.items.where('wellId').equals(wellId).toArray()).filter((i) => !gone.has(i.id)).sort((a, b) => a.position - b.position);
  await Promise.all(rest.map((r, i) => db.items.update(r.id, { position: i })));
  await db.wells.update(wellId, { updatedAt: Date.now() });
}

const sameName = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
/** Wells that share a name (Research, Research, Research ...). */
export function duplicateWellGroups<W extends { id: string; name: string }>(wells: readonly W[]): W[][] {
  const by = new Map<string, W[]>();
  for (const w of wells) { const k = sameName(w.name); by.set(k, [...(by.get(k) ?? []), w]); }
  return [...by.values()].filter((g) => g.length > 1);
}
/** Joins wells with the same name into the fullest one (passages already there are not repeated), and removes the extra copies. Returns how many wells were removed. */
export async function mergeDuplicateWells(): Promise<number> {
  const wells = await db.wells.filter((w) => !w.deleted).toArray();
  const items = await db.items.toArray();
  let removed = 0;
  for (const group of duplicateWellGroups(wells)) {
    const counts = (w: WellRow) => items.filter((i) => i.wellId === w.id).length;
    const [keep, ...extra] = [...group].sort((a, b) => counts(b) - counts(a) || a.createdAt - b.createdAt);
    const have = new Set(items.filter((i) => i.wellId === keep.id).map((i) => i.ref));
    let pos = counts(keep);
    for (const w of extra) {
      for (const it of items.filter((i) => i.wellId === w.id).sort((a, b) => a.position - b.position)) {
        if (!have.has(it.ref)) { have.add(it.ref); await db.items.add({ id: uid(), wellId: keep.id, ref: it.ref, position: pos++, link: it.link, note: it.note, updatedAt: Date.now() }); }
      }
      await deleteWell(w.id); removed++;
    }
    await db.wells.update(keep.id, { updatedAt: Date.now() });
  }
  return removed;
}
