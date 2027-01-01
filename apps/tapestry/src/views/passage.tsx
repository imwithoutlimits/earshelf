import { FolderTags, fileNote } from '../folders';
import { inkOn, Palette, SKINS } from '../skins';
import { sharedTransitionName } from '@wells/ui';
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState } from 'react';
import { alignVerses, GENERIC_PROMPTS, hideWords, loopPlan, nextReview, parseRefKey, scheduleRecall, STARTER_WELLS, type Token, type TranslationInfo } from '@wells/scripture';
import { speakAloud, stopSpeaking, wait } from '../speech';
import { hasFeature } from '@wells/billing/src/plans.ts';
import { Sheet, openPlans, askConfirm, ActionIconRow, type ActionIcon } from '@wells/ui';
import { Trash2 } from 'lucide-react';
import { removeItem } from '../data';
import { consumptionOnly } from '../native/consumptionOnly';
import { uid } from '@wells/offline';
import { api, currentSession } from '../api';
import { VoiceLine } from './narrate';
import { db, type HighlightRow } from '../db';
import { notesChanged } from '../notesSync';
import { loadPassage, loadChapter, enabledTranslations, infoOf, type Passage } from '../data';
import { useTranslation } from '../tr';
import { award } from '../activity';
import { forgetBookmarks, forgetHighlights } from '../librarySync';
import { player } from '../audio';
import { Icon, PlayGlyph, UpgradeNote } from '../ui';
import { usePlan } from '../billing';
import { MemoryGames } from './memoryGames';
import { useNav } from '../nav';

// Highlight colours may be stored as #rgb, #rrggbb or with alpha; anything else gets a solid dark text.
const textOn = (c: string) => (/^#[0-9a-f]{6}/i.test(c) ? inkOn(c.slice(0, 7)) : '#17130f');

export function PassageView({ k, wellId, reflectOnOpen = false }: { k: string; wellId?: string; reflectOnOpen?: boolean }) {
  const plan = usePlan(); const [cmpLocked, setCmpLocked] = useState(false); const [related, setRelated] = useState(false); const [orig, setOrig] = useState(false); const [studyKey, setStudyKey] = useState(k); const [selectedVerses, setSelectedVerses] = useState<number[]>([]); const [highlightPicker, setHighlightPicker] = useState(false);
  const tr = useTranslation(); const [cmp, setCmp] = useState<Array<{ info: TranslationInfo; p: Passage | null }> | null>(null);
  const nav = useNav(); const [p, setP] = useState<Passage | null | undefined>(undefined); const [ctx, setCtx] = useState<Passage | null>(null); const [prompts, setPrompts] = useState<{ label: string; list: string[] } | null>(null); const [note, setNote] = useState(''); const noteRef = useRef<HTMLTextAreaElement>(null); const [writingReflection, setWritingReflection] = useState(false);
  const [cloudEntries, setCloudEntries] = useState<Array<{ id: string; note: string; verse_text: string; verse_start: number; verse_end: number }>>([]);
  const [cloudReady, setCloudReady] = useState(false); const [cloudBusy, setCloudBusy] = useState(false);
  const ref = parseRefKey(k);
  const selectedKeys = ref ? selectedVerses.map((n) => `${ref.book.code}.${ref.chapter}.${n}`) : [];
  const selectionKey = ref && selectedVerses.length ? `${ref.book.code}.${ref.chapter}.${Math.min(...selectedVerses)}${Math.max(...selectedVerses) !== Math.min(...selectedVerses) ? `-${Math.max(...selectedVerses)}` : ''}` : k;
  const marked = useLiveQuery(() => db.bookmarks.where('ref').equals(k).count(), [k], 0);
  const selectedMarked = useLiveQuery(() => selectedKeys.length ? db.bookmarks.where('ref').anyOf(selectedKeys).count() : Promise.resolve(0), [k, selectedVerses.join(',')], 0);
  const chapterHighlights = useLiveQuery(() => p && ref ? db.highlights.where('ref').anyOf(p.verses.map((v) => `${ref.book.code}.${ref.chapter}.${v.n}`)).toArray() : Promise.resolve([] as HighlightRow[]), [k, p], [] as HighlightRow[]);
  const [folder, setFolder] = useState('other');
  const [customHl, setCustomHl] = useState(''); const [pickingHl, setPickingHl] = useState(false);
  const wellItem = useLiveQuery(async () => wellId ? await db.items.where('wellId').equals(wellId).filter((i) => i.ref === k).first() : undefined, [wellId, k], undefined);
  const notes = useLiveQuery(() => db.notes.where('ref').equals(k).toArray(), [k], []);
  useEffect(() => { void loadPassage(k).then(setP); setSelectedVerses([]); setHighlightPicker(false); setStudyKey(k); }, [k]);
  useEffect(() => {
    let live = true;
    setCloudReady(false); setCloudEntries([]);
    void currentSession().then(async (session) => {
      if (!session?.session || !live) return;
      const result = await api.getScriptureEntries(ref?.book.name, ref?.chapter);
      if (live) setCloudEntries(result.entries ?? []);
    }).catch((e) => { if (live) nav.toast(e instanceof Error ? e.message : 'Could not load your saved Scripture entries.'); })
      .finally(() => { if (live) setCloudReady(true); });
    return () => { live = false; };
  }, [k]);
  useEffect(() => { if (reflectOnOpen) setWritingReflection(true); }, [reflectOnOpen, k]);
  useEffect(() => {
    if (!writingReflection) return;
    const timer = window.setTimeout(() => {
      noteRef.current?.focus({ preventScroll: true });
      noteRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 140);
    return () => window.clearTimeout(timer);
  }, [writingReflection, k]);
  const well = STARTER_WELLS.find((w) => w.id === wellId); const list = well?.prompts ?? GENERIC_PROMPTS.slice(0, 3);
  const ai = async () => { try { const r = await api.apiPost<{ label: string; prompts: string[] }>('/v1/tapestry/reflect', { ref: k }); setPrompts({ label: r.label, list: r.prompts }); } catch (e) { nav.toast(e instanceof Error ? e.message : 'Could not get prompts.'); } };
  const saveCloudEntry = async () => {
    if (!p || !ref || !note.trim()) return;
    setCloudBusy(true);
    try {
      const result = await api.saveScriptureEntry({ book: ref.book.name, chapter: ref.chapter, verse_start: p.verses[0]?.n ?? 1, verse_end: p.verses[p.verses.length - 1]?.n ?? 1, translation: tr.id, verse_text: p.text, note: note.trim(), highlight_color: 'amber' });
      setCloudEntries((items) => [{ id: result.id, note: note.trim(), verse_text: p.text, verse_start: p.verses[0]?.n ?? 1, verse_end: p.verses[p.verses.length - 1]?.n ?? 1 }, ...items]);
      setNote(''); setWritingReflection(false); nav.toast('Saved to your Scripture entries.');
    } catch (e) { nav.toast(e instanceof Error ? e.message : 'Could not save your Scripture entry.'); }
    finally { setCloudBusy(false); }
  };
  const removeCloudEntry = async (id: string) => {
    try { await api.deleteScriptureEntry(id); setCloudEntries((items) => items.filter((item) => item.id !== id)); nav.toast('Scripture entry deleted.'); }
    catch (e) { nav.toast(e instanceof Error ? e.message : 'Could not delete that entry.'); }
  };
  return (
    <div className="screen">
      <button className="icon-btn plain" aria-label="Back" onClick={nav.back} style={{ marginLeft: -10 }}><Icon n="left" /></button>
      <h1 className="h1" style={{ fontSize: 34, marginTop: 4, viewTransitionName: sharedTransitionName('passage-title', k) }}>{p?.title ?? (ref ? `${ref.book.name} ${ref.chapter}` : k)}</h1><p className="sm mut" style={{ marginTop: 4 }}>{tr.name}</p>
      {p === undefined && <p className="mut" style={{ marginTop: 16 }}>Loading…</p>}
      {p === null && <p className="mut" style={{ marginTop: 16 }} role="status">This passage is not available in this translation on this device yet. Connect to the internet once and it will be saved for offline use. If it never appears, the owner has not loaded this translation.</p>}
      {p && <div className="read" style={{ marginTop: 16 }}>{p.verses.map((v) => {
        const verseKey = `${ref?.book.code}.${ref?.chapter}.${v.n}`;
        const active = selectedVerses.includes(v.n);
        const highlight = chapterHighlights.find((item) => item.ref === verseKey);
        const lastSelected = selectedVerses.length > 0 && v.n === Math.max(...selectedVerses);
        return <div key={v.n} className={`wellsgem-verse-unit${active ? ' is-selected' : ''}`}>
          <button type="button" className="wellsgem-verse-text" aria-label={`Select verse ${v.n}`} aria-pressed={active}
            data-hl={highlight ? '' : undefined} style={highlight ? { backgroundColor: highlight.color, color: textOn(highlight.color), borderRadius: 4, padding: '1px 3px' } : undefined}
            onClick={() => {
              setHighlightPicker(false);
              setSelectedVerses((current) => {
                if (current.includes(v.n)) {
                  if (current.length === 1) return [];
                  const low = Math.min(...current), high = Math.max(...current);
                  if (v.n === low || v.n === high) return current.filter((n) => n !== v.n);
                  return [v.n];
                }
                if (!current.length) return [v.n];
                const low = Math.min(...current, v.n), high = Math.max(...current, v.n);
                return Array.from({ length: high - low + 1 }, (_, i) => low + i);
              });
            }}>{p.verses.length > 1 && <sup>{v.n}</sup>}{v.text}</button>
          {lastSelected && <div className="wellsgem-selection-tools">
            <ActionIconRow label={selectedKeys.length > 1 ? `${selectedKeys.length} selected verse actions` : `Verse ${v.n} actions`} actions={[
              { key: 'bookmark', label: selectedMarked === selectedKeys.length ? 'Remove bookmarks' : 'Bookmark selected', caption: 'Bookmark', icon: <Icon n="mark" s={22} fill={selectedMarked === selectedKeys.length} />, pressed: selectedMarked === selectedKeys.length, active: selectedMarked === selectedKeys.length, onClick: async () => {
                if (selectedMarked === selectedKeys.length) { await forgetBookmarks(selectedKeys); await db.bookmarks.where('ref').anyOf(selectedKeys).delete(); }
                else { const existing = new Set((await db.bookmarks.where('ref').anyOf(selectedKeys).toArray()).map((item) => item.ref)); for (const key of selectedKeys) if (!existing.has(key)) { await db.bookmarks.add({ id: uid(), ref: key, createdAt: Date.now() }); await award('save_passage', key); } }
              } },
              { key: 'highlight', label: 'Highlight selected verses', caption: 'Highlight', icon: <Icon n="highlighter" s={22} />, pressed: highlightPicker, active: highlightPicker, onClick: () => setHighlightPicker((open) => !open) },
              { key: 'add', label: 'Add selected verses to a well', caption: 'Add', icon: <Icon n="plus" s={22} />, onClick: () => nav.save(selectedKeys) },
              { key: 'memorize', label: 'Memorize selected verses', caption: 'Memorize', icon: <Icon n="brain" s={22} />, onClick: () => nav.go({ t: 'memorize', key: selectionKey }) },
              { key: 'context', label: 'Context', caption: 'Context', icon: <Icon n="layers" s={22} />, onClick: async () => setCtx(await loadChapter(selectionKey)) },
              { key: 'compare', label: 'Compare selected verses', caption: 'Compare', icon: <Icon n="compare" s={22} />, onClick: async () => { if (!hasFeature(plan, 'translation_compare')) { setCmpLocked(true); return; } const ids = await enabledTranslations(); setCmp(await Promise.all(ids.map(async (id) => ({ info: infoOf(id), p: await loadPassage(selectionKey, id) })))); } },
              { key: 'related', label: 'Related passages', caption: 'Related', icon: <Icon n="link" s={22} />, onClick: () => { setStudyKey(selectionKey); setRelated(true); } },
              { key: 'delete', label: 'Remove passage from this well', caption: 'Delete', icon: <Trash2 size={22} />, onClick: async () => { const item = wellItem?.id ? wellItem : (wellId ? await db.items.where('wellId').equals(wellId).filter((i) => i.ref === k).first() : undefined); if (!item?.id) { nav.toast(wellId ? 'This is a starter well — save it as your well first, then you can delete passages.' : 'Open this passage from one of your wells to delete it from that well.'); return; } if (await askConfirm('Remove this passage from this well?')) { await removeItem(item.id); nav.back(); } } },
        { key: 'original', label: 'Original languages', caption: 'Original', icon: <Icon n="languages" s={22} />, onClick: () => { setStudyKey(selectionKey); setOrig(true); } },
            ] as ActionIcon[]} />
            {highlightPicker && <div className="wellsgem-highlight-palette" role="group" aria-label="Highlight colour">
              <button type="button" className="wellsgem-highlight-swatch" aria-label="Any colour" aria-expanded={pickingHl} onClick={() => setPickingHl((v) => !v)}>⋮</button>
              {pickingHl && <span style={{ flex: '0 0 240px' }}><Palette value={customHl} onPick={(hex) => { setCustomHl(hex); setPickingHl(false); }} /></span>}
              <span className="sm mut">Highlight colour</span>
              {[
                { label: 'Yellow', color: '#FDE68A' }, { label: 'Green', color: '#BBF7D0' },
                { label: 'Blue', color: '#BFDBFE' }, { label: 'Pink', color: '#FBCFE8' },
                { label: 'Purple', color: '#DDD6FE' }, { label: 'Orange', color: '#FED7AA' },
                ...Object.entries(SKINS).map(([label, v]) => ({ label, color: v.split(',')[0] })),
                ...(customHl ? [{ label: 'Your colour', color: customHl }] : []),
              ].map((choice) => {
                const applied = selectedKeys.length > 0 && selectedKeys.every((key) => chapterHighlights.some((item) => item.ref === key && item.color === choice.color));
                return <button key={choice.label} type="button" className="wellsgem-highlight-swatch" aria-label={applied ? `Remove ${choice.label.toLowerCase()} highlight from selected verses` : `Highlight ${selectedKeys.length} selected verse(s) ${choice.label.toLowerCase()}`} title={applied ? `Remove ${choice.label} highlight` : choice.label} style={{ backgroundColor: choice.color }} onClick={async () => {
                  if (applied) { await forgetHighlights(selectedKeys); await db.highlights.where('ref').anyOf(selectedKeys).delete(); }
                  else await db.transaction('rw', db.highlights, async () => {
                    for (const key of selectedKeys) {
                      const existing = await db.highlights.where('ref').equals(key).first();
                      if (existing) await db.highlights.update(existing.id, { color: choice.color, updatedAt: Date.now() });
                      else await db.highlights.add({ id: uid(), ref: key, color: choice.color, createdAt: Date.now(), updatedAt: Date.now() });
                    }
                  });
                  setHighlightPicker(false);
                }}>{applied && <span className="wellsgem-highlight-cancel" aria-hidden="true">×</span>}</button>;
              })}
            </div>}
          </div>}
        </div>;
      })}</div>}
      {p && <div><button className="btn primary big" onClick={() => { player.setMode({ silence: false }); player.play([{ key: k, title: p.title, text: p.text }]); nav.go({ t: 'player' }); }}><PlayGlyph />Listen</button></div>}
      <ActionIconRow label="Passage actions" actions={[
        { key: 'bookmark', label: marked ? 'Remove bookmark' : 'Bookmark', caption: 'Bookmark', icon: <Icon n="mark" s={22} fill={!!marked} />, pressed: !!marked, active: !!marked, onClick: async () => { if (marked) { await forgetBookmarks([k]); await db.bookmarks.where('ref').equals(k).delete(); } else { await db.bookmarks.add({ id: uid(), ref: k, createdAt: Date.now() }); await award('save_passage', k); } } },
        { key: 'add', label: 'Add to well', caption: 'Add', icon: <Icon n="plus" s={22} />, onClick: () => nav.save([k]) },
        ...(p ? [{ key: 'memorize', label: 'Memorize', caption: 'Memorize', icon: <Icon n="brain" s={22} />, onClick: () => nav.go({ t: 'memorize', key: k }) }] : []),
        { key: 'context', label: ctx ? 'Hide context' : 'Context', caption: 'Context', icon: <Icon n="layers" s={22} />, pressed: !!ctx, active: !!ctx, onClick: async () => setCtx(ctx ? null : await loadChapter(k)) },
        { key: 'compare', label: 'Compare translations', caption: 'Compare', icon: <Icon n="compare" s={22} />, onClick: async () => { if (!hasFeature(plan, 'translation_compare')) { setCmpLocked(true); return; } const ids = await enabledTranslations(); setCmp(await Promise.all(ids.map(async (id) => ({ info: infoOf(id), p: await loadPassage(k, id) })))); } },
        { key: 'related', label: 'Related passages', caption: 'Related', icon: <Icon n="link" s={22} />, onClick: () => setRelated(true) },
        { key: 'delete', label: 'Remove passage from this well', caption: 'Delete', icon: <Trash2 size={22} />, onClick: async () => { const item = wellItem?.id ? wellItem : (wellId ? await db.items.where('wellId').equals(wellId).filter((i) => i.ref === k).first() : undefined); if (!item?.id) { nav.toast(wellId ? 'This is a starter well — save it as your well first, then you can delete passages.' : 'Open this passage from one of your wells to delete it from that well.'); return; } if (await askConfirm('Remove this passage from this well?')) { await removeItem(item.id); nav.back(); } } },
        { key: 'original', label: 'Original languages', caption: 'Original', icon: <Icon n="languages" s={22} />, onClick: () => setOrig(true) },
      ] as ActionIcon[]} />
      <VoiceLine />
      {ctx && <div className="sec"><div className="label">Whole chapter · {ctx.title}</div><p className="read" style={{ fontSize: 18, marginTop: 6 }}>{ctx.verses.map((v) => <span key={v.n}><sup>{v.n}</sup>{v.text} </span>)}</p></div>}
      <div className="sec"><div className="row between"><span className="b">Reflect</span><span className="sm tx">{prompts?.label ?? 'Editorial prompt'}</span></div>{(prompts?.list ?? list).map((x) => <p key={x} className="serif" style={{ fontSize: 19, margin: '8px 0' }}>{x}</p>)}{api.apiUrl && <button className="btn" onClick={() => void ai()}>Suggest prompts with AI</button>}</div>
      <div className={`sec wellsgem-reflection${writingReflection ? ' is-writing' : ''}`}><div className="row between"><div className="b">Reflect</div><span className="sm tx">Private to you</span></div>{notes.map((n) => <p key={n.id} className="serif" style={{ fontSize: 18, margin: '8px 0' }}>{n.body}</p>)}{!writingReflection ? <button className="btn" style={{ marginTop: 8 }} onClick={() => setWritingReflection(true)}>Write a reflection</button> : <><textarea ref={noteRef} className="ta wells-rise-in" aria-label="Write a reflection" placeholder="What would you like to carry from this passage?" value={note} onChange={(e) => setNote(e.target.value)} /><FolderTags value={folder} onChange={setFolder} /><div className="row" style={{ marginTop: 8, flexWrap: 'wrap' }}><button className="btn primary" disabled={!note.trim()} onClick={async () => { const now = Date.now(); const noteId = uid(); await db.notes.add({ id: noteId, ref: k, body: note.trim(), createdAt: now, updatedAt: now }); notesChanged(); await fileNote(noteId, folder); setNote(''); setWritingReflection(false); await award('write_note', k); }}>Save note</button><button className="btn" disabled={!note.trim() || cloudBusy || !ref || !p} onClick={() => void saveCloudEntry()}>{cloudBusy ? 'Saving…' : 'Save to my Scripture entries'}</button></div><p className="sm mut">Your notes go with you: sign in on any of your devices to find them. They are stored encrypted and work offline. Scripture entries are saved to your signed-in account and sync across devices.</p></>}{cloudReady && cloudEntries.length > 0 && <div style={{ marginTop: 16 }}><div className="b">Your saved Scripture entries</div>{cloudEntries.map((entry) => <div key={entry.id} className="sec"><p className="sm mut">Verses {entry.verse_start}{entry.verse_end !== entry.verse_start ? `–${entry.verse_end}` : ''}</p><p className="read">{entry.verse_text}</p>{entry.note && <p className="serif">{entry.note}</p>}<button className="link-btn" onClick={() => void removeCloudEntry(entry.id)}>Delete saved entry</button></div>)}</div>}</div>
      <p className="sm mut" style={{ marginTop: 16 }}>{tr.notice}</p>
      {cmp && <CompareSheet items={cmp} onClose={() => setCmp(null)} />}
      {orig && <OriginalSheet k={studyKey} locked={!hasFeature(plan, 'interlinear')} onClose={() => setOrig(false)} />}
      {related && <RelatedSheet k={studyKey} locked={!hasFeature(plan, 'cross_ref_graph')} onClose={() => setRelated(false)} />}
      {cmpLocked && <Sheet label="Compare translations" onClose={() => setCmpLocked(false)}><h2>Compare translations</h2><p className="mut">Reading translations side by side is included with Plus. On the Free plan you read one translation at a time, and you can switch it in Profile.</p><button className="btn primary big" onClick={() => { setCmpLocked(false); openPlans(); }}>See plans</button></Sheet>}
    </div>
  );
}
/** Plus: the same passage in any number of enabled translations, lined up verse by verse. Each keeps its own wording and license. */
function CompareSheet({ items, onClose }: { items: Array<{ info: TranslationInfo; p: Passage | null }>; onClose: () => void }) {
  const current = useTranslation();
  const [pick, setPick] = useState<string[]>(() => [current.id, ...items.map((i) => i.info.id).filter((id) => id !== current.id)]);
  const shown = items.filter((i) => pick.includes(i.info.id));
  const table = alignVerses(shown.map(({ info, p }) => ({ id: info.id, abbreviation: info.abbreviation, name: info.name, verses: p?.verses ?? null })));
  const toggle = (id: string) => setPick((cur) => (cur.includes(id) ? (cur.length > 1 ? cur.filter((x) => x !== id) : cur) : [...cur, id]));
  const missing = table.columns.filter((c) => !c.available);
  return (
    <Sheet label="Compare translations" onClose={onClose}>
      <h2>Compare translations</h2>
      {items.length < 2 ? <p className="mut" role="status">Only {items[0]?.info.name ?? 'one translation'} is switched on, so there is nothing to put beside it yet. More translations appear here once they are loaded (Owner setup in Profile).</p> : (
        <>
          <div className="pills" role="group" aria-label="Translations to compare">{items.map(({ info }) => <button key={info.id} type="button" className="pill" aria-pressed={pick.includes(info.id)} title={info.name} onClick={() => toggle(info.id)}>{info.abbreviation}</button>)}</div>
          <div className="cmp-stack">
            {table.columns.map((column, columnIndex) => (
              <section className="cmp-translation" key={column.id}>
                <h3 className="cmp-translation-title">{column.name} <span className="sm mut">({column.abbreviation})</span></h3>
                {!column.available ? <p className="sm mut">This translation is not available on this device yet.</p> : (
                  <div className="cmp-verses">
                    {table.rows.map((row) => (
                      <p className="cmp-verse" key={row.n}><sup>{row.n}</sup> {row.cells[columnIndex] ?? <span className="mut">Not available</span>}</p>
                    ))}
                  </div>
                )}
              </section>
            ))}
          </div>
          {missing.length > 0 && <p className="sm mut" role="status">{missing.map((m) => m.name).join(', ')} {missing.length === 1 ? 'is' : 'are'} not on this device yet. Choose {missing.length === 1 ? 'it' : 'one'} in Profile and connect once to save it.</p>}
        </>
      )}
      <p className="sm mut">Each translation keeps its own wording and its own license.</p>
    </Sheet>
  );
}
/** Pro: the Hebrew (Old Testament) or Greek (New Testament) words behind the passage, with a pronunciation, a short English meaning and the Strong's number. */
function OriginalSheet({ k, locked, onClose }: { k: string; locked: boolean; onClose: () => void }) {
  const [data, setData] = useState<{ credit: string; lexiconCredit: string; truncated: boolean; verses: Array<{ n: number; lang: 'he' | 'gr'; words: Array<[string, string, string, string]> }>; lexicon: Record<string, { strongs: string; lang: 'he' | 'gr'; gloss: string; definition: string }> } | null>(null);
  const [err, setErr] = useState('');
  const [selectedStrong, setSelectedStrong] = useState<string | null>(null);
  const [selectedWord, setSelectedWord] = useState<{ word: string; translit: string; gloss: string; lang: 'he' | 'gr' } | null>(null);
  const [occurrences, setOccurrences] = useState<{ items: Array<{ ref: string; label: string }>; truncated: boolean } | null>(null);
  const [occurrenceError, setOccurrenceError] = useState('');
  const nav = useNav();
  useEffect(() => {
    setData(null); setErr(''); setSelectedStrong(null); setSelectedWord(null); setOccurrences(null); setOccurrenceError('');
    if (!locked) api.apiGet<NonNullable<typeof data>>(`/v1/tapestry/original?ref=${encodeURIComponent(k)}`).then(setData).catch((e) => setErr(e instanceof Error ? e.message : 'Could not load the original words.'));
  }, [k, locked]);
  useEffect(() => {
    setOccurrences(null); setOccurrenceError('');
    if (!selectedStrong || locked) return;
    let live = true;
    void api.apiGet<{ items: Array<{ ref: string; label: string }>; truncated: boolean }>(`/v1/tapestry/word-occurrences?strongs=${encodeURIComponent(selectedStrong)}`)
      .then((result) => { if (live) setOccurrences(result); })
      .catch((e) => { if (live) setOccurrenceError(e instanceof Error ? e.message : 'Could not load occurrences.'); });
    return () => { live = false; };
  }, [selectedStrong, locked]);
  return (
    <Sheet label="Original language" onClose={onClose}>
      <h2>Original language</h2>
      {locked ? (
        <>
          <p className="mut">See the Hebrew or Greek words behind each verse, with how they sound, a short meaning and the Strong's number. Included with Pro.</p>
          {!consumptionOnly() && <button className="btn primary big" onClick={() => { onClose(); openPlans(); }}>See plans</button>}
        </>
      ) : err ? <p role="alert" className="up-error">{err}</p>
        : !data ? <p className="mut">Looking…</p>
        : data.verses.length === 0 ? <p className="mut">No original-language words were found for this passage.</p>
        : (
          <>
            {data.verses.map((v) => (
              <div key={v.n} className="orig-verse" dir={v.lang === 'he' ? 'rtl' : 'ltr'}>
                <span className="orig-n" dir="ltr">{v.n}</span>
                {v.words.map((w, i) => (
                  <button key={i} type="button" className="orig-w" dir="auto"
                    aria-label={`Study ${w[0]}, ${w[2]}, Strong's ${w[3] || 'number unavailable'}`}
                    aria-pressed={selectedStrong === w[3] && !!w[3]}
                    disabled={!w[3]}
                    onClick={() => { setSelectedStrong(w[3] || null); setSelectedWord({ word: w[0], translit: w[1], gloss: w[2], lang: v.lang }); }}
                    style={{ border: 0, background: 'transparent', color: 'inherit', font: 'inherit', textAlign: 'inherit', cursor: w[3] ? 'pointer' : 'default' }}>
                    <div className="orig-o" lang={v.lang === 'he' ? 'he' : 'el'}>{w[0]}</div>
                    <div className="orig-t" dir="ltr">{w[1]}</div>
                    <div className="orig-g" dir="ltr">{w[2]}</div>
                    <div className="orig-s" dir="ltr">{w[3]}</div>
                  </button>
                ))}
              </div>
            ))}
            {selectedStrong && (
              <section className="sec" aria-live="polite" aria-label="Word study">
                <div className="row between">
                  <strong>{selectedWord?.word ?? selectedStrong}</strong>
                  <button type="button" className="link-btn" onClick={() => setSelectedStrong(null)}>Close</button>
                </div>
                {selectedWord && <p className="sm mut" style={{ marginTop: 4 }}>{selectedWord.lang === 'he' ? 'Hebrew' : 'Greek'} · {selectedWord.translit || 'Pronunciation unavailable'} · Strong’s {selectedStrong}</p>}
                {data.lexicon[selectedStrong] ? (
                  <>
                    <p className="b" style={{ marginTop: 8 }}>{data.lexicon[selectedStrong].gloss}</p>
                    <p className="sm" style={{ marginTop: 6 }}>{data.lexicon[selectedStrong].definition || 'No extended definition is available for this entry.'}</p>
                  </>
                ) : <p className="sm mut" style={{ marginTop: 8 }}>The Strong's number is present, but its lexicon entry has not been imported yet.</p>}
                <div style={{ marginTop: 12 }}><div className="b">Occurrences elsewhere in Scripture</div>{occurrenceError ? <p className="sm mut" role="status">{occurrenceError}</p> : !occurrences ? <p className="sm mut">Finding other occurrences…</p> : occurrences.items.length === 0 ? <p className="sm mut">No occurrence index is available for this entry yet.</p> : <div className="pills" style={{ marginTop: 8 }}>{occurrences.items.map((item) => <button key={item.ref} type="button" className="pill" onClick={() => { onClose(); nav.go({ t: 'passage', key: item.ref }); }}>{item.label}</button>)}</div>}{occurrences?.truncated && <p className="sm mut">Showing the first 100 references.</p>}</div>
              </section>
            )}
            {data.truncated && <p className="sm mut">Showing the first 60 verses. Open a smaller passage to see the rest.</p>}
            <p className="sm mut">Tap a word to open its Strong's lexicon entry. Short meanings are word-by-word helps, not full definitions. {data.lexiconCredit} {data.credit}</p>
          </>
        )}
    </Sheet>
  );
}

/** Pro: other passages that speak to the one you are reading, from the OpenBible.info cross-references. */
function RelatedSheet({ k, locked, onClose }: { k: string; locked: boolean; onClose: () => void }) {
  const nav = useNav();
  const [data, setData] = useState<{ credit: string; items: Array<{ ref: string; label: string; votes: number }> } | null>(null); const [err, setErr] = useState('');
  useEffect(() => { if (!locked) api.apiGet<NonNullable<typeof data>>(`/v1/tapestry/cross-refs?ref=${encodeURIComponent(k)}`).then(setData).catch((e) => setErr(e instanceof Error ? e.message : 'Could not load related passages.')); }, [k, locked]);
  return (
    <Sheet label="Related passages" onClose={onClose}>
      <h2>Related passages</h2>
      {locked ? (
        <>
          <p className="mut">See other passages that speak to this one. Included with Pro.</p>
          {!consumptionOnly() && <button className="btn primary big" onClick={() => { onClose(); openPlans(); }}>See plans</button>}
        </>
      ) : err ? <p role="alert" className="up-error">{err}</p>
        : !data ? <p className="mut">Looking…</p>
        : data.items.length === 0 ? <p className="mut">No related passages were found for this one.</p>
        : (
          <>
            <ul className="guide-q" style={{ listStyle: 'none', paddingLeft: 0 }}>{data.items.map((i) => <li key={i.ref}><button className="btn" style={{ width: '100%', justifyContent: 'flex-start' }} onClick={() => { onClose(); nav.go({ t: 'passage', key: i.ref }); }}>{i.label}</button></li>)}</ul>
            <p className="sm mut">{data.credit}</p>
          </>
        )}
    </Sheet>
  );
}
export function Memorize({ k }: { k: string }) {
  const plan = usePlan(); const pro = hasFeature(plan, 'recall_scheduling');
  const nav = useNav(); const [p, setP] = useState<Passage | null>(null); const [level, setLevel] = useState(0); const [show, setShow] = useState(false); const memo = useLiveQuery(() => db.memo.get(k), [k], undefined);
  useEffect(() => { void loadPassage(k).then(setP); }, [k]);
  // Plus: a guided audio loop. It reads the passage, pauses for you to say it, and hides more words each round.
  const canLoop = hasFeature(plan, 'memorize_loops');
  const [loop, setLoop] = useState<{ step: number; of: number; label: string } | null>(null); const loopToken = useRef(0);
  useEffect(() => () => { loopToken.current += 1; stopSpeaking(); }, []);
  const stopLoop = () => { loopToken.current += 1; stopSpeaking(); setLoop(null); };
  const runLoop = async () => {
    if (!p) return;
    const my = ++loopToken.current; const rate = player.get().rate; const steps = loopPlan(p.text, { rate });
    setShow(false);
    for (let i = 0; i < steps.length; i++) {
      if (my !== loopToken.current) return;
      const s = steps[i];
      setLevel(s.level); setLoop({ step: i + 1, of: steps.length, label: s.label });
      if (s.kind === 'speak') await speakAloud(p.text, rate, s.ms); else await wait(s.ms);
    }
    if (my === loopToken.current) { setLoop(null); setLevel(0); nav.toast('Loop finished. Rate how it went below.'); }
  };
  const rate = async (c: 1 | 2 | 3 | 4 | 5) => {
    if (pro) {
      // Pro: the gap grows each time you recall it well and resets when you do not.
      const r = scheduleRecall(memo ?? undefined, c);
      await db.memo.put({ ref: k, level, confidence: c, reviewAt: r.reviewAt, ease: r.ease, intervalDays: r.intervalDays, reps: r.reps, lapses: r.lapses, updatedAt: Date.now() });
      nav.toast(`Review on ${new Date(r.reviewAt).toLocaleDateString()} (in ${r.intervalDays} ${r.intervalDays === 1 ? 'day' : 'days'})`);
      return;
    }
    const at = nextReview(c); await db.memo.put({ ref: k, level, confidence: c, reviewAt: at, updatedAt: Date.now() }); nav.toast(`Review on ${new Date(at).toLocaleDateString()}`);
  };
  const toks: Token[] = p ? hideWords(p.text, show ? 0 : level) : [];
  return (
    <div className="screen">
      <button className="icon-btn plain" aria-label="Back" onClick={nav.back} style={{ marginLeft: -10 }}><Icon n="left" /></button>
      <h1 className="h1" style={{ fontSize: 30, marginTop: 4 }}>Memorize</h1><p className="mut">{p?.title}</p>
      {memo && <p className="sm mut">Last practised with confidence {memo.confidence} of 5. Review {new Date(memo.reviewAt).toLocaleDateString()}.</p>}
      <p className="read" style={{ marginTop: 18 }} aria-live="polite">{toks.map((t, i) => t.hidden ? <span key={i} className="hide" aria-label="hidden word">{t.text}</span> : <span key={i}>{t.text}</span>)}</p>
      <ActionIconRow label="Memorize actions" actions={[
        ...(p ? [{ key: 'hear', label: 'Hear it', caption: 'Hear', primary: true, icon: <PlayGlyph s={22} />, onClick: () => { player.setMode({ silence: false }); player.play([{ key: k, title: p.title, text: p.text }]); } }] : []),
        { key: 'hide', label: 'Hide more words', caption: 'Hide', icon: <Icon n="eye-off" s={22} />, disabled: level >= 4, onClick: () => { setShow(false); setLevel(level + 1); } },
        { key: 'show', label: 'Show some words', caption: 'Show', icon: <Icon n="eye" s={22} />, disabled: level === 0, onClick: () => { setShow(false); setLevel(level - 1); } },
        { key: 'reveal', label: show ? 'Hide again' : 'Reveal', caption: show ? 'Hide' : 'Reveal', icon: <Icon n={show ? 'eye-off' : 'eye'} s={22} />, pressed: show, active: show, onClick: () => setShow(!show) },
        ...(p && canLoop ? [{ key: 'loop', label: loop ? 'Stop loop' : 'Guided loop', caption: 'Loop', icon: <Icon n="repeat" s={22} />, pressed: !!loop, active: !!loop, onClick: () => { if (loop) stopLoop(); else void runLoop(); } }] : []),
      ] as ActionIcon[]} />
      <p className="sm mut">Level {level} of 4. Say the passage aloud, then reveal it and rate how it went.</p>{loop && <p role="status" className="b" style={{ marginTop: 8 }}>Step {loop.step} of {loop.of}: {loop.label}</p>}{!canLoop && <UpgradeNote>A guided audio loop reads the passage, pauses for you to say it, then hides more words each round. Included with Plus.</UpgradeNote>}
      {p && <MemoryGames text={p.text} refKey={k} onRate={(c) => void rate(c)} />}
      <div className="sec"><div className="b">How well did you recall it?</div><div className="pills" style={{ marginTop: 10 }}>{([1, 2, 3, 4, 5] as const).map((c) => <button key={c} className="pill" onClick={() => void rate(c)}>{c}</button>)}</div><p className="sm mut" style={{ marginTop: 8 }}>1 = barely, 5 = word for word. A higher number means a longer wait before the next review.</p>{!pro && <UpgradeNote>Pro adapts the wait to how well you remember each passage, and lists what is ready to recall each day.</UpgradeNote>}</div>
    </div>
  );
}
