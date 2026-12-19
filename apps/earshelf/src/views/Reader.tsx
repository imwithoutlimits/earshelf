import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { sharedTransitionName, Select } from '@wells/ui';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeft, BookOpen, Bookmark, ExternalLink, Highlighter, List, MoreVertical, Play, Search, SlidersHorizontal, Sparkles, StickyNote, Volume2, X } from 'lucide-react';
import { chapterFor, chapterStarts, searchDocument, cleanPages, listSections } from '@wells/core';
import { utteranceSeconds } from '@wells/audio-player';
import type { ReadingMode, Utterance, CleanupOptions } from '@wells/core';
import { markLearningDay } from '../activitySync';
import { db, queueSync, uid } from '../db';
import { LiveWave } from '../components/LiveWave';
import { MODE_LABELS, READER_SIZE, READER_WEIGHTS, formatClock, loadIntoPlayer, player, useDocStyle, useHasFeature, useLook, useNarration, usePlayer, useReaderType, useUtterances } from '../hooks';
import { useUser } from '../auth';
import { ApiError, apiGet, apiPost } from '../api';
import { ensureDocumentSynced } from '../sync';
import { searchMeaning, type MeaningHit } from '../semantic';
import { useCapabilities } from '../serverVoice';
import { reprocess } from '../pipeline';
import { CleanupPanel } from '../components/CleanupPanel';
import { AiPanel } from '../components/AiPanel';
import { registerDocument } from '../serverVoice';
import { createReaderLandingGate, shouldChasePlayback, shouldRebaselineOpening } from '../readerOpening';

interface Explanation { kind: 'table' | 'figure'; explanation: string; keyPoints: string[]; note?: string }
type ResearchSourceRecord = { source_id: string; title: string; url: string; published_date?: string | null; author?: string | null; publisher?: string; source_type?: string; evidence_quality?: string; excerpt?: string; rationale?: string; independent?: boolean; duplicate_of?: string | null };
function ResearchSourcesDialog({ sources, loading, error, onClose }: { sources: ResearchSourceRecord[]; loading: boolean; error: string; onClose: () => void }) {
  return <div className="research-modal-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}><section className="research-source-dialog" role="dialog" aria-modal="true" aria-labelledby="reader-research-sources-title"><header><span className="research-kicker">RESEARCH EVIDENCE</span><button className="icon-btn" onClick={onClose} aria-label="Close research sources"><X size={20} /></button></header><h2 id="reader-research-sources-title">Sources for this article</h2><p className="hint">These records belong to the original Wells research project and revision.</p>{loading ? <p className="hint">Loading source records…</p> : error ? <p className="research-error" role="alert">{error}</p> : sources.length ? sources.map((source) => <article className="research-reader-source" key={source.source_id}><div><span className="research-source-number">{source.source_id}</span><strong>{source.title}</strong></div><small>{[source.author, source.publisher, source.source_type?.replaceAll('_', ' '), source.published_date].filter(Boolean).join(' · ')}</small><p>{source.excerpt || 'No excerpt was stored for this source.'}</p>{source.rationale && <p className="hint">Why used: {source.rationale}</p>}{source.duplicate_of && <p className="hint">Related to {source.duplicate_of}; not counted as independent evidence.</p>}<a href={source.url} target="_blank" rel="noreferrer">Open original source <ExternalLink size={14} /></a></article>) : <p className="hint">No source records were returned for this research revision.</p>}</section></div>;
}
const isFigure = (b: { type: string; text: string }) => b.type === 'caption' && /^(figure|fig\.)\s+\d+/i.test(b.text);

type Panel = null | 'contents' | 'search' | 'settings' | 'ai' | 'menu';

export function Reader({ docId, focusBlockId, onBack, onOpenPlayer }: { docId: string; focusBlockId?: string; onBack: () => void; onOpenPlayer: () => void }) {
  // The reading typeface is intentionally absent from the app's first-paint bundle.
  useEffect(() => { void import('@fontsource-variable/literata'); }, []);
  const doc = useLiveQuery(() => db.docs.get(docId), [docId]);
  // undefined while loading, null when there is no saved position.
  const progress = useLiveQuery(async () => (await db.progress.get(docId)) ?? null, [docId]);
  const utterances = useUtterances(doc);
  const style = useDocStyle(docId);
  const narr = useNarration();
  const annotations = useLiveQuery(() => db.annotations.where('docId').equals(docId).filter((a) => !a.deletedAt).toArray(), [docId], []);
  const ps = usePlayer();
  const look = useLook();
  const [panel, setPanel] = useState<Panel>(null);
  const [researchSourcesOpen, setResearchSourcesOpen] = useState(false);
  const [researchSources, setResearchSources] = useState<ResearchSourceRecord[]>([]);
  const [researchSourcesLoading, setResearchSourcesLoading] = useState(false);
  const [researchSourcesError, setResearchSourcesError] = useState('');
  const type = useReaderType();
  const [follow, setFollow] = useState(true);
  const [selected, setSelected] = useState<number | null>(null);
  const [noteDraft, setNoteDraft] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [cleanup, setCleanup] = useState<CleanupOptions | null>(null);
  const source = useLiveQuery(() => db.sources.get(docId), [docId]);
  const settingsKey = cleanup ? JSON.stringify({ ...cleanup, skipSections: [] }) : '';
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const sections = useMemo(() => (source && cleanup ? listSections(cleanPages(source.pages, { ...cleanup, skipSections: [] })) : undefined), [source, settingsKey]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const focused = useRef(false);
  const openingIndex = useRef<number | null>(null);
  const openingAt = useRef<number | null>(null);
  const landingGate = useRef<{ key: string; gate: ReturnType<typeof createReaderLandingGate> } | null>(null);
  const user = useUser();
  const caps = useCapabilities(!!user);
  const canExplain = useHasFeature('table_figure_explain');
  const canMeaning = useHasFeature('semantic_search') && !!caps.data?.embeddings;
  const [explains, setExplains] = useState<Record<string, { loading?: boolean; error?: string; data?: Explanation }>>({});
  const [byMeaning, setByMeaning] = useState(false);
  const [meaningHits, setMeaningHits] = useState<MeaningHit[]>([]);
  const [meaningBusy, setMeaningBusy] = useState(false);
  const [meaningError, setMeaningError] = useState<string | null>(null);

  useEffect(() => { if (doc && utterances.length) void loadIntoPlayer(doc, utterances); }, [doc, utterances]);
  // Tell the natural-voice layer what is loaded. Keyed on updatedAt, not the whole record, because progress writes touch the record every second.
  useEffect(() => { if (doc && utterances.length) void registerDocument(doc, utterances, style.pause, narr); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc?.id, doc?.updatedAt, utterances, style.pause, narr]);
  // A well's voice style sets the pace for documents opened from it.
  useEffect(() => { player.setRate(style.rate); }, [style.rate, docId]);
  useEffect(() => { focused.current = false; openingIndex.current = null; openingAt.current = null; }, [docId, focusBlockId]);
  // Land a fresh research article on its title once the document has
  // actually rendered. Scrolling on mount alone was not enough: the
  // document loads asynchronously, and by the time its blocks replaced the
  // loading placeholder the browser had restored/anchored the previous
  // scroll position at the Introduction. The gate waits for saved progress
  // to resolve, so a restored mid-article position is never overridden;
  // focus-block jumps and ordinary documents keep their prior behaviour.
  // The rAF repeat defeats view-transition/scroll-anchoring adjustments.
  useLayoutEffect(() => {
    // Keyed synchronously: a passive-effect reset would run after this
    // layout effect when the document changes within one mount.
    const gateKey = `${docId}:${focusBlockId ?? ''}`;
    if (landingGate.current?.key !== gateKey) landingGate.current = { key: gateKey, gate: createReaderLandingGate() };
    const land = landingGate.current.gate.decide({
      docLoaded: doc?.id === docId,
      research: !!doc?.researchProjectId,
      focusBlockId,
      savedIndex: progress === undefined ? undefined : progress?.index ?? null,
      completed: progress?.completed,
      currentIndex: ps.documentId === docId ? ps.index : null,
    });
    if (!land) return;
    window.scrollTo(0, 0);
    const raf = requestAnimationFrame(() => window.scrollTo(0, 0));
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc?.id, doc?.researchProjectId, docId, focusBlockId, progress]);

  const mine = ps.documentId === docId;
  const playing = mine && ps.status === 'playing';

  const byBlock = useMemo(() => {
    const m = new Map<string, Array<{ u: Utterance; i: number }>>();
    utterances.forEach((u, i) => { const a = m.get(u.blockId) ?? []; a.push({ u, i }); m.set(u.blockId, a); });
    return m;
  }, [utterances]);

  const chapter = useMemo(() => {
    if (!doc) return null;
    const sid = (mine ? ps.utterance?.sectionId : undefined) ?? utterances[0]?.sectionId ?? doc.parsed.sections[0]?.id;
    return sid ? (() => { const c = chapterFor(doc.parsed.sections, sid); return c && c.total > 1 ? c : null; })() : null;
  }, [doc?.parsed, mine, ps.utterance?.sectionId, utterances]); // eslint-disable-line react-hooks/exhaustive-deps
  const chapterNo = useMemo(() => chapterStarts(doc?.parsed.sections ?? []), [doc?.parsed]); // eslint-disable-line react-hooks/exhaustive-deps
  // Time at which each paragraph starts, shown in the margin of the dark look.
  const startByBlock = useMemo(() => {
    const m = new Map<string, number>();
    let t = 0;
    utterances.forEach((u) => { if (!m.has(u.blockId)) m.set(u.blockId, t); t += utteranceSeconds(u, ps.rate); });
    return m;
  }, [utterances, ps.rate]);
  // Jump to a block requested from search or activity.
  useEffect(() => {
    if (!focusBlockId || focused.current || !mine) return;
    const first = byBlock.get(focusBlockId)?.[0]?.i;
    if (first === undefined) return;
    focused.current = true;
    player.seekTo(first);
    document.querySelector(`[data-b="${focusBlockId}"]`)?.scrollIntoView({ block: 'center' });
  }, [focusBlockId, byBlock, mine]);

  // Follow playback. The opening position is not chased: reading starts at
  // the title/top, then follow-along takes over once narration has moved a
  // few utterances past where it was when the article opened (a restored
  // position at the Introduction must not scroll the title away).
  useEffect(() => {
    if (!follow || !playing) return;
    if (doc?.researchProjectId) {
      if (openingIndex.current === null) { openingIndex.current = ps.index; openingAt.current = Date.now(); return; }
      if (!shouldChasePlayback(openingIndex.current, ps.index)) return;
      if (shouldRebaselineOpening(openingAt.current, Date.now())) { openingIndex.current = ps.index; return; }
    }
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.querySelector(`[data-u="${ps.index}"]`)?.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
  }, [ps.index, follow, playing, doc?.researchProjectId]);

  useEffect(() => {
    if (!byMeaning || query.trim().length < 3) { setMeaningHits([]); setMeaningError(null); return; }
    let live = true;
    const t = setTimeout(async () => {
      setMeaningBusy(true); setMeaningError(null);
      try { const r = await searchMeaning(query.trim(), docId); if (live) setMeaningHits(r); }
      catch (e) { if (live) { setMeaningHits([]); setMeaningError(e instanceof ApiError || e instanceof Error ? e.message : 'Search failed. Try again.'); } }
      finally { if (live) setMeaningBusy(false); }
    }, 450);
    return () => { live = false; clearTimeout(t); };
  }, [byMeaning, query, docId]);

  const hits = useMemo(() => (doc && query.trim().length > 1 ? searchDocument(doc.parsed, query) : []), [doc, query]);
  if (!doc) return <div className="empty"><p>Loading document…</p></div>;
  const openResearchSources = async () => {
    if (!doc.researchProjectId) return;
    setResearchSourcesOpen(true); setResearchSourcesLoading(true); setResearchSourcesError('');
    try { const result = await apiGet<{ project: { sources?: ResearchSourceRecord[] } }>(`/v1/research/project?id=${encodeURIComponent(doc.researchProjectId)}`); setResearchSources(result.project.sources ?? []); }
    catch (e) { setResearchSourcesError(e instanceof Error ? e.message : 'Could not load the research sources.'); }
    finally { setResearchSourcesLoading(false); }
  };

  const annFor = (i: number) => annotations.filter((a) => a.utteranceIndex === i);
  const addAnnotation = async (kind: 'bookmark' | 'highlight' | 'note', i: number, body?: string) => {
    const u = utterances[i];
    if (!u) return;
    const now = Date.now();
    const id = uid();
    await db.annotations.add({ id, docId, kind, blockId: u.blockId, utteranceIndex: i, text: u.text, body, createdAt: now, updatedAt: now });
    if (!doc.ephemeral) void markLearningDay(kind === 'bookmark' ? 'bookmark' : kind === 'highlight' ? 'highlight' : 'note', now);
    await queueSync(kind === 'bookmark' ? 'bookmarks' : kind === 'highlight' ? 'highlights' : 'notes', id);
  };
  const removeAnnotation = async (id: string) => { await db.annotations.update(id, { deletedAt: Date.now(), updatedAt: Date.now() }); await queueSync('annotations', id, 'delete'); };
  const playFrom = (i: number) => { player.seekTo(i); if (!playing) player.play(); setFollow(true); };
  const jumpToBlock = (blockId: string) => {
    const first = byBlock.get(blockId)?.[0]?.i;
    if (first !== undefined) player.seekTo(first);
    setPanel(null);
    setTimeout(() => document.querySelector(`[data-b="${blockId}"]`)?.scrollIntoView({ block: 'center' }), 50);
  };
  const setMode = async (mode: ReadingMode) => { await db.docs.update(docId, { readingMode: mode, updatedAt: Date.now() }); await queueSync('documents', docId); };
  const applyCleanup = async () => {
    if (!cleanup) return;
    setBusy(true); setError(null);
    try { await reprocess(docId, cleanup, doc.readingMode); setPanel(null); }
    catch (e) { setError(e instanceof Error ? e.message : 'Something went wrong while cleaning this document. Try again.'); }
    finally { setBusy(false); }
  };

  const explainBlock = async (blockId: string) => {
    if (!canExplain) { setExplains((m) => ({ ...m, [blockId]: { error: 'Explanations are included with Pro.' } })); return; }
    setExplains((m) => ({ ...m, [blockId]: { loading: true } }));
    try {
      await ensureDocumentSynced(docId);
      const data = await apiPost<Explanation>('/v1/ai/explain', { documentId: docId, blockId });
      setExplains((m) => ({ ...m, [blockId]: { data } }));
    } catch (e) {
      setExplains((m) => ({ ...m, [blockId]: { error: e instanceof ApiError || e instanceof Error ? e.message : 'Something went wrong. Try again.' } }));
    }
  };
  const listen = (text: string) => { player.pause(); speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text); u.rate = player.getSnapshot().rate; speechSynthesis.speak(u); };
  const explainUI = (blockId: string) => {
    if (!user) return null;
    const st = explains[blockId];
    return (
      <div className="explain">
        {!st?.data && <button className="chip" disabled={st?.loading} onClick={() => void explainBlock(blockId)}><Sparkles size={16} /> {st?.loading ? 'Explaining…' : 'Explain this'}</button>}
        {st?.error && <p role="alert" className="error-text">{st.error}</p>}
        {st?.data && (
          <aside className="explain-card">
            <p className="ai-label">AI-generated explanation. It can make mistakes.</p>
            <p>{st.data.explanation}</p>
            {st.data.keyPoints.length > 0 && <ul>{st.data.keyPoints.map((k, i) => <li key={i}>{k}</li>)}</ul>}
            {st.data.note && <p className="hint">{st.data.note}</p>}
            <div className="row-end">
              <button className="chip" onClick={() => listen([st.data!.explanation, ...st.data!.keyPoints].join('. '))}><Volume2 size={16} /> Listen</button>
              <button className="chip" onClick={() => setExplains((m) => { const { [blockId]: _gone, ...rest } = m; return rest; })}>Hide</button>
            </div>
          </aside>
        )}
      </div>
    );
  };

  const sentenceClass = (i: number) => {
    const anns = annFor(i);
    return ['sent', mine && ps.index === i ? 'now' : '', anns.some((a) => a.kind === 'highlight') ? 'hl' : '', selected === i ? 'sel' : ''].filter(Boolean).join(' ');
  };

  return (
    <article className="reader" onWheel={() => follow && setFollow(false)} onTouchMove={() => follow && setFollow(false)}>
      <header className={`reader-head${playing ? " is-listening" : ""}`}>
        <div className="reader-bar">
          <button className="icon-btn" onClick={onBack} aria-label="Back to library"><ArrowLeft size={22} /></button>
          <div className="reader-title" style={{ viewTransitionName: sharedTransitionName('document-title', docId) }}>
            <h1 className={look === 'light' ? '' : 'sr-only'} aria-hidden={doc.researchProjectId ? true : undefined}>{doc.title}</h1>
            {doc.ephemeral && <span className="sample-badge">SAMPLE</span>}
            <p className="reader-label">{look === 'light' ? [doc.author, `${doc.durationMin} min`, MODE_LABELS[doc.readingMode].name].filter(Boolean).join(' · ') : chapter ? (look === 'dark' ? `Ch ${chapter.index} / ${chapter.total} · ${chapter.title}` : `Chapter ${chapter.index} · ${chapter.title}`) : [doc.author, `${doc.durationMin} min`].filter(Boolean).join(' · ')}</p>
          </div>
          <div className="reader-mode-switch" role="group" aria-label="Listening and reading modes"><button type="button" className="reader-mode active" aria-pressed="true">Read</button><button type="button" className="reader-mode" onClick={onOpenPlayer}><Volume2 size={15} /> Listen</button></div>
          {source?.blob && source.mime === 'application/pdf' && <button className="reader-original" onClick={() => { const url = URL.createObjectURL(source.blob!); const a = document.createElement('a'); a.href = url; a.target = '_blank'; a.rel = 'noopener'; a.click(); window.setTimeout(() => URL.revokeObjectURL(url), 60_000); }} aria-label="Open original PDF">PDF</button>}
          <button className="icon-btn" onClick={() => setPanel(panel === 'contents' ? null : 'contents')} aria-label="Contents" aria-pressed={panel === 'contents'}><List size={22} /></button>
          <button className="icon-btn" onClick={() => setPanel(panel === 'menu' || panel === 'ai' || panel === 'search' || panel === 'settings' ? null : 'menu')} aria-label="More options" aria-expanded={panel === 'menu'}><MoreVertical size={22} /></button>
        </div>
        {look === 'dark' && utterances.length > 0 && <LiveWave items={utterances} />}
      </header>

      {panel === 'menu' && (
        <nav className="panel menu-panel" aria-label="More options">
          {doc.researchProjectId && <button className="menu-item" onClick={() => { setPanel(null); void openResearchSources(); }}><BookOpen size={20} /> Research sources</button>}
          <button className="menu-item" onClick={() => setPanel('ai')}><Sparkles size={20} /> Summaries and questions</button>
          <button className="menu-item" onClick={() => setPanel('search')}><Search size={20} /> Search in this document</button>
          <button className="menu-item" onClick={() => { setCleanup(doc.cleanup); setPanel('settings'); }}><SlidersHorizontal size={20} /> Reading settings</button>
          <button className="menu-item" onClick={() => { setPanel(null); onOpenPlayer(); }}><Volume2 size={20} /> Voice, speed and sleep timer</button>
        </nav>
      )}
      {panel === 'ai' && <div className="panel"><AiPanel doc={doc} onJump={(b) => jumpToBlock(b)} /></div>}
      {panel === 'contents' && (
        <nav className="panel" aria-label="Contents">
          <ul className="toc">
            {doc.parsed.sections.map((s) => {
              const first = utterances.findIndex((u) => u.sectionId === s.id);
              return (
                <li key={s.id} style={{ paddingLeft: Math.max(0, s.level - 1) * 16 }}>
                  <button className="link-btn" disabled={first < 0} onClick={() => { player.seekTo(first); setPanel(null); const b = s.blockIds[0]; setTimeout(() => document.querySelector(`[data-b="${b}"]`)?.scrollIntoView({ block: 'start' }), 50); }}>{s.title}</button>
                </li>
              );
            })}
          </ul>
        </nav>
      )}
      {panel === 'search' && (
        <div className="panel" role="search">
          <input className="text-input" type="search" autoFocus placeholder="Search this document" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search this document" />
          {canMeaning && <label className="check-row"><input type="checkbox" checked={byMeaning} onChange={(e) => setByMeaning(e.target.checked)} /> Search by meaning</label>}
          {byMeaning ? (
            <>
              {query.trim().length > 2 && meaningBusy && <p className="hint" role="status">Searching…</p>}
              {meaningError && <p role="alert" className="error-text">{meaningError}</p>}
              {query.trim().length > 2 && !meaningBusy && !meaningError && meaningHits.length === 0 && <p className="hint">Nothing close to that. A newly added document is prepared for this kind of search in the background, so try again in a minute.</p>}
              <ul className="results">{meaningHits.map((h) => <li key={h.blockId + h.snippet.slice(0, 10)}><button className="link-btn" onClick={() => jumpToBlock(h.blockId)}><strong>{h.sectionTitle}.</strong> {h.snippet}…</button></li>)}</ul>
            </>
          ) : (
            <>
              {query.trim().length > 1 && <p className="hint">{hits.length ? `${hits.length} ${hits.length === 1 ? 'match' : 'matches'}` : 'No matches. Try fewer or different words.'}</p>}
              <ul className="results">{hits.map((h) => <li key={h.blockId}><button className="link-btn" onClick={() => jumpToBlock(h.blockId)}>{h.snippet}</button></li>)}</ul>
            </>
          )}
        </div>
      )}
      {panel === 'settings' && cleanup && (
        <div className="panel">
          <div className="field" role="group" aria-label="Text size">
            <span>Text size <span className="hint">{Math.round(type.size * 100)}%</span></span>
            <div className="reader-size">
              <button className="icon-btn" aria-label="Smaller text" disabled={type.size <= READER_SIZE.min + 0.001} onClick={() => type.setSize(type.size - READER_SIZE.step)}><span aria-hidden style={{ fontSize: '.85rem', fontWeight: 650 }}>A</span></button>
              <input type="range" aria-label="Text size" min={READER_SIZE.min} max={READER_SIZE.max} step={READER_SIZE.step} value={type.size} onChange={(e) => type.setSize(Number(e.target.value))} />
              <button className="icon-btn" aria-label="Larger text" disabled={type.size >= READER_SIZE.max - 0.001} onClick={() => type.setSize(type.size + READER_SIZE.step)}><span aria-hidden style={{ fontSize: '1.35rem', fontWeight: 650 }}>A</span></button>
            </div>
          </div>
          <div className="field" role="group" aria-label="Text weight">
            <span>Text weight</span>
            <div className="chip-row">
              {READER_WEIGHTS.map((w) => <button key={w.label} className="chip-pill" aria-pressed={type.weight === w.value} onClick={() => type.setWeight(w.value)} style={w.value ? { fontWeight: w.value } : undefined}>{w.label}</button>)}
            </div>
          </div>
          {(type.size !== 1 || type.weight !== null) && <button className="link-btn" onClick={type.reset}>Reset text to the theme default</button>}
          <label className="field">Reading mode
            <Select value={doc.readingMode} onChange={(e) => void setMode(e.target.value as ReadingMode)}>
              {(Object.keys(MODE_LABELS) as ReadingMode[]).map((m) => <option key={m} value={m}>{MODE_LABELS[m].name}</option>)}
            </Select>
            <span className="hint">{MODE_LABELS[doc.readingMode].blurb}</span>
          </label>
          <CleanupPanel report={doc.report} options={cleanup} onChange={setCleanup} sections={sections} />
          {error && <p role="alert" className="error-text">{error}</p>}
          <button className="btn primary" disabled={busy} onClick={() => void applyCleanup()}>{busy ? 'Cleaning…' : 'Apply cleanup'}</button>
        </div>
      )}

      <div className={`reading-body reading${mine ? ' following' : ''}`} style={type.style}>
        {doc.researchProjectId && <h1 className="reader-doc-title">{doc.title}</h1>}
        {doc.parsed.blocks.map((b) => {
          const us = byBlock.get(b.id);
          const skipped = !us;
          if (b.type === 'table') {
            return (
              <Fragment key={b.id}>
              <div data-b={b.id} className={`table-wrap ${skipped ? 'skipped' : ''}`}>
                <table><tbody>{(b.rows ?? []).map((r, ri) => <tr key={ri}>{r.map((c, ci) => (ri === 0 ? <th key={ci}>{c}</th> : <td key={ci}>{c}</td>))}</tr>)}</tbody></table>
              </div>
              {explainUI(b.id)}
              </Fragment>
            );
          }
          if (b.type === 'heading') {
            const i = us?.[0]?.i;
            const Tag = (`h${Math.min(4, Math.max(2, (b.level ?? 2) + 1))}`) as 'h2' | 'h3' | 'h4';
            return <Tag key={b.id} data-b={b.id} data-u={i} className={i !== undefined ? sentenceClass(i) : ''} onClick={() => i !== undefined && setSelected(i)}>{chapterNo.has(b.id) && <span className="chap-no" aria-hidden>{chapterNo.get(b.id)}</span>}{b.text}</Tag>;
          }
          const cls = b.type === 'equation' ? 'equation' : b.type === 'quote' ? 'quote' : b.type === 'list_item' ? 'li' : b.type === 'caption' || b.type === 'footnote' ? 'caption' : 'para';
          const notes = (us ?? []).flatMap(({ i }) => annFor(i).filter((a) => a.kind === 'note'));
          return (
            <div key={b.id} data-b={b.id} className={`${cls} ${skipped ? 'skipped' : ''} ${mine && ps.utterance?.blockId === b.id ? 'now-block' : ''}`}>
              {look === 'dark' && startByBlock.has(b.id) && <span className="stamp" aria-hidden>{formatClock(startByBlock.get(b.id)!)}</span>}
              {b.type === 'list_item' && <span className="marker" aria-hidden>{b.ordered ? '•' : '–'}</span>}
              <p>
                {us ? us.map(({ u, i }) => (
                  <span key={u.id} data-u={i} className={sentenceClass(i)} onClick={() => setSelected(selected === i ? null : i)}>
                    {u.text}{annFor(i).some((a) => a.kind === 'bookmark') && <Bookmark size={13} className="bm" aria-label="Bookmarked" />}{' '}
                  </span>
                )) : b.text}
              </p>
              {isFigure(b) && explainUI(b.id)}
              {notes.map((n) => (
                <aside key={n.id} className="note"><span>{n.body}</span><button className="icon-btn small" aria-label="Delete note" onClick={() => void removeAnnotation(n.id)}><X size={14} /></button></aside>
              ))}
            </div>
          );
        })}
        <div className="reader-end" />
      </div>

      {!follow && playing && <button className="pill-btn" onClick={() => setFollow(true)}>Follow playback</button>}
      {researchSourcesOpen && <ResearchSourcesDialog sources={researchSources} loading={researchSourcesLoading} error={researchSourcesError} onClose={() => setResearchSourcesOpen(false)} />}

      {selected !== null && utterances[selected] && (
        <div className="action-bar" role="toolbar" aria-label="Sentence actions">
          {noteDraft === null ? (
            <>
              <button className="chip" onClick={() => playFrom(selected)}><Play size={16} /> Play from here</button>
              <button className="chip" onClick={() => void addAnnotation('bookmark', selected)}><Bookmark size={16} /> Bookmark</button>
              <button className="chip" onClick={() => {
                const h = annFor(selected).find((a) => a.kind === 'highlight');
                if (h) void removeAnnotation(h.id); else void addAnnotation('highlight', selected);
              }}><Highlighter size={16} /> {annFor(selected).some((a) => a.kind === 'highlight') ? 'Remove highlight' : 'Highlight'}</button>
              <button className="chip" onClick={() => setNoteDraft('')}><StickyNote size={16} /> Note</button>
              <button className="icon-btn small" onClick={() => setSelected(null)} aria-label="Close actions"><X size={16} /></button>
            </>
          ) : (
            <form className="note-form" onSubmit={(e) => { e.preventDefault(); if (noteDraft.trim()) void addAnnotation('note', selected, noteDraft.trim()); setNoteDraft(null); }}>
              <input className="text-input" autoFocus value={noteDraft} onChange={(e) => setNoteDraft(e.target.value)} placeholder="Write a note" aria-label="Note" />
              <button className="btn primary" type="submit">Save note</button>
              <button className="btn" type="button" onClick={() => setNoteDraft(null)}>Cancel</button>
            </form>
          )}
        </div>
      )}

    </article>
  );
}
