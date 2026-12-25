import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, BookOpen, ChevronDown, ChevronRight, Clock3, ExternalLink, FileText, ListChecks, LoaderCircle, RotateCw, Search, Sparkles, Square, X, Compass, History, MessageCircle, Pause, Play, GitCompare, RefreshCw, Download, Copy, Share2, Printer, FileDown } from 'lucide-react';
import { apiGet, apiPost } from '../api';
import { db, queueSync, type DocRecord } from '../db';
import { ensureDocumentLocal } from '../sync';
import { player, usePlayer } from '../hooks';
import { analyze, cleanPages, estimateMinutes, parseStructure, DEFAULT_CLEANUP } from '@wells/core';
import { askLibrary, type LibraryAnswer } from '../semantic';
import type { ResearchBrief, ResearchDepth, ResearchArticle } from './researchTypes';
import './research.css';
import { Select, ActionIconRow, type ActionIcon } from '@wells/ui';
import { buildResearchMarkdown, buildResearchPlainText, buildResearchPrintHtml, copyText, downloadBlob, downloadResearchPdf, downloadTextFile, researchExportFilename, shareResearch } from '../researchExport';

export type ResearchTab = 'web' | 'library' | 'explore' | 'projects';
type TopicExploration = { topic: string; overview: string; questions: string[]; relatedTopics: string[]; perspectives: string[]; researchers: string[]; readingDirections: string[]; sources: Array<{ title: string; url: string; publisher: string; excerpt: string }> };
export type ProjectSummary = { id: string; title: string; prompt: string; depth: ResearchDepth; status: string; stage: string; progress: number; active_revision: number; created_at: string; updated_at: string; completed_at: string | null; error: string | null };
type ResearchJob = { id: string; project_id: string; status: string; stage: string; progress: number; error: string | null; cancel_requested: boolean };
type ResearchProject = ProjectSummary & { scope: string; audience: string; freshness: string; instructions: string; brief: ResearchBrief | null; article: ResearchArticle | null; document_id?: string | null };
type ProjectResponse = { project: ResearchProject; job: ResearchJob | null };
type Source = ResearchArticle['sources'][number];
const stages: Record<string, string> = { queued: 'Waiting to begin', understanding: 'Understanding your assignment', searching: 'Searching for relevant material', evaluating: 'Evaluating sources and evidence', outlining: 'Organising the article', writing: 'Writing the article', verifying: 'Checking claims and references', delivering: 'Preparing your research article', completed: 'Research complete', failed: 'Research needs attention', cancelled: 'Research cancelled' };
const depthCopy: Record<ResearchDepth, string> = { quick: 'Focused searches and a concise synthesis', detailed: 'Multiple searches, evaluated sources and a structured article', comprehensive: 'Broader investigation, multiple perspectives and deeper verification' };
const fmtDate = (value?: string | null) => value ? new Date(value).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : 'Date not supplied';
const readMinutes = (text: string) => Math.max(1, Math.ceil(text.trim().split(/\s+/).length / 220));

export function ResearchEntry({ onOpen }: { onOpen: (tab?: 'web' | 'library') => void }) {
  return <section className="research-entry wells-rise-in" aria-labelledby="research-entry-title">
    <div className="research-entry-copy"><span className="research-kicker">WELLS · DISCOVER & UNDERSTAND</span><h2 id="research-entry-title">Have something you want to understand?</h2><p>Research a question, discover the evidence, and keep the article to read or listen to later.</p></div>
    <div className="research-entry-actions"><button className="btn primary" onClick={() => onOpen('web')}><Search size={17} /> Research the web <ChevronRight size={17} /></button><button className="btn research-secondary" onClick={() => onOpen('library')}><BookOpen size={17} /> Ask your library <ChevronRight size={17} /></button></div>
  </section>;
}

function InlineText({ text, sources, onSource }: { text: string; sources: Source[]; onSource: (source: Source) => void }) {
  const tokens = text.split(/(\[S\d+\]|\*\*[^*]+\*\*|`[^`]+`)/g).filter(Boolean);
  return <>{tokens.map((token, i) => {
    const citation = /^\[(S\d+)\]$/.exec(token);
    if (citation) { const source = sources.find((s) => s.id === citation[1]); return source ? <button key={i} className="research-citation" onClick={() => onSource(source)} aria-label={`Open source ${source.id}`}>[{source.id.slice(1)}]</button> : <span key={i}>{token}</span>; }
    if (token.startsWith('**') && token.endsWith('**')) return <strong key={i}>{token.slice(2, -2)}</strong>;
    if (token.startsWith('`') && token.endsWith('`')) return <code key={i}>{token.slice(1, -1)}</code>;
    return <span key={i}>{token}</span>;
  })}</>;
}

function ArticleBody({ article, onSource }: { article: ResearchArticle; onSource: (source: Source) => void }) {
  const bodyMarkdown = article.markdown.replace(/\n#{1,3}\s+Sources\b[\s\S]*$/i, '');
  const lines = bodyMarkdown.replace(/\r/g, '').split('\n');
  const blocks: Array<{ type: 'heading' | 'paragraph' | 'list' | 'quote'; level?: number; text: string }> = [];
  let paragraph: string[] = []; let list: string[] = [];
  const flushParagraph = () => { if (paragraph.length) { blocks.push({ type: 'paragraph', text: paragraph.join(' ') }); paragraph = []; } };
  const flushList = () => { if (list.length) { blocks.push({ type: 'list', text: list.join('\n') }); list = []; } };
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) { flushParagraph(); flushList(); continue; }
    const heading = /^(#{1,3})\s+(.+)$/.exec(trimmed);
    if (heading) { flushParagraph(); flushList(); blocks.push({ type: 'heading', level: heading[1].length, text: heading[2] }); continue; }
    if (/^[-*]\s+/.test(trimmed)) { flushParagraph(); list.push(trimmed.replace(/^[-*]\s+/, '')); continue; }
    if (/^>\s?/.test(trimmed)) { flushParagraph(); flushList(); blocks.push({ type: 'quote', text: trimmed.replace(/^>\s?/, '') }); continue; }
    flushList(); paragraph.push(trimmed);
  }
  flushParagraph(); flushList();
  return <div className="research-article-body">{blocks.map((block, i) => {
    if (block.type === 'heading') { if (block.level === 1 && block.text.trim() === article.title.trim()) return null; const Tag = block.level === 1 ? 'h1' : block.level === 3 ? 'h3' : 'h2'; return <Tag key={i}><InlineText text={block.text} sources={article.sources} onSource={onSource} /></Tag>; }
    if (block.type === 'list') return <ul key={i}>{block.text.split('\n').map((item, j) => <li key={j}><InlineText text={item} sources={article.sources} onSource={onSource} /></li>)}</ul>;
    if (block.type === 'quote') return <blockquote key={i}><InlineText text={block.text} sources={article.sources} onSource={onSource} /></blockquote>;
    return <p key={i}><InlineText text={block.text} sources={article.sources} onSource={onSource} /></p>;
  })}</div>;
}

function SourceDialog({ source, onClose, claims = [] }: { source: Source; onClose: () => void; claims?: ResearchArticle['claims'] }) {
  const type: Record<string, string> = { peer_reviewed: 'Peer-reviewed research', government: 'Government publication', official_statistics: 'Official statistics', news: 'News reporting', expert_commentary: 'Expert commentary', other: 'Web source' };
  return <div className="research-modal-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}><section className="research-source-dialog" role="dialog" aria-modal="true" aria-labelledby="research-source-title"><header><span className="research-source-number">{source.id}</span><button className="icon-btn" onClick={onClose} aria-label="Close source"><X size={20} /></button></header><h2 id="research-source-title">{source.title}</h2><p className="research-source-meta">{source.author ? `${source.author} · ` : ''}{source.publisher} · {type[source.sourceType] ?? 'Web source'} · {fmtDate(source.publishedDate)}</p><div className="research-source-rating"><span>{source.quality} evidence</span><span>{Math.round(source.relevance * 100)}% relevance</span><span>{source.independent ? 'Independent source' : 'Related / derivative source'}</span></div><h3>Relevant material</h3><p>{source.excerpt || 'No excerpt was available from the retrieved page.'}</p><h3>Why it was used</h3><p>{source.rationale}</p>{claims.some((claim) => claim.supportingEvidence?.some((e) => e.sourceId === source.id)) && <><h3>Claims supported in this article</h3>{claims.filter((claim) => claim.supportingEvidence?.some((e) => e.sourceId === source.id)).map((claim, index) => <div className="research-evidence-claim" key={index}><p>{claim.text}</p>{claim.supportingEvidence?.filter((e) => e.sourceId === source.id).map((e, i) => <blockquote key={i}>“{e.excerpt}”</blockquote>)}{claim.verificationNote && <small>{claim.verificationNote}</small>}</div>)}</>}{source.duplicateOf && <p className="research-note">This source may repeat material from {source.duplicateOf} and is not counted as fully independent evidence.</p>}<a className="btn primary wide" href={source.url} target="_blank" rel="noreferrer">Open original source <ExternalLink size={16} /></a><p className="research-source-url">{source.url}</p></section></div>;
}

export function ResearchHomeSection({ onOpenProject, onExplore }: { onOpenProject: (projectId: string) => void; onExplore: () => void }) {
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [slide, setSlide] = useState(0);
  const carouselRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    let live = true; let timer: number | undefined;
    const refresh = async () => {
      try { const result = await apiGet<{ projects: ProjectSummary[] }>('/v1/research/projects'); if (live) setProjects(result.projects ?? []); }
      catch { /* Home research is optional; Wells remains available. */ }
      finally { if (live) setLoading(false); }
    };
    const onVisible = () => { if (document.visibilityState === 'visible') void refresh(); };
    void refresh(); timer = window.setInterval(() => { if (document.visibilityState === 'visible') void refresh(); }, 8000);
    window.addEventListener('focus', onVisible); document.addEventListener('visibilitychange', onVisible);
    return () => { live = false; if (timer !== undefined) window.clearInterval(timer); window.removeEventListener('focus', onVisible); document.removeEventListener('visibilitychange', onVisible); };
  }, []);
  const active = projects.filter((item) => ['queued', 'running'].includes(item.status));
  const recent = projects.filter((item) => !['queued', 'running'].includes(item.status)).slice(0, 5);
  const hasFreshResearch = projects.some((item) => Date.now() - new Date(item.updated_at).getTime() < 48 * 60 * 60 * 1000);
  const showInvite = !loading && active.length === 0 && !hasFreshResearch;
  const cards = active.length ? active : recent;
  const renderProject = (item: ProjectSummary) => <button key={item.id} className="research-project-row" onClick={() => onOpenProject(item.id)}><span className="research-project-mark"><FileText size={18} /></span><span className="research-project-copy"><strong>{item.title}</strong><small>{item.depth} · {fmtDate(item.updated_at)} · {stages[item.stage] ?? stages[item.status] ?? item.status}</small>{['queued', 'running'].includes(item.status) && <span className="research-mini-progress"><i style={{ width: `${item.progress}%` }} /></span>}</span><ChevronRight size={18} /></button>;
  if (loading) return null;
  if (showInvite) return <button type="button" className="research-home-notice" onClick={onExplore}><span className="research-notice-icon"><BookOpen size={21} /></span><span><strong>Curious about something?</strong><small>Explore a question and save what you discover.</small></span><ChevronRight size={19} /></button>;
  if (!cards.length) return null;
  const isActive = active.length > 0;
  const moveCarousel = (direction: number) => { const node = carouselRef.current; if (node) node.scrollBy({ left: direction * node.clientWidth, behavior: 'smooth' }); };
  return <section className="research-home-projects research-home-carousel" aria-label={isActive ? 'Pick up your research' : 'Recent research'}>
    <div className="research-section-heading"><div><span className="research-kicker">{isActive ? 'IN PROGRESS' : 'YOUR KNOWLEDGE, GROWING'}</span><h2>{isActive ? 'Pick up your research' : 'Continue exploring'}</h2></div><span className="research-home-caption">{isActive ? 'Live updates' : 'Recent research'}</span></div>
    <div ref={carouselRef} className="research-home-carousel-track" onScroll={(event) => { const node = event.currentTarget; setSlide(Math.min(cards.length - 1, Math.round(node.scrollLeft / Math.max(1, node.clientWidth)))); }}>{cards.map(renderProject)}</div>
    {cards.length > 1 && <div className="research-home-carousel-controls"><button type="button" className="link-btn" onClick={() => moveCarousel(-1)} aria-label="Previous research">‹</button><span>{slide + 1} / {cards.length}</span><button type="button" className="link-btn" onClick={() => moveCarousel(1)} aria-label="Next research">›</button></div>}
  </section>;
}

export function ResearchWorkspace({ onBack, initialTab = 'web', initialProjectId, initialPrompt, initialAudience, onOpenDocument, onListenDocument }: { onBack: () => void; initialTab?: ResearchTab; initialProjectId?: string; initialPrompt?: string; initialAudience?: string; onOpenDocument?: (docId: string) => void; onListenDocument?: (docId: string) => void }) {
  const [tab, setTab] = useState<ResearchTab>(initialTab);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [projectFilter, setProjectFilter] = useState<'all' | 'active' | 'completed' | 'attention'>('all');
  const [loadingList, setLoadingList] = useState(true);
  const [prompt, setPrompt] = useState('');
  const [depth, setDepth] = useState<ResearchDepth>('detailed');
  const [scope, setScope] = useState('');
  const [audience, setAudience] = useState('General reader');
  const [freshness, setFreshness] = useState('As appropriate to the topic');
  const [instructions, setInstructions] = useState('');
  const [brief, setBrief] = useState<ResearchBrief | null>(null);
  const [planning, setPlanning] = useState(false);
  const [starting, setStarting] = useState(false);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [pollKey, setPollKey] = useState(0);
  const [jobId, setJobId] = useState<string | null>(null);
  const [project, setProject] = useState<ResearchProject | null>(null);
  const [job, setJob] = useState<ResearchJob | null>(null);
  const [source, setSource] = useState<Source | null>(null);
  const [error, setError] = useState('');
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [answer, setAnswer] = useState<LibraryAnswer | null>(null);
  const [showComposer, setShowComposer] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [exploreTopic, setExploreTopic] = useState('');
  const [exploration, setExploration] = useState<TopicExploration | null>(null);
  const [exploring, setExploring] = useState(false);
  const [followupQuestion, setFollowupQuestion] = useState('');
  const [followupAnswer, setFollowupAnswer] = useState<{ answer: string; sourceIds: string[]; caveat: string } | null>(null);
  const [askingFollowup, setAskingFollowup] = useState(false);
  const [revisions, setRevisions] = useState<Array<{ id: string; version: number; article: ResearchArticle; created_at: string; provider?: string; model?: string }>>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [compareVersion, setCompareVersion] = useState<number | null>(null);
  const [updateInstructions, setUpdateInstructions] = useState('');
  const [showUpdate, setShowUpdate] = useState(false);
  const [showExport, setShowExport] = useState(false);
  const [exportNote, setExportNote] = useState('');
  const [updating, setUpdating] = useState(false);
  const [openingAction, setOpeningAction] = useState<'read' | 'listen' | null>(null);
  const [caveatsOpen, setCaveatsOpen] = useState(false);
  const playback = usePlayer();
  const active = !!job && (job.status === 'queued' || job.status === 'running');

  const loadProjects = async () => {
    try { const result = await apiGet<{ projects: ProjectSummary[] }>('/v1/research/projects'); setProjects(result.projects ?? []); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not load your research.'); }
    finally { setLoadingList(false); }
  };
  useEffect(() => { void loadProjects(); }, []);
  // Opening an article starts at its title, not wherever the list was scrolled to.
  useEffect(() => { if (projectId) { setCaveatsOpen(false); window.scrollTo(0, 0); } }, [projectId]);
  useEffect(() => { if (initialProjectId) { setProjectId(initialProjectId); setTab('web'); setShowComposer(false); } }, [initialProjectId]);
  useEffect(() => { if (initialPrompt?.trim()) { setPrompt(initialPrompt.trim()); setTab('web'); setProjectId(null); setShowComposer(true); setBrief(null); } }, [initialPrompt]);
  useEffect(() => { if (initialAudience) setAudience(initialAudience); }, [initialAudience]);

  useEffect(() => {
    if (!projectId) return;
    let alive = true; let timer: number | undefined;
    const refresh = async () => {
      try {
        const result = await apiGet<ProjectResponse>(`/v1/research/project?id=${encodeURIComponent(projectId)}`);
        if (!alive) return;
        setProject(result.project); setJob(result.job);
        if (result.job?.id) setJobId(result.job.id);
        if (['completed', 'failed', 'cancelled'].includes(result.project.status)) { if (timer !== undefined) window.clearInterval(timer); void loadProjects(); }
      } catch (e) { if (alive) setError(e instanceof Error ? e.message : 'Could not refresh research status.'); }
    };
    void refresh();
    timer = window.setInterval(() => { if (alive) void refresh(); }, 3000);
    return () => { alive = false; if (timer !== undefined) window.clearInterval(timer); };
  }, [projectId, pollKey]);

  const prepareOutline = async () => {
    setError(''); setPlanning(true); setBrief(null);
    try {
      const result = await apiPost<{ brief: ResearchBrief }>('/v1/research/outline', { prompt, depth, scope, audience, freshness, instructions });
      setBrief(result.brief);
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not prepare the outline.'); }
    finally { setPlanning(false); }
  };
  const startResearch = async () => {
    setError(''); setStarting(true);
    try {
      const result = await apiPost<{ projectId: string; jobId: string }>('/v1/research/jobs', { prompt, depth, scope, audience, freshness, instructions, ...(brief ? { brief } : {}) });
      setProjectId(result.projectId); setJobId(result.jobId); setProject(null); setJob({ id: result.jobId, project_id: result.projectId, status: 'queued', stage: 'queued', progress: 0, error: null, cancel_requested: false }); setShowComposer(false); setBrief(null); await loadProjects();
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not start research.'); }
    finally { setStarting(false); }
  };
  const cancel = async () => {
    if (!jobId) return;
    try { await apiPost('/v1/research/cancel', { jobId }); setJob((current) => current ? { ...current, cancel_requested: true } : current); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not cancel this research job.'); }
  };
  const retry = async () => {
    if (!project) return;
    setError(''); setSaveError('');
    setProject((current) => current ? { ...current, status: 'queued', stage: 'queued', progress: 0, error: null } : current);
    setJob((current) => current ? { ...current, status: 'queued', stage: 'queued', progress: 0, error: null, cancel_requested: false } : current);
    try { const result = await apiPost<{ projectId: string; jobId: string }>('/v1/research/retry', { projectId: project.id }); setProject((current) => current ? { ...current, status: 'queued', stage: 'queued', progress: 0, error: null } : current); setProjectId(result.projectId); setJobId(result.jobId); setJob({ id: result.jobId, project_id: result.projectId, status: 'queued', stage: 'queued', progress: 0, error: null, cancel_requested: false }); setPollKey((key) => key + 1); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not retry this research.'); }
  };
  const article = project?.article ?? null;
  useEffect(() => {
    if (!project || !article || project.active_revision < 1) return;
    let live = true;
    void apiPost<{ documentId: string }>('/v1/research/library-document', { projectId: project.id }).then(({ documentId }) => {
      if (live) {
        setProject((current) => current?.id === project.id ? { ...current, document_id: documentId } : current);
        void ensureDocumentLocal(documentId).catch(() => undefined);
      }
    }).catch((e) => { if (live) setSaveError(e instanceof Error ? e.message : 'Could not add this research article to your library.'); });
    return () => { live = false; };
  }, [project?.id, project?.active_revision, article?.markdown]);
  const materialiseArticleLocally = async (documentId: string): Promise<DocRecord> => {
    if (!project || !article) throw new Error('The research article is not ready yet.');
    const existing = await db.docs.get(documentId);
    const pages = [article.markdown];
    const cleanup = existing?.cleanup ?? { ...DEFAULT_CLEANUP };
    const parsed = parseStructure(cleanPages(pages, cleanup), { title: article.title, sourceType: 'md' });
    const now = Date.now();
    const local: DocRecord = {
      id: documentId, title: article.title, sourceType: 'md', wordCount: parsed.wordCount,
      durationMin: estimateMinutes(parsed.wordCount), readingMode: existing?.readingMode ?? 'clean',
      cleanup, report: analyze(pages), tags: [...new Set([...(existing?.tags ?? []), 'research'])],
      researchProjectId: project.id, researchRevision: project.active_revision, parsed,
      createdAt: existing?.createdAt ?? now, updatedAt: now, lastPlayedAt: existing?.lastPlayedAt,
    };
    await db.docs.put(local);
    const safeTitle = article.title.replace(/[^a-z0-9 -]/gi, '').trim().replace(/\s+/g, '-').slice(0, 72) || 'Research-article';
    await db.sources.put({ docId: documentId, pages, fileName: `${safeTitle}.md`, mime: 'text/markdown', blob: new Blob([article.markdown], { type: 'text/markdown' }) });
    await queueSync('documents', documentId);
    return local;
  };
  const ensureArticleLocal = async (): Promise<DocRecord> => {
    const currentProject = project;
    if (!currentProject || !article) throw new Error('The research article is not ready yet.');
    let documentId = currentProject.document_id ?? undefined;
    try {
      const linked = await apiPost<{ documentId: string }>('/v1/research/library-document', { projectId: currentProject.id });
      documentId = linked.documentId;
      setProject((current) => current?.id === currentProject.id ? { ...current, document_id: documentId } : current);
    } catch (e) {
      if (!documentId) throw e;
    }
    if (!documentId) throw new Error('Could not add this research article to your library.');
    try {
      const local = await ensureDocumentLocal(documentId);
      if (local && local.researchRevision === currentProject.active_revision) return local;
      if (local && !local.researchProjectId) return local;
    } catch { /* The article is already on screen; rebuild the local document below. */ }
    return materialiseArticleLocally(documentId);
  };
  const openArticleInReader = async () => {
    setSaveError(''); setOpeningAction('read');
    try { const local = await ensureArticleLocal(); onOpenDocument?.(local.id); }
    catch (e) { setSaveError(e instanceof Error ? e.message : 'Could not open the research article in your library.'); }
    finally { setOpeningAction(null); }
  };
  const listenToArticle = async () => {
    const activeHere = !!project?.document_id && playback.documentId === project.document_id;
    if (activeHere && (playback.status === 'playing' || playback.status === 'paused')) { player.toggle(); return; }
    player.prime();
    setSaveError(''); setOpeningAction('listen');
    try { const local = await ensureArticleLocal(); onListenDocument?.(local.id); }
    catch (e) { setSaveError(e instanceof Error ? e.message : 'Could not start listening to this research article.'); }
    finally { setOpeningAction(null); }
  };
  const openProject = async (id: string) => { setError(''); setProject(null); setJob(null); setProjectId(id); setTab('web'); setShowComposer(false); };
  const ask = async () => {
    setError(''); setAsking(true); setAnswer(null);
    try { setAnswer(await askLibrary(question)); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not ask your library.'); }
    finally { setAsking(false); }
  };
  const runExplore = async () => {
    setError(''); setExploring(true); setExploration(null);
    try { const result = await apiPost<{ exploration: TopicExploration }>('/v1/research/explore', { topic: exploreTopic }); setExploration(result.exploration); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not explore this topic.'); }
    finally { setExploring(false); }
  };
  const askAboutResearch = async () => {
    if (!project || !followupQuestion.trim()) return;
    setError(''); setAskingFollowup(true); setFollowupAnswer(null);
    try { const result = await apiPost<{ response: { answer: string; sourceIds: string[]; caveat: string } }>('/v1/research/followup', { projectId: project.id, question: followupQuestion }); setFollowupAnswer(result.response); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not answer this question.'); }
    finally { setAskingFollowup(false); }
  };
  const loadRevisions = async () => {
    if (!project) return;
    try { const result = await apiGet<{ revisions: typeof revisions }>(`/v1/research/revisions?id=${encodeURIComponent(project.id)}`); setRevisions(result.revisions ?? []); setHistoryOpen(true); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not load revision history.'); }
  };
  const updateResearch = async () => {
    if (!project || updateInstructions.trim().length < 5) return;
    setUpdating(true); setError('');
    try {
      const result = await apiPost<{ projectId: string; jobId: string }>('/v1/research/update', { projectId: project.id, instructions: updateInstructions });
      setJobId(result.jobId); setJob({ id: result.jobId, project_id: project.id, status: 'queued', stage: 'queued', progress: 0, error: null, cancel_requested: false });
      setProject((current) => current ? { ...current, status: 'queued', stage: 'queued', progress: 0, error: null } : current);
      setShowUpdate(false); setUpdateInstructions(''); setPollKey((key) => key + 1);
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not update this research.'); }
    finally { setUpdating(false); }
  };
  const exportMeta = () => ({ depth: project?.depth, revision: project?.active_revision });
  const printArticle = () => {
    if (!article) return;
    const html = buildResearchPrintHtml(article, exportMeta());
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
    const win = window.open(url, '_blank');
    if (win) { setExportNote('Print view opened in a new tab.'); setTimeout(() => URL.revokeObjectURL(url), 60_000); }
    else { URL.revokeObjectURL(url); downloadBlob(researchExportFilename(article, 'html'), new Blob([html], { type: 'text/html' })); setExportNote('Popup blocked, so a printable HTML file was downloaded instead.'); }
  };
  const wordCount = useMemo(() => article?.markdown.replace(/\n#{1,3}\s+Sources\b[\s\S]*$/i, '').trim().split(/\s+/).length ?? 0, [article?.markdown]);

  if (projectId && project) {
    return <section className="page research-workspace">
      <header className="page-head research-page-head"><button className="icon-btn" onClick={() => { setProjectId(null); setProject(null); setJob(null); void loadProjects(); }} aria-label="Back to research workspace"><ArrowLeft size={22} /></button><span className="research-kicker">MY RESEARCH</span><span className="research-status-chip">{project.status}</span></header>
      {article ? <>
        {active && <p className="research-note" role="status">A new research run is underway. Your previous completed revision remains available until the updated article is ready.</p>}
        <div className="research-article-header"><span className="research-kicker">{project.depth.toUpperCase()} RESEARCH · {fmtDate(article.researchedAt)}</span><h1>{article.title}</h1><p className="research-deck">{article.summary}</p><div className="research-article-meta"><span><Clock3 size={15} /> {readMinutes(article.markdown)} min read</span><span><FileText size={15} /> {wordCount.toLocaleString()} words</span><span><BookOpen size={15} /> {article.sources.length} sources</span><span>Revision {project.active_revision}</span></div><div className="hero-actions research-hero-actions" role="toolbar" aria-label="Research article actions">
          {(() => { const activeHere = !!project.document_id && playback.documentId === project.document_id; const playingHere = activeHere && playback.status === 'playing'; const loadingHere = openingAction === 'listen' || (activeHere && playback.status === 'loading'); return <button className="resume-pill" onClick={() => void listenToArticle()} disabled={loadingHere || openingAction === 'read' || !onListenDocument}>{playingHere ? <Pause size={18} aria-hidden /> : <Play size={18} fill="currentColor" aria-hidden />} {loadingHere ? 'Starting…' : playingHere ? 'Pause' : activeHere && playback.status === 'paused' ? 'Resume' : 'Listen'}</button>; })()}
          <button className="hero-read-btn" onClick={() => void openArticleInReader()} disabled={openingAction !== null}>{openingAction === 'read' ? <LoaderCircle size={17} className="research-spin" /> : <BookOpen size={17} />} {openingAction === 'read' ? 'Opening…' : 'Read'}</button>
          <ActionIconRow label="More article actions" actions={[
            { key: 'history', label: 'Revision history', caption: 'History', icon: <History size={22} aria-hidden />, onClick: () => void loadRevisions() },
            ...(['failed', 'cancelled'].includes(project.status) ? [{ key: 'retry', label: 'Retry update', caption: 'Retry', icon: <RotateCw size={22} aria-hidden />, onClick: () => void retry() }] : []),
            { key: 'export', label: 'Export, download or share article', caption: 'Export', icon: <Download size={22} aria-hidden />, pressed: showExport, active: showExport, onClick: () => setShowExport((v) => !v) },
            { key: 'update', label: 'Update research', caption: 'Update', icon: <RefreshCw size={22} aria-hidden />, disabled: active, pressed: showUpdate, active: showUpdate, onClick: () => setShowUpdate((v) => !v) },
          ] as ActionIcon[]} />
        </div>
        {showExport && <div className="research-update-panel" role="group" aria-label="Export research article">
          <div className="research-composer-actions">
            <button className="btn research-secondary" onClick={() => { downloadResearchPdf(article, exportMeta()); setExportNote('PDF downloading — formatted with headings, sources and dates. You can stay on this page.'); }}><FileDown size={16} /> PDF</button>
            <button className="btn research-secondary" onClick={() => { downloadTextFile(researchExportFilename(article, 'md'), buildResearchMarkdown(article, exportMeta()), 'text/markdown'); setExportNote('Markdown downloaded — includes brief, caveats, claim status and sources.'); }}><FileDown size={16} /> Markdown</button>
            <button className="btn research-secondary" onClick={() => { downloadTextFile(researchExportFilename(article, 'txt'), buildResearchPlainText(article, exportMeta()), 'text/plain'); setExportNote('Plain text downloaded.'); }}><FileText size={16} /> Plain text</button>
            <button className="btn research-secondary" onClick={printArticle}><Printer size={16} /> Print</button>
            <button className="btn research-secondary" onClick={() => void copyText(buildResearchMarkdown(article, exportMeta())).then((ok) => setExportNote(ok ? 'Article copied as Markdown.' : 'Copy failed — use Markdown download instead.'))}><Copy size={16} /> Copy</button>
            <button className="btn primary" onClick={() => void shareResearch(article, exportMeta()).then((r) => setExportNote(r === 'shared' ? 'Shared.' : r === 'copied' ? 'Sharing is unavailable in this browser, so the article was copied as Markdown instead.' : r === 'failed' ? 'Sharing and copying both failed — use PDF or Markdown download instead.' : 'Share cancelled — nothing was copied.'))}><Share2 size={16} /> Share</button>
          </div>
          {exportNote && <p className="hint" role="status">{exportNote}</p>}
        </div>}
        {showUpdate && <div className="research-update-panel"><label className="field">What should this revision investigate?<textarea className="text-input" rows={3} maxLength={1200} value={updateInstructions} onChange={(e) => setUpdateInstructions(e.target.value)} placeholder="For example: Include developments published since the previous research, verify whether the key statistics have changed, and add any new policy announcements." /></label><div className="research-composer-actions"><button className="btn research-secondary" onClick={() => setShowUpdate(false)}>Cancel</button><button className="btn primary" disabled={updating || updateInstructions.trim().length < 5} onClick={() => void updateResearch()}>{updating ? <LoaderCircle size={16} className="research-spin" /> : <RefreshCw size={16} />} Create new revision</button></div><p className="hint">The previous article remains preserved. This update creates a new revision rather than overwriting your research history.</p></div>}
        <p className="hint">The article is a standard Finishora document. Reading, listening, position, highlights, notes and library search use the existing document lifecycle.</p>
        {saveError && <p className="research-error" role="alert">{saveError}</p>}</div>
        {article.caveats.length > 0 && <aside className="research-caveats"><div className="research-caveats-head"><strong>Scope & evidence notes</strong><span className="research-caveats-count">{article.caveats.length} notes</span><button type="button" className="research-caveats-toggle" aria-expanded={caveatsOpen} aria-label={caveatsOpen ? 'Collapse scope and evidence notes' : 'Expand scope and evidence notes'} onClick={() => setCaveatsOpen((v) => !v)}><ChevronDown size={18} aria-hidden /></button></div>{caveatsOpen && <ul>{article.caveats.map((item, i) => <li key={i}>{item}</li>)}</ul>}</aside>}
        <ArticleBody article={article} onSource={setSource} />
        <section className="research-source-list"><h2>Sources & references</h2><p className="hint">Each numbered citation in the article opens the source record and its evidence notes.</p>{article.sources.map((item) => <button key={item.id} className="research-source-row" onClick={() => setSource(item)}><span className="research-source-number">{item.id}</span><span><strong>{item.title}</strong><small>{item.sourceType.replaceAll('_', ' ')} · {item.quality} evidence · {fmtDate(item.publishedDate)}</small></span><ChevronRight size={18} /></button>)}</section>
        <section className="research-followup"><div className="research-section-heading"><div><span className="research-kicker">GO DEEPER</span><h2>Ask about this research</h2></div><MessageCircle size={20} /></div><label className="field"><textarea className="text-input" rows={2} maxLength={1200} value={followupQuestion} onChange={(e) => setFollowupQuestion(e.target.value)} placeholder="What evidence supports the main conclusion? What remains uncertain?" /></label><button className="btn primary" disabled={askingFollowup || followupQuestion.trim().length < 3} onClick={() => void askAboutResearch()}>{askingFollowup ? <LoaderCircle size={16} className="research-spin" /> : <MessageCircle size={16} />} Ask about this article</button>{followupAnswer && <div className="research-followup-answer"><p><InlineText text={followupAnswer.answer} sources={article.sources} onSource={setSource} /></p><small>Sources: {followupAnswer.sourceIds.length ? followupAnswer.sourceIds.join(', ') : 'No source cited'}</small>{followupAnswer.caveat && <p className="hint">{followupAnswer.caveat}</p>}</div>}</section>
        {historyOpen && <section className="research-history"><div className="research-section-heading"><div><span className="research-kicker">PROJECT RECORD</span><h2>Revision history</h2></div><button className="icon-btn" onClick={() => setHistoryOpen(false)} aria-label="Close revision history"><X size={18} /></button></div>{revisions.map((revision) => <div className="research-revision-row" key={revision.id}><div><strong>Revision {revision.version}</strong><small>{fmtDate(revision.created_at)}{revision.provider ? ` · ${revision.provider}` : ''}{revision.model ? ` · ${revision.model}` : ''}</small><p>{revision.article.summary}</p></div>{revision.version !== project.active_revision && <button className="btn research-secondary" onClick={() => setCompareVersion(revision.version)}><GitCompare size={15} /> Compare</button>}</div>)}</section>}
        {compareVersion !== null && <section className="research-compare"><div className="research-section-heading"><h2>Revision comparison</h2><button className="icon-btn" onClick={() => setCompareVersion(null)} aria-label="Close comparison"><X size={18} /></button></div><p className="hint">Comparing revision {compareVersion} with current revision {project.active_revision}. Added and removed paragraphs are shown below.</p>{(() => { const old = revisions.find((r) => r.version === compareVersion)?.article.markdown ?? ''; const current = article.markdown; const oldLines = new Set(old.split(/\n+/).map((x) => x.trim()).filter(Boolean)); const currentLines = new Set(current.split(/\n+/).map((x) => x.trim()).filter(Boolean)); return <><div><strong>Added</strong>{[...currentLines].filter((line) => !oldLines.has(line)).slice(0, 30).map((line, i) => <p className="research-diff-added" key={i}>+ {line}</p>)}</div><div><strong>Removed</strong>{[...oldLines].filter((line) => !currentLines.has(line)).slice(0, 30).map((line, i) => <p className="research-diff-removed" key={i}>− {line}</p>)}</div></>; })()}</section>}
      </> : <div className="research-progress-card"><div className="research-progress-icon"><LoaderCircle size={23} className={active ? 'research-spin' : ''} /></div><span className="research-kicker">{project.depth.toUpperCase()} RESEARCH</span><h1>{stages[project.stage] ?? 'Your research project'}</h1><p>{project.prompt}</p><div className="research-progress-track"><span style={{ width: `${project.progress}%` }} /></div><div className="research-progress-meta"><span>{project.progress}%</span><span>{project.stage}</span></div>{project.error && <p className="research-error" role="alert">{project.error}</p>}{active && <button className="btn research-secondary" onClick={() => void cancel()}><Square size={15} /> {job?.cancel_requested ? 'Cancellation requested' : 'Cancel research'}</button>}{['failed', 'cancelled'].includes(project.status) && <button className="btn primary" onClick={() => void retry()}><RotateCw size={16} /> Try again</button>}</div>}
      {source && <SourceDialog source={source} onClose={() => setSource(null)} claims={article?.claims ?? []} />}
    </section>;
  }

  return <section className="page research-workspace">
    <header className="page-head"><button className="icon-btn" onClick={onBack} aria-label="Back to Wells"><ArrowLeft size={22} /></button><h1 className="sr-only">Wells</h1></header>
    <div className="research-workspace-intro"><span className="research-kicker">A QUIET PLACE TO INVESTIGATE</span><h2>Discover. Understand. Retain.</h2><p>Research new questions on the web, or find what your own library already knows.</p></div>
    <div className="research-tabs" role="tablist" aria-label="Wells capabilities"><button role="tab" aria-selected={tab === 'web'} className={tab === 'web' ? 'active' : ''} onClick={() => setTab('web')}><Search size={17} /> Research the web</button><button role="tab" aria-selected={tab === 'library'} className={tab === 'library' ? 'active' : ''} onClick={() => setTab('library')}><BookOpen size={17} /> Ask your library</button><button role="tab" aria-selected={tab === 'explore'} className={tab === 'explore' ? 'active' : ''} onClick={() => setTab('explore')}><Compass size={17} /> Explore a topic</button><button role="tab" aria-selected={tab === 'projects'} className={tab === 'projects' ? 'active' : ''} onClick={() => setTab('projects')}><History size={17} /> My research</button></div>
    {tab === 'web' ? <>
      <section className="research-start-card"><div className="research-card-heading"><span className="research-icon"><Sparkles size={20} /></span><div><h2>Start with a question</h2><p>Give Finishora a topic to investigate. Natural language is enough.</p></div></div>
        {!showComposer ? <button className="btn primary wide" onClick={() => setShowComposer(true)}>Start a research project <ChevronRight size={17} /></button> : <div className="research-composer">
          <label className="field">What do you want to understand?<textarea className="text-input research-prompt" value={prompt} onChange={(e) => { setPrompt(e.target.value); setBrief(null); }} placeholder="For example: How is artificial intelligence transforming education in Africa? Focus on Nigeria, Ghana and Kenya. Include recent developments, practical examples, challenges and opportunities." rows={5} maxLength={2000} /></label>
          <label className="field">Research depth<Select value={depth} onChange={(e) => { setDepth(e.target.value as ResearchDepth); setBrief(null); }}><option value="quick">Quick research</option><option value="detailed">Detailed research</option><option value="comprehensive">Comprehensive research</option></Select><span className="hint">{depthCopy[depth]}</span></label>
          <details className="research-optional"><summary>Refine the assignment <span>Optional</span></summary><div className="research-optional-fields"><label className="field">Scope<input className="text-input" value={scope} onChange={(e) => setScope(e.target.value)} placeholder="Countries, industries, people or periods" maxLength={500} /></label><label className="field">Audience<Select value={audience} onChange={(e) => setAudience(e.target.value)}><option>General reader</option><option>Student</option><option>Professional</option><option>Academic</option></Select></label><label className="field">Freshness<Select value={freshness} onChange={(e) => setFreshness(e.target.value)}><option>As appropriate to the topic</option><option>Prioritise current developments</option><option>Historical research; no recency preference</option></Select></label><label className="field">Additional instructions<textarea className="text-input" value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder="Perspectives to include, exclusions, preferred evidence…" rows={3} maxLength={1200} /></label></div></details>
          {brief && <section className="research-outline-review"><div className="research-outline-heading"><ListChecks size={18} /><div><strong>Review your outline</strong><p>Adjust the section headings before research begins.</p></div></div><label className="field">Working title<input className="text-input" value={brief.workingTitle} onChange={(e) => setBrief({ ...brief, workingTitle: e.target.value })} /></label>{brief.sections.map((section, index) => <label className="field" key={index}>Section {index + 1}<input className="text-input" value={section.heading} onChange={(e) => setBrief({ ...brief, sections: brief.sections.map((s, i) => i === index ? { ...s, heading: e.target.value } : s) })} /><span className="hint">{section.purpose}</span></label>)}</section>}
          <div className="research-composer-actions"><button className="btn research-secondary" disabled={planning || starting || prompt.trim().length < 8} onClick={() => void prepareOutline()}>{planning ? <LoaderCircle className="research-spin" size={16} /> : <ListChecks size={16} />} {planning ? 'Preparing outline' : 'Prepare outline'}</button><button className="btn primary" disabled={starting || planning || prompt.trim().length < 8} onClick={() => void startResearch()}>{starting ? <LoaderCircle className="research-spin" size={16} /> : <Sparkles size={16} />} {starting ? 'Starting' : 'Start research'}</button></div>
          <button className="link-btn" onClick={() => { setShowComposer(false); setBrief(null); }}>Close composer</button>
        </div>}
      </section>
    </> : tab === 'library' ? <section className="research-library-card"><div className="research-card-heading"><span className="research-icon"><BookOpen size={20} /></span><div><h2>Ask your library</h2><p>Answers are grounded in your imported documents, with links to the passages they come from.</p></div></div><label className="field">What would you like to find out?<textarea className="text-input research-prompt" value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="What do my books say about discipline? Compare these authors' views on leadership…" rows={3} maxLength={400} /></label><button className="btn primary wide" disabled={asking || question.trim().length < 3} onClick={() => void ask()}>{asking ? <LoaderCircle size={16} className="research-spin" /> : <Search size={16} />} {asking ? 'Searching your library' : 'Ask your library'}</button>{answer && <div className="research-library-answer"><span className="research-kicker">{answer.found ? 'FROM YOUR LIBRARY' : 'NO MATCH FOUND'}</span><p>{answer.answer}</p>{answer.citations.map((citation, i) => <div className="research-library-citation" key={`${citation.documentId}-${citation.blockId}-${i}`}><strong>{citation.documentTitle}</strong><small>{citation.sectionTitle || 'Document passage'}</small><blockquote>{citation.snippet}</blockquote></div>)}</div>}</section> : tab === 'explore' ? <section className="research-explore-card"><div className="research-card-heading"><span className="research-icon"><Compass size={20} /></span><div><h2>Explore a topic</h2><p>Start with a subject, then discover important questions, related fields, perspectives and useful reading directions.</p></div></div><label className="field">What are you curious about?<input className="text-input" value={exploreTopic} onChange={(e) => setExploreTopic(e.target.value)} maxLength={300} placeholder="Consciousness, battery technology, African education…" /></label><button className="btn primary wide" disabled={exploring || exploreTopic.trim().length < 2} onClick={() => void runExplore()}>{exploring ? <LoaderCircle size={16} className="research-spin" /> : <Compass size={16} />} Explore topic</button>{exploration && <div className="research-topic-map"><span className="research-kicker">TOPIC MAP</span><h2>{exploration.topic}</h2><p>{exploration.overview}</p>{([['Important questions', exploration.questions], ['Related topics', exploration.relatedTopics], ['Different perspectives', exploration.perspectives], ['Researchers to investigate', exploration.researchers], ['Suggested reading directions', exploration.readingDirections]] as Array<[string,string[]]>).map(([heading, items]) => items.length > 0 && <section key={heading}><h3>{heading}</h3><div className="research-topic-chips">{items.map((item) => <button className="research-topic-chip" key={item} onClick={() => { setPrompt(`${exploration.topic}: ${item}`); setDepth('detailed'); setBrief(null); setTab('web'); setShowComposer(true); }}>{item}<ChevronRight size={14} /></button>)}</div></section>)}<section><h3>Starting sources</h3>{exploration.sources.map((source) => <a className="research-topic-source" key={source.url} href={source.url} target="_blank" rel="noreferrer"><strong>{source.title}</strong><small>{source.publisher}</small><span>{source.excerpt}</span></a>)}</section></div>}</section> : <section className="research-projects"><div className="research-section-heading"><div><span className="research-kicker">YOUR KNOWLEDGE, GROWING</span><h2>My research</h2></div><button className="link-btn" onClick={() => void loadProjects()}>Refresh</button></div><div className="research-project-filters">{([['all','All'],['active','In progress'],['completed','Completed'],['attention','Needs attention']] as Array<[typeof projectFilter,string]>).map(([key,label]) => <button key={key} className={projectFilter === key ? 'active' : ''} onClick={() => setProjectFilter(key)}>{label}</button>)}</div>{loadingList ? <p className="hint">Loading your research…</p> : projects.filter((item) => projectFilter === 'all' || (projectFilter === 'active' && ['queued','running'].includes(item.status)) || (projectFilter === 'completed' && item.status === 'completed') || (projectFilter === 'attention' && ['failed','cancelled'].includes(item.status))).length ? <div className="research-project-list">{projects.filter((item) => projectFilter === 'all' || (projectFilter === 'active' && ['queued','running'].includes(item.status)) || (projectFilter === 'completed' && item.status === 'completed') || (projectFilter === 'attention' && ['failed','cancelled'].includes(item.status))).map((item) => <button key={item.id} className="research-project-row" onClick={() => void openProject(item.id)}><span className="research-project-mark"><FileText size={18} /></span><span className="research-project-copy"><strong>{item.title}</strong><small>{item.depth} · {fmtDate(item.updated_at)} · {stages[item.stage] ?? stages[item.status] ?? item.status}</small>{(item.status === 'queued' || item.status === 'running') && <span className="research-mini-progress"><i style={{ width: `${item.progress}%` }} /></span>}</span><ChevronRight size={18} /></button>)}</div> : <div className="research-empty"><BookOpen size={22} /><strong>Your research will live here.</strong><p>{projectFilter === 'all' ? 'Every completed investigation is saved with its article, sources and revision history.' : 'There are no projects in this view yet.'}</p></div>}</section>}
    {error && <p className="research-error" role="alert">{error}</p>}
  </section>;
}