import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { BookOpen, BookOpenCheck, Bookmark, BrainCircuit, Check, FolderPlus, Layers, LayoutGrid, Library, List, List as ListIcon, ListPlus, MoreHorizontal, Pause, Play, Plus, Search, Share2, Sparkles, Trash2, X } from 'lucide-react';
import { useBackLayer, Select } from '@wells/ui';
import { addTag, chapterAtFraction, makeShareLink, removeTag, tagCounts, wellsForTag } from '@wells/core';
import { checkUsage, hasFeature } from '@wells/billing/src/plans.ts';
import { db, deleteDocument, queueSync, uid, type DocRecord, type ProgressRecord } from '../db';
import { formatDuration, player, usePlayer, usePlan, useSetting, type HomeLayout } from '../hooks';
import { Sheet } from '../components/Sheet';
import { DocCover } from '../components/DocCover';
import { ShelfIllustration } from '../components/ShelfIllustration';
import { sharedTransitionName } from '@wells/ui';
import { UpgradeNote } from '../components/UpgradeNote';
import { useLongPress } from '../components/longPress';
import { FitText } from '../components/FitText';
import { QueueCard, RecoveryCard } from '../components/HomeCards';
import { HelpSheet, type HelpAction } from '../components/HelpSheet';
import { queueAdd, queueAddMany, queuePlayNext } from '../queue';
import { ChooseWellSheet, addDocsToWell } from '../components/WellSheets';
import { ensureSampleDocument, removeSampleDocument } from '../sample';
import { useUser } from '../auth';

// These two arrive in their own chunks so the first paint of the library does not carry the research UI or the review deck.
const DueCard = lazy(() => import('./Review').then((m) => ({ default: m.DueCard })));
const ResearchHomeSection = lazy(() => import('./ResearchWorkspace').then((m) => ({ default: m.ResearchHomeSection })));
/** A quiet card-shaped placeholder while a lazily loaded section arrives. It reserves its slot's height, so nothing jumps. */
function SectionLoading({ tall }: { tall?: boolean }) { return <div className={`view-loading section-loading${tall ? ' tall' : ''}`} role="status" aria-label="Loading" />; }


export function useLibrary() {
  // Reads the library in list order straight from the sortAt index (see db.ts v6): no full-table scan and no
  // in-memory sort of every record, and progress rows are fetched only for the documents returned.
  return useLiveQuery(async () => {
    const docs = await db.docs.orderBy('sortAt').reverse().filter((doc) => !doc.ephemeral).toArray();
    const rows = (await db.progress.bulkGet(docs.map((d) => d.id))).filter((p): p is ProgressRecord => !!p);
    const pm = new Map(rows.map((p) => [p.docId, p]));
    return docs.map((d) => ({ doc: d, progress: pm.get(d.id) }));
  }, [], []);
}

/** How many documents the home screen reads at a time from the index, instead of loading the whole library. */
export const LIBRARY_PAGE = 30;

/** The home screen's paged library feed. One page is read from the sortAt index; "Show more" brings in the next one. */
export function useLibraryFeed(pageSize = LIBRARY_PAGE) {
  const [pages, setPages] = useState(1);
  const items = useLiveQuery(async () => {
    const docs = await db.docs.orderBy('sortAt').reverse().filter((doc) => !doc.ephemeral).limit(pages * pageSize).toArray();
    const rows = (await db.progress.bulkGet(docs.map((d) => d.id))).filter((p): p is ProgressRecord => !!p);
    const pm = new Map(rows.map((p) => [p.docId, p]));
    return docs.map((d) => ({ doc: d, progress: pm.get(d.id) }));
  }, [pages], []);
  // A cheap index count (no records loaded), so the feed knows when more pages exist and the count chip stays exact.
  const total = useLiveQuery(async () => {
    const [all, samples] = await Promise.all([db.docs.count(), db.docs.where('id').startsWith('sample-').count()]);
    return all - samples;
  }, [], null);
  const hasMore = items.length >= pages * pageSize;
  return { items, total, hasMore, loadMore: () => setPages((p) => p + 1) };
}

/** The book to resume: asked of the small progress table first, so it is found without loading the whole library.
 *  `null` while the query is still answering (the hero keeps its placeholder), `undefined` when answered with nothing to resume. */
export function useResume() {
  return useLiveQuery(async () => {
    const candidates = await db.progress.filter((p) => !p.completed && p.index > 0).toArray();
    if (!candidates.length) return undefined;
    const docs = (await db.docs.bulkGet(candidates.map((p) => p.docId))).filter((d): d is DocRecord => !!d && !d.ephemeral);
    if (!docs.length) return undefined;
    const pm = new Map(candidates.map((p) => [p.docId, p]));
    return docs
      .map((d) => ({ doc: d, progress: pm.get(d.id)! }))
      .sort((a, b) => (b.doc.lastPlayedAt ?? b.doc.createdAt) - (a.doc.lastPlayedAt ?? a.doc.createdAt))[0];
  }, [], null);
}

/** A quiet placeholder in the hero's shape. It is shown while the resume query answers, so the space the hero will
 *  occupy is reserved from the first frame and the section never pops in late (spec §6.1: calm entry). */
function HeroSkeleton() {
  return <section className="hero hero-skeleton" aria-hidden="true">
    <span className="hero-skeleton-cover" />
    <div className="hero-body">
      <span className="hero-skeleton-line w-30" />
      <span className="hero-skeleton-line w-80" />
      <span className="hero-skeleton-line w-60" />
      <span className="hero-skeleton-segs">{Array.from({ length: 8 }, (_, i) => <span key={i} />)}</span>
      <span className="hero-skeleton-line w-40" />
      <span className="hero-skeleton-actions"><span className="hero-skeleton-pill" /><span className="hero-skeleton-line w-20" /></span>
    </div>
  </section>;
}

export function progressFraction(d: DocRecord, p?: { index: number; total: number; completed: boolean }): number {
  if (!p) return 0;
  if (p.completed) return 1;
  return p.total > 1 ? p.index / (p.total - 1) : 0;
}

export function DocCard({ doc, progress, onOpen, onMenu }: { doc: DocRecord; progress?: { index: number; total: number; completed: boolean }; onOpen: () => void; onMenu?: () => void }) {
  const f = progressFraction(doc, progress);
  return (
    <div className="doc-card">
      <button className="doc-main" onClick={onOpen}>
        <span className="doc-type" aria-hidden>{doc.sourceType.toUpperCase().slice(0, 4)}</span>
        <span className="doc-text">
          <span className="doc-title">{doc.title}</span>
          <span className="doc-meta">{[doc.author, formatDuration(doc.durationMin * 60), progress?.completed ? 'Finished' : f > 0 ? `${Math.round(f * 100)}% listened` : null].filter(Boolean).join(' · ')}</span>
          <span className="bar" aria-hidden><span style={{ width: `${f * 100}%` }} /></span>
        </span>
      </button>
      {onMenu && <button className="icon-btn" onClick={onMenu} aria-label={`Options for ${doc.title}`}><MoreHorizontal size={20} /></button>}
    </div>
  );
}

/** Plus: a few short labels on a document, used to filter the library and in search (tag:history). */
function TagEditor({ docId, tags, suggestions }: { docId: string; tags: string[]; suggestions: string[] }) {
  const [text, setText] = useState('');
  const [note, setNote] = useState('');
  const save = async (next: string[]) => {
    // Tags are not part of the document's text, so the index and the audio are left alone (updatedAt is not touched).
    await db.docs.update(docId, { tags: next });
    await queueSync('documents', docId);
    // A new tag also puts the book in any well named after it: the tag "kenyon" fills a well called "E. W. Kenyon".
    const fresh = next.filter((t) => !tags.includes(t));
    if (!fresh.length) return;
    const wells = await db.wells.filter((w) => w.kind !== 'smart').toArray();
    const added: string[] = [];
    for (const t of fresh) for (const w of wellsForTag(t, wells)) if ((await addDocsToWell(w.id, [docId])) > 0 && !added.includes(w.name)) added.push(w.name);
    setNote(added.length ? `Also added to ${added.join(', ')}.` : '');
  };
  const add = async () => { const next = addTag(tags, text); setText(''); if (next.length !== tags.length) await save(next); };
  const options = suggestions.filter((s) => !tags.includes(s) && s.startsWith(text.trim().toLowerCase().replace(/^#/, ''))).slice(0, 6);
  return (
    <div className="stack">
      {tags.length > 0 && <ul className="tag-list" aria-label="Tags on this document">{tags.map((t) => <li key={t} className="tag-chip"><span>{t}</span><button type="button" aria-label={`Remove tag ${t}`} onClick={() => void save(removeTag(tags, t))}><X size={14} aria-hidden /></button></li>)}</ul>}
      <div className="row-end">
        <input className="text-input grow" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void add(); } }} placeholder="Add a tag, like history or an author’s name" aria-label="New tag" maxLength={30} />
        <button type="button" className="btn" disabled={!text.trim() || tags.length >= 12} onClick={() => void add()}>Add</button>
      </div>
      {note && <p className="hint" role="status">{note}</p>}
      {tags.length >= 12 && <p className="hint">A document can have up to 12 tags.</p>}
      {options.length > 0 && <ul className="tag-list" aria-label="Tags you already use">{options.map((t) => <li key={t}><button type="button" className="tag-chip suggest" onClick={() => void save(addTag(tags, t))}>+ {t}</button></li>)}</ul>}
    </div>
  );
}

/** Plus: share a web article as a link. The link carries only the article's address, so a friend adds it to their own library. */
function ShareBox({ title, sourceUrl }: { title: string; sourceUrl?: string }) {
  const [note, setNote] = useState('');
  if (!sourceUrl) return <p className="hint">Only articles added from a web link can be shared. Your own files and notes stay private.</p>;
  const share = async () => {
    const link = makeShareLink(location.origin, sourceUrl);
    if (!link) { setNote('That address cannot be shared.'); return; }
    try {
      if (navigator.share) { await navigator.share({ title, text: `${title}: listen to it in earshelf`, url: link }); return; }
      await navigator.clipboard.writeText(link);
      setNote('Link copied. Paste it into a message.');
    } catch (e) { if (!(e instanceof DOMException && e.name === 'AbortError')) setNote('Could not share. Copy the address from your browser instead.'); }
  };
  return (
    <div className="stack">
      <button type="button" className="btn" onClick={() => void share()}><Share2 size={16} aria-hidden /> Share link</button>
      <p className="hint" role="status">{note || 'Your friend opens the link and adds the article to their own library. Nothing is uploaded.'}</p>
    </div>
  );
}

export function WellPicker({ docId, onClose, tagSuggestions = [], onHelp }: { docId: string; onClose: () => void; tagSuggestions?: string[]; onHelp?: (docId: string) => void }) {
  const plan = usePlan();
  const wells = useLiveQuery(() => db.wells.filter((w) => w.kind !== 'smart').toArray(), [], []);
  const items = useLiveQuery(() => db.wellItems.where('docId').equals(docId).toArray(), [docId], []);
  const doc = useLiveQuery(() => db.docs.get(docId), [docId]);
  const [confirm, setConfirm] = useState(false);
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [saved, setSaved] = useState(false);
  const touched = useRef(false); // once the person has typed, a late-arriving document must not overwrite it
  useEffect(() => { if (doc && !touched.current) { setTitle(doc.title); setAuthor(doc.author ?? ''); } }, [doc?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = async (wellId: string) => {
    const existing = items.find((i) => i.wellId === wellId);
    if (existing) await db.wellItems.delete(existing.id);
    else await db.wellItems.add({ id: uid(), wellId, docId, position: Date.now() });
  };
  const changed = !!doc && (title.trim() !== doc.title || (author.trim() || undefined) !== doc.author);
  const saveDetails = async () => {
    const t = title.trim();
    if (!doc || !t) return;
    const a = author.trim() || undefined;
    await db.docs.update(docId, { title: t, author: a, parsed: { ...doc.parsed, title: t, author: a }, updatedAt: Date.now() });
    await queueSync('documents', docId);
    setSaved(true);
  };
  return (
    <Sheet onClose={onClose} label="Document options">
        <header className="sheet-head"><h2>{doc?.title}</h2><button className="icon-btn" onClick={onClose} aria-label="Close"><X size={22} /></button></header>
        <h3 className="sub">Listening</h3>
        <div className="row-end start">
          <button className="btn" onClick={() => { void queueAdd(docId); onClose(); }}><ListPlus size={16} aria-hidden /> Add to queue</button>
          <button className="btn" onClick={() => { void queuePlayNext(docId); onClose(); }}>Play next</button>
          {onHelp && <button className="btn" onClick={() => onHelp(docId)}>Help me understand</button>}
        </div>
        <h3 className="sub">Details</h3>
        <div className="stack">
          <label className="field">Title
            <input className="text-input" value={title} onChange={(e) => { touched.current = true; setTitle(e.target.value); setSaved(false); }} placeholder="Give it a title" />
          </label>
          <label className="field">Author
            <input className="text-input" value={author} onChange={(e) => { touched.current = true; setAuthor(e.target.value); setSaved(false); }} placeholder="Optional" />
          </label>
          <div className="row-end">
            {saved && !changed && <span className="hint grow" role="status">Saved</span>}
            <button className="btn primary" disabled={!changed || !title.trim()} onClick={() => void saveDetails()}>Save details</button>
          </div>
        </div>
        <h3 className="sub">Tags</h3>
        {hasFeature(plan, 'tags_search') ? <TagEditor docId={docId} tags={doc?.tags ?? []} suggestions={tagSuggestions} /> : <UpgradeNote>Tags to organise your library are included with Plus.</UpgradeNote>}
        <h3 className="sub">Share</h3>
        {hasFeature(plan, 'link_sharing') ? <ShareBox title={doc?.title ?? ''} sourceUrl={doc?.sourceUrl} /> : <UpgradeNote>Sharing a link to an article is included with Plus.</UpgradeNote>}
        <h3 className="sub">Wells</h3>
        <ul className="check-list">
          {wells.map((w) => (
            <li key={w.id}><label><input type="checkbox" checked={items.some((i) => i.wellId === w.id)} onChange={() => void toggle(w.id)} /> {w.name}</label></li>
          ))}
        </ul>
        {!confirm ? (
          <button className="btn danger" onClick={() => setConfirm(true)}><Trash2 size={16} /> Delete document</button>
        ) : (
          <div className="error-box"><p>Delete this document, its notes, highlights and progress from this device?</p>
            <div className="row-end"><button className="btn" onClick={() => setConfirm(false)}>Keep it</button><button className="btn danger" onClick={() => void deleteDocument(docId).then(onClose)}>Delete</button></div></div>
        )}
    </Sheet>
  );
}

type LibItem = ReturnType<typeof useLibrary>[number];
const pad2 = (n: number) => String(n).padStart(2, '0');
const minutesLeft = (sec: number) => Math.max(1, Math.round(sec / 60));
/** "3 h 01 min", or "42 min" under an hour. */
const leftWords = (sec: number) => { const tm = minutesLeft(sec); return tm >= 60 ? `${Math.floor(tm / 60)} h ${pad2(tm % 60)} min` : `${tm} min`; };
const typeKey = (t: DocRecord['sourceType']) => (t === 'pdf' || t === 'docx' || t === 'epub' ? t : 'other');
const typeLabel = (t: DocRecord['sourceType']) => ({ pdf: 'PDF', docx: 'DOCX', epub: 'EPUB', md: 'Notes', txt: 'Text', html: 'Page', image: 'Scan', url: 'Article', paste: 'Pasted' }[t]);
// The library's entrance animation plays once per app session, not on every return to the Home tab
// (spec §6.1: only intentional motion; re-running stagger animations on each tab switch reads as jumpiness).
let libraryEntrancePlayed = false;

/** The short line under a cover or in a row: how long it is, how much is left, or that it is finished. */
function status(doc: DocRecord, progress: LibItem['progress']): string {
  const f = progressFraction(doc, progress);
  if (progress?.completed) return 'Finished';
  if (f > 0) return `${formatDuration(doc.durationMin * 60 * (1 - f))} left`;
  return formatDuration(doc.durationMin * 60);
}

const LAYOUTS: Array<{ id: HomeLayout; label: string; Icon: typeof Library }> = [
  { id: 'shelf', label: 'Shelf view', Icon: Library },
  { id: 'grid', label: 'Grid view', Icon: LayoutGrid },
  { id: 'list', label: 'List view', Icon: ListIcon },
];

/** Pick up where you left off. One look for every theme: chapter, big title, progress by chapter, time left, Resume. */
function Hero({ item, starting, onResume, onRead }: { item: LibItem; starting: boolean; onResume: () => void; onRead: () => void }) {
  const { doc, progress } = item;
  const playback = usePlayer();
  const active = playback.documentId === doc.id;
  const playing = active && playback.status === 'playing';
  const loading = active && playback.status === 'loading';
  const f = progressFraction(doc, progress);
  const left = active && playback.length ? playback.remainingSeconds : doc.durationMin * 60 * (1 - f);
  const chapter = useMemo(() => chapterAtFraction(doc.parsed, f), [doc.parsed, f]);
  const segments = Math.min(14, Math.max(4, chapter?.total ?? 10));
  return (
    <section className="hero" aria-label="Continue listening">
      <span className="hero-cover" aria-hidden><DocCover doc={doc} /></span>
      <div className="hero-body">
        <p className="eyebrow">{chapter && chapter.total > 1 ? `Chapter ${chapter.index} of ${chapter.total}` : typeLabel(doc.sourceType)}</p>
        <FitText as="h2" className="hero-title" text={doc.title} max={26} min={14} lines={3} />
        <span className="segs" aria-hidden>{Array.from({ length: segments }, (_, i) => { const fill = Math.min(1, Math.max(0, f * segments - i)); return <span key={i}><span style={{ width: `${fill * 100}%` }} /></span>; })}</span>
        <p className="hero-meta between"><span>{leftWords(left)} left</span>{doc.author && <span>{doc.author}</span>}</p>
        <span className="hero-actions">
          {/* prime() must run inside the tap itself: browsers only allow sound and speech to start from a real tap. */}
          <button className="resume-pill" disabled={starting || loading} onClick={() => { if (active && (playback.status === 'playing' || playback.status === 'paused')) player.toggle(); else { player.prime(); onResume(); } }}>{playing ? <Pause size={18} aria-hidden /> : <Play size={18} fill="currentColor" aria-hidden />} {starting || loading ? 'Starting…' : playing ? 'Pause' : 'Resume'}</button>
          <button className="hero-read-btn" onClick={(e) => { const title = e.currentTarget.closest('.hero')?.querySelector('.hero-title') as HTMLElement | null; if (title) title.style.viewTransitionName = sharedTransitionName('document-title', doc.id); onRead(); }}><BookOpen size={17} /> Read</button>
        </span>
      </div>
    </section>
  );
}

interface Pick { selecting: boolean; selected: boolean; onLong: () => void }

function Row({ item, onOpen, onMenu, pick }: { item: LibItem; onOpen: () => void; onMenu: () => void; pick: Pick }) {
  const { doc, progress } = item;
  const f = progressFraction(doc, progress);
  const sub = progress?.completed ? 'Finished' : f > 0 ? `${Math.round(f * 100)}% listened` : doc.author;
  const press = useLongPress(pick.onLong);
  return (
    <li className={`list-row type-${typeKey(doc.sourceType)}${pick.selected ? ' selected' : ''}`}>
      <button className="list-open" onClick={(e) => { const title = e.currentTarget.querySelector('.list-title') as HTMLElement | null; if (title) title.style.viewTransitionName = sharedTransitionName('document-title', doc.id); onOpen(); }} aria-pressed={pick.selecting ? pick.selected : undefined} {...press}>
        {pick.selecting && <span className={pick.selected ? 'sel-box on' : 'sel-box'} aria-hidden>{pick.selected && <Check size={16} />}</span>}
        {/* The small 48px cover the design inventory gives every list row. */}
        <span className="list-cover" aria-hidden><DocCover doc={doc} /></span>
        <span className="list-text">
          <span className="list-title">{doc.title}</span>
          <span className="list-sub">{[typeLabel(doc.sourceType), sub].filter(Boolean).join(' · ')}</span>
        </span>
        <span className="list-end">{progress?.completed ? 'Done' : formatDuration(doc.durationMin * 60 * (1 - f))}</span>
      </button>
      {!pick.selecting && <button className="icon-btn" onClick={onMenu} aria-label={`Options for ${doc.title}`}><MoreHorizontal size={20} /></button>}
    </li>
  );
}

function Tile({ item, layout, onOpen, onMenu, pick }: { item: LibItem; layout: 'shelf' | 'grid'; onOpen: () => void; onMenu: () => void; pick: Pick }) {
  const { doc, progress } = item;
  const f = progressFraction(doc, progress);
  const press = useLongPress(pick.onLong);
  return (
    <li className={`tile tile-${layout}${pick.selected ? ' selected' : ''}`}>
      <button className="tile-open" onClick={(e) => { const title = e.currentTarget.querySelector('.tile-title, .cover-title, .sr-only') as HTMLElement | null; if (title) title.style.viewTransitionName = sharedTransitionName('document-title', doc.id); const cover = e.currentTarget.querySelector('.cover') as HTMLElement | null; if (cover) cover.style.viewTransitionName = sharedTransitionName('document-cover', doc.id); onOpen(); }} aria-pressed={pick.selecting ? pick.selected : undefined} {...press}>
        <DocCover doc={doc} />
        {pick.selecting && <span className={pick.selected ? 'sel-box on' : 'sel-box'} aria-hidden>{pick.selected && <Check size={16} />}</span>}
        <span className="tile-bar" aria-hidden><span style={{ width: `${f * 100}%` }} /></span>
        {layout === 'grid' && <span className="tile-title">{doc.title}</span>}
        <span className="tile-meta">{layout === 'shelf' && <span className="sr-only">{doc.title}. </span>}{layout === 'grid' && doc.author ? `${doc.author} · ` : ''}{status(doc, progress)}</span>
      </button>
      {!pick.selecting && <button className="tile-menu" onClick={onMenu} aria-label={`Options for ${doc.title}`}><MoreHorizontal size={16} aria-hidden /></button>}
    </li>
  );
}

export function Home({ onOpen, onResume, startingId, onImport, onReview, onResearch, welcomeKind, welcomeVisible }: { onOpen: (docId: string) => void; onResume: (docId: string) => void; startingId: string | null; onImport: (mode?: 'file' | 'paste' | 'link') => void; onReview: () => void; onResearch: (tab?: 'web' | 'library', projectId?: string) => void; welcomeKind: 'first' | 'back' | null; welcomeVisible: boolean }) {
  // The library reads one page at a time from the sortAt index, so a large library never has to arrive all at once.
  const { items: lib, total, hasMore, loadMore } = useLibraryFeed();
  const resume = useResume();
  const libraryTotal = total ?? lib.length;
  const account = useUser();
  const welcomeName = account?.user.name ?? account?.user.email?.split('@')[0] ?? 'Listener';
  const plan = usePlan();
  const [layout, setLayout] = useSetting<HomeLayout>('homeLayout', 'shelf');
  const [firstRunSeen, setFirstRunSeen] = useSetting<boolean>('firstRunSeen', false);
  const [firstImportReady, setFirstImportReady] = useSetting<string | null>('firstImportReady', null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  // Press and hold a book to start choosing several; then tap more, and add them all to a well in one go.
  const [selected, setSelected] = useState<Set<string> | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [helpFor, setHelpFor] = useState<string | null>(null);
  const [helpAction, setHelpAction] = useState<HelpAction | null>(null);
  const [learningDocId, setLearningDocId] = useState('');
  const [note, setNote] = useState('');
  const [sampleLoading, setSampleLoading] = useState(false);
  const playback = usePlayer();
  const sampleDoc = useLiveQuery(() => db.docs.where('id').startsWith('sample-').first(), [], undefined); // index lookup: no scan of every record
  const selecting = selected !== null;
  useBackLayer(selecting, () => setSelected(null));
  const toggleSel = (id: string) => setSelected((cur) => { const n = new Set(cur ?? []); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const pickFor = (id: string): Pick => ({ selecting, selected: !!selected?.has(id), onLong: () => { if (!selecting) setSelected(new Set([id])); else toggleSel(id); } });
  const open = (id: string) => { if (selecting) toggleSel(id); else onOpen(id); };
  useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(''), 3500); return () => clearTimeout(t); }, [note]);
  const canTags = hasFeature(plan, 'tags_search');
  const tags = useMemo(() => tagCounts(lib.map((l) => l.doc)), [lib]);
  const activeTag = canTags && tagFilter && tags.some((t) => t.tag === tagFilter) ? tagFilter : null; // a tag nobody uses any more clears itself
  const shown = activeTag ? lib.filter((l) => l.doc.tags.includes(activeTag)) : lib;
  // Animate the populated library only on the first mount of the session, not on play/pause or layout changes —
  // and not again on every return to Home.
  const animateLibrary = shown.length > 0 && !libraryEntrancePlayed;
  useEffect(() => { if (shown.length > 0) libraryEntrancePlayed = true; }, [shown.length]);
  const usage = checkUsage(plan, 'documents', libraryTotal);
  const limited = usage.limit >= 0; // a negative limit means unlimited
  const readyFirstDoc = firstImportReady ? lib.find((x) => x.doc.id === firstImportReady) : undefined;
  return (
    <section className="page home">
      {!selecting && welcomeKind && <section className={`welcome-copy${welcomeVisible ? '' : ' is-hidden'}`} aria-live="polite" aria-hidden={!welcomeVisible}><p className="eyebrow">YOUR LISTENING ROOM</p><h2>{welcomeKind === 'first' ? 'Welcome to earshelf,' : 'Welcome back,'} {welcomeName}.</h2><p>{welcomeKind === 'first' ? 'Your reading and listening room is ready.' : 'Pick up where you left off, discover something new, or keep learning.'}</p></section>}
      {selecting ? (
        <header className="home-head select-head" role="toolbar" aria-label="Selected books">
          <button className="icon-btn" onClick={() => setSelected(null)} aria-label="Cancel selection"><X size={22} /></button>
          <span className="select-count" role="status">{selected!.size} selected</span>
          <button className="link-btn" onClick={() => setSelected(selected!.size === shown.length ? new Set() : new Set(shown.map((l) => l.doc.id)))}>{selected!.size === shown.length ? 'Clear' : 'Select all'}</button>
          <button className="btn" disabled={selected!.size === 0} onClick={() => { void queueAddMany([...selected!]).then((m) => { setNote(m); setSelected(null); }); }}><ListPlus size={18} aria-hidden /> Queue</button>
          <button className="btn primary" disabled={selected!.size === 0} onClick={() => setChoosing(true)}><FolderPlus size={18} aria-hidden /> Add to well</button>
        </header>
      ) : (
        <header className="home-head"><h1 className="sr-only">Library</h1></header>
      )}

      {!selecting && <Suspense fallback={<SectionLoading tall />}><ResearchHomeSection onExplore={() => onResearch('web')} onOpenProject={(projectId) => onResearch('web', projectId)} /></Suspense>}

      {/* total === null means the cheap count has not answered yet: neither the empty state nor the
          shelf is painted for it, so a returning library never flashes the first-run screen. */}
      {lib.length === 0 && total === null ? null : lib.length === 0 ? (
        <div className={`empty earshelf-first-run wells-rise-in${firstRunSeen ? ' is-returning' : ''}`}>
          <ShelfIllustration />
          <h2>{firstRunSeen ? 'Nothing on the shelf yet.' : 'Your books, spoken.'}</h2>
          <p>{firstRunSeen ? 'Add a document and it will be ready to read or listen to, with your place saved on this device.' : 'Import a document. Listen. Pick up where you left off.'}</p>
          <button className="btn primary" onClick={() => { setFirstRunSeen(true); onImport(); }}><Plus size={18} /> {firstRunSeen ? 'Add a document' : 'Add your first document'}</button>
          {!firstRunSeen && <button className="link-btn" onClick={() => setFirstRunSeen(true)}>Continue without importing</button>}
          <div className="empty-import-options" aria-label="Other ways to begin">
            <button className="link-btn" onClick={() => onImport('paste')}>Paste text</button>
            <button className="link-btn" onClick={() => onImport('link')}>From a link</button>
            <button className="link-btn" onClick={() => onImport('file')}>Scan a page</button>
          </div>
          <button className="sample-action" disabled={sampleLoading} onClick={() => { setSampleLoading(true); setFirstRunSeen(true); void ensureSampleDocument().then(onResume).catch(() => setNote('The sample could not be prepared. Please try again.')).finally(() => setSampleLoading(false)); }}>
            {sampleLoading ? 'Preparing sample…' : sampleDoc ? 'Listen to the sample' : 'Try a 3-minute sample'}
          </button>
          {sampleDoc && <button className="link-btn sample-remove" onClick={() => { if (playback.documentId === sampleDoc.id) { player.pause(); player.load({ documentId: '', title: '', sectionTitles: {} }, []); } void removeSampleDocument(); }}>Remove sample</button>}
        </div>
      ) : (
        <>
          {readyFirstDoc && <section className="first-import-ready wells-rise-in" aria-label="First document ready"><div><span className="eyebrow">READY WHEN YOU ARE</span><h2>Your first book is ready.</h2><p>Start listening now, or come back to it whenever you like.</p></div><div className="row-end"><button className="btn primary" onClick={() => { setFirstImportReady(null); onResume(readyFirstDoc.doc.id); }}>Listen now</button><button className="btn" onClick={() => setFirstImportReady(null)}>Later</button></div></section>}
          {/* The hero keeps its placeholder while the resume query answers, so a returning Home never has a hole where the hero will sit. */}
          {resume ? <Hero item={resume} starting={startingId === resume.doc.id} onResume={() => onResume(resume.doc.id)} onRead={() => onOpen(resume.doc.id)} /> : resume === null && lib.length > 0 ? <HeroSkeleton /> : null}
          <QueueCard />
          <Suspense fallback={<SectionLoading />}><DueCard onReview={onReview} /></Suspense>
          <RecoveryCard excludeId={resume?.doc.id} onContinue={onResume} />
          <section className="learning-tools" aria-label="Help me understand">
            <div className="learning-tools-head"><div><h2 className="sub">Make more of what you read</h2><p className="hint">Turn any book into clear ideas, practical skills and lasting knowledge.</p></div></div>
            <label className="learning-book-select">Choose a book
              <Select value={lib.some((x) => x.doc.id === learningDocId) ? learningDocId : (resume?.doc.id ?? lib[0]?.doc.id ?? '')} onChange={(e) => setLearningDocId(e.target.value)}>{lib.map((x) => <option key={x.doc.id} value={x.doc.id}>{x.doc.title}</option>)}</Select>
            </label>
            <div className="learning-tool-slider" aria-label="Ways to understand this book">
              {[
                { id: 'explain' as const, title: 'Explain it simply', copy: 'Big ideas, made easy.', Icon: Sparkles },
                { id: 'keypoints' as const, title: 'Key takeaways', copy: 'Keep what matters most.', Icon: List },
                { id: 'example' as const, title: 'Practical examples', copy: 'See how it works in real life.', Icon: BrainCircuit },
                { id: 'questions' as const, title: 'Test my understanding', copy: 'Five quick questions. See what sticks.', Icon: BookOpenCheck },
                { id: 'cards' as const, title: 'Make flashcards', copy: 'Build a deck for later review.', Icon: Layers },
                { id: 'concepts' as const, title: 'What to remember', copy: 'Save five key ideas for review.', Icon: Bookmark },
                { id: 'compare' as const, title: 'Compare with another', copy: 'Compare ideas across two books. Needs Pro.', Icon: Search, pro: true },
              ].map(({ id, title, copy, Icon, pro }) => { const locked = !!pro && !hasFeature(plan, 'cross_document_search'); return <button key={id} type="button" className={`learning-tool-card${locked ? ' locked' : ''}`} onClick={() => { if (locked) return; setHelpFor(lib.some((x) => x.doc.id === learningDocId) ? learningDocId : (resume?.doc.id ?? lib[0]?.doc.id ?? '')); setHelpAction(id); }} aria-disabled={locked} aria-label={`${title}. ${copy}`}>
                <span className="learning-tool-icon"><Icon size={21} /></span><strong>{title}</strong><span>{copy}</span>{locked && <small>PRO FEATURE</small>}
              </button>; })}
            </div>
          </section>
          <div className="shelf-head">
            <h2 className="eyebrow">{layout === 'shelf' ? 'On the shelf' : 'Library'}</h2>
            <span className="count" aria-label={limited ? `${libraryTotal} of ${usage.limit} documents on the ${plan} plan` : `${libraryTotal} ${libraryTotal === 1 ? 'document' : 'documents'}`}>{limited ? `${libraryTotal} of ${usage.limit}` : libraryTotal}</span>
            <div className="seg" role="group" aria-label="Library layout">
              {LAYOUTS.map(({ id, label, Icon }) => (
                <button key={id} className="seg-btn" aria-pressed={layout === id} aria-label={label} title={label} onClick={() => setLayout(id)}><Icon size={18} aria-hidden /></button>
              ))}
            </div>
          </div>
          {canTags && tags.length > 0 && (
            <div className="tag-filter" role="group" aria-label="Filter by tag">
              <button type="button" className="tag-chip" aria-pressed={!activeTag} onClick={() => setTagFilter(null)}>All</button>
              {tags.map(({ tag, count }) => <button key={tag} type="button" className="tag-chip" aria-pressed={activeTag === tag} onClick={() => setTagFilter(activeTag === tag ? null : tag)}>{tag} <span className="count">{count}</span></button>)}
            </div>
          )}
          {layout === 'list' ? (
            <ul className={`list-rows${animateLibrary ? " wells-stagger" : ""}`}>{shown.map((it) => <Row key={it.doc.id} item={it} onOpen={() => open(it.doc.id)} onMenu={() => setMenuFor(it.doc.id)} pick={pickFor(it.doc.id)} />)}</ul>
          ) : (
            <ul className={`${layout === 'grid' ? 'tiles grid' : 'tiles shelf'}${animateLibrary ? " wells-stagger" : ""}`}>
              {shown.map((it) => <Tile key={it.doc.id} item={it} layout={layout} onOpen={() => open(it.doc.id)} onMenu={() => setMenuFor(it.doc.id)} pick={pickFor(it.doc.id)} />)}
            </ul>
          )}
          {/* The library reads one page at a time (see useLibraryFeed); this brings in the next one. */}
          {hasMore && (
            <div className="row-end show-more">
              <button className="chip" onClick={loadMore}>Show more{total !== null ? ` · ${Math.max(0, total - lib.length)} left` : ''}</button>
            </div>
          )}
        </>
      )}
      {choosing && selected && <ChooseWellSheet docIds={[...selected]} onClose={() => setChoosing(false)} onDone={(m) => { setChoosing(false); setSelected(null); setNote(m); }} />}
      {note && <p className="toast" role="status">{note}</p>}
      {menuFor && <WellPicker docId={menuFor} onClose={() => setMenuFor(null)} tagSuggestions={tags.map((t) => t.tag)} onHelp={(id) => { setMenuFor(null); setHelpAction(null); setHelpFor(id); }} />}
      {helpFor && <HelpSheet docId={helpFor} initial={helpAction ?? undefined} onClose={() => { setHelpFor(null); setHelpAction(null); }} />}
    </section>
  );
}
