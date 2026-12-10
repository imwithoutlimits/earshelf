import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeft, BookOpen, ChevronRight, Clock3, ExternalLink, FileText, ListChecks, LoaderCircle, RotateCw, Search, Sparkles, Square, X } from 'lucide-react';
import { apiGet, apiPost } from '../supabase';
import { db } from '../db';
import { syncNow } from '../sync';
import { askLibrary, type LibraryAnswer } from '../semantic';
import type { ResearchBrief, ResearchDepth, ResearchArticle } from './researchTypes';
import './research.css';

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

function SourceDialog({ source, onClose }: { source: Source; onClose: () => void }) {
  const type: Record<string, string> = { peer_reviewed: 'Peer-reviewed research', government: 'Government publication', official_statistics: 'Official statistics', news: 'News reporting', expert_commentary: 'Expert commentary', other: 'Web source' };
  return <div className="research-modal-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}><section className="research-source-dialog" role="dialog" aria-modal="true" aria-labelledby="research-source-title"><header><span className="research-source-number">{source.id}</span><button className="icon-btn" onClick={onClose} aria-label="Close source"><X size={20} /></button></header><h2 id="research-source-title">{source.title}</h2><p className="research-source-meta">{source.author ? `${source.author} · ` : ''}{source.publisher} · {type[source.sourceType] ?? 'Web source'} · {fmtDate(source.publishedDate)}</p><div className="research-source-rating"><span>{source.quality} evidence</span><span>{Math.round(source.relevance * 100)}% relevance</span><span>{source.independent ? 'Independent source' : 'Related / derivative source'}</span></div><h3>Relevant material</h3><p>{source.excerpt || 'No excerpt was available from the retrieved page.'}</p><h3>Why it was used</h3><p>{source.rationale}</p>{source.duplicateOf && <p className="research-note">This source may repeat material from {source.duplicateOf} and is not counted as fully independent evidence.</p>}<a className="btn primary wide" href={source.url} target="_blank" rel="noreferrer">Open original source <ExternalLink size={16} /></a><p className="research-source-url">{source.url}</p></section></div>;
}

export function ResearchHomeSection({ onOpenProject }: { onOpenProject: (projectId: string) => void }) {
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let live = true;
    void apiGet<{ projects: ProjectSummary[] }>('/v1/research/projects').then((result) => { if (live) setProjects((result.projects ?? []).slice(0, 3)); }).catch(() => { /* Research is optional on Home; Wells still exposes the full workspace and its errors. */ }).finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, []);
  if (loading || !projects.length) return null;
  return <section className="research-home-projects" aria-label="Continue your research"><div className="research-section-heading"><div><span className="research-kicker">YOUR KNOWLEDGE, GROWING</span><h2>Continue exploring</h2></div><span className="research-home-caption">Recent research</span></div><div className="research-project-list">{projects.map((item) => <button key={item.id} className="research-project-row" onClick={() => onOpenProject(item.id)}><span className="research-project-mark"><FileText size={18} /></span><span className="research-project-copy"><strong>{item.title}</strong><small>{item.depth} · {fmtDate(item.updated_at)} · {stages[item.stage] ?? stages[item.status] ?? item.status}</small>{(item.status === 'queued' || item.status === 'running') && <span className="research-mini-progress"><i style={{ width: `${item.progress}%` }} /></span>}</span><ChevronRight size={18} /></button>)}</div></section>;
}

export function ResearchWorkspace({ onBack, initialTab = 'web', initialProjectId, onOpenDocument }: { onBack: () => void; initialTab?: 'web' | 'library'; initialProjectId?: string; onOpenDocument?: (docId: string) => void }) {
  const [tab, setTab] = useState<'web' | 'library'>(initialTab);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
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
  const [showProjects, setShowProjects] = useState(true);
  const [saveError, setSaveError] = useState('');
  const savedResearchDoc = useLiveQuery(() => project?.document_id ? db.docs.get(project.document_id) : undefined, [project?.document_id]);
  const active = !!job && (job.status === 'queued' || job.status === 'running');

  const loadProjects = async () => {
    try { const result = await apiGet<{ projects: ProjectSummary[] }>('/v1/research/projects'); setProjects(result.projects ?? []); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not load your research.'); }
    finally { setLoadingList(false); }
  };
  useEffect(() => { void loadProjects(); }, []);
  useEffect(() => { if (initialProjectId) { setProjectId(initialProjectId); setTab('web'); setShowComposer(false); } }, [initialProjectId]);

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
    try { const result = await apiPost<{ projectId: string; jobId: string }>('/v1/research/retry', { projectId: project.id }); setProject(null); setProjectId(result.projectId); setJobId(result.jobId); setJob({ id: result.jobId, project_id: result.projectId, status: 'queued', stage: 'queued', progress: 0, error: null, cancel_requested: false }); setPollKey((key) => key + 1); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not retry this research.'); }
  };
  const article = project?.article ?? null;
  useEffect(() => {
    if (!project || !article || project.active_revision < 1) return;
    let live = true;
    void apiPost<{ documentId: string }>('/v1/research/library-document', { projectId: project.id }).then(({ documentId }) => {
      if (live) {
        setProject((current) => current?.id === project.id ? { ...current, document_id: documentId } : current);
        void syncNow(true);
      }
    }).catch((e) => { if (live) setSaveError(e instanceof Error ? e.message : 'Could not add this research article to your library.'); });
    return () => { live = false; };
  }, [project?.id, project?.active_revision, article?.markdown]);
  const openArticleInReader = async () => {
    const currentProject = project;
    if (!currentProject) return;
    setSaveError('');
    try {
      const linked = await apiPost<{ documentId: string }>('/v1/research/library-document', { projectId: currentProject.id });
      const documentId = linked.documentId;
      setProject((current) => current?.id === currentProject.id ? { ...current, document_id: documentId } : current);
      if (!savedResearchDoc) await syncNow(true);
      const local = await db.docs.get(documentId);
      if (!local) throw new Error('The article is saved to your account, but this device has not downloaded it yet. Check your connection and try again.');
      onOpenDocument?.(local.id);
    } catch (e) { setSaveError(e instanceof Error ? e.message : 'Could not open the research article in your library.'); }
  };
  const openProject = async (id: string) => { setError(''); setProject(null); setJob(null); setProjectId(id); setTab('web'); setShowComposer(false); };
  const ask = async () => {
    setError(''); setAsking(true); setAnswer(null);
    try { setAnswer(await askLibrary(question)); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not ask your library.'); }
    finally { setAsking(false); }
  };
  const wordCount = useMemo(() => article?.markdown.replace(/\n#{1,3}\s+Sources\b[\s\S]*$/i, '').trim().split(/\s+/).length ?? 0, [article?.markdown]);

  if (projectId && project) {
    return <section className="page research-workspace">
      <header className="page-head research-page-head"><button className="icon-btn" onClick={() => { setProjectId(null); setProject(null); setJob(null); void loadProjects(); }} aria-label="Back to research workspace"><ArrowLeft size={22} /></button><span className="research-kicker">MY RESEARCH</span><span className="research-status-chip">{project.status}</span></header>
      {article ? <>
        {active && <p className="research-note" role="status">A new research run is underway. Your previous completed revision remains available until the updated article is ready.</p>}
        <div className="research-article-header"><span className="research-kicker">{project.depth.toUpperCase()} RESEARCH · {fmtDate(article.researchedAt)}</span><h1>{article.title}</h1><p className="research-deck">{article.summary}</p><div className="research-article-meta"><span><Clock3 size={15} /> {readMinutes(article.markdown)} min read</span><span><FileText size={15} /> {wordCount.toLocaleString()} words</span><span><BookOpen size={15} /> {article.sources.length} sources</span><span>Revision {project.active_revision}</span></div><div className="research-article-actions"><button className="btn primary" onClick={() => void openArticleInReader()} disabled={!project.document_id && !saveError}>{savedResearchDoc ? 'Open in EarShelf reader' : project.document_id ? 'Open in EarShelf reader' : saveError ? 'Retry library preparation' : 'Preparing your library document…'} <ChevronRight size={17} /></button><p className="hint">Completed research is added to your library automatically and syncs across devices. Your project and source history remain in Wells; the article becomes a normal EarShelf document for reading, listening and annotation.</p>{saveError && <p className="research-error" role="alert">{saveError}</p>}</div></div>
        {article.caveats.length > 0 && <aside className="research-caveats"><strong>Scope & evidence notes</strong><ul>{article.caveats.map((item, i) => <li key={i}>{item}</li>)}</ul></aside>}
        <ArticleBody article={article} onSource={setSource} />
        <section className="research-source-list"><h2>Sources & references</h2><p className="hint">Each numbered citation in the article opens the source record and its evidence notes.</p>{article.sources.map((item) => <button key={item.id} className="research-source-row" onClick={() => setSource(item)}><span className="research-source-number">{item.id}</span><span><strong>{item.title}</strong><small>{item.sourceType.replaceAll('_', ' ')} · {item.quality} evidence · {fmtDate(item.publishedDate)}</small></span><ChevronRight size={18} /></button>)}</section>
      </> : <div className="research-progress-card"><div className="research-progress-icon"><LoaderCircle size={23} className={active ? 'research-spin' : ''} /></div><span className="research-kicker">{project.depth.toUpperCase()} RESEARCH</span><h1>{stages[project.stage] ?? 'Your research project'}</h1><p>{project.prompt}</p><div className="research-progress-track"><span style={{ width: `${project.progress}%` }} /></div><div className="research-progress-meta"><span>{project.progress}%</span><span>{project.stage}</span></div>{project.error && <p className="research-error" role="alert">{project.error}</p>}{active && <button className="btn research-secondary" onClick={() => void cancel()}><Square size={15} /> {job?.cancel_requested ? 'Cancellation requested' : 'Cancel research'}</button>}{['failed', 'cancelled'].includes(project.status) && <button className="btn primary" onClick={() => void retry()}><RotateCw size={16} /> Try again</button>}</div>}
      {source && <SourceDialog source={source} onClose={() => setSource(null)} />}
    </section>;
  }

  return <section className="page research-workspace">
    <header className="page-head"><button className="icon-btn" onClick={onBack} aria-label="Back to Wells"><ArrowLeft size={22} /></button><h1>Wells</h1></header>
    <div className="research-workspace-intro"><span className="research-kicker">A QUIET PLACE TO INVESTIGATE</span><h2>Discover. Understand. Retain.</h2><p>Research new questions on the web, or find what your own library already knows.</p></div>
    <div className="research-tabs" role="tablist" aria-label="Wells capabilities"><button role="tab" aria-selected={tab === 'web'} className={tab === 'web' ? 'active' : ''} onClick={() => setTab('web')}><Search size={17} /> Research the web</button><button role="tab" aria-selected={tab === 'library'} className={tab === 'library' ? 'active' : ''} onClick={() => setTab('library')}><BookOpen size={17} /> Ask your library</button></div>
    {tab === 'web' ? <>
      <section className="research-start-card"><div className="research-card-heading"><span className="research-icon"><Sparkles size={20} /></span><div><h2>Start with a question</h2><p>Give EarShelf a topic to investigate. Natural language is enough.</p></div></div>
        {!showComposer ? <button className="btn primary wide" onClick={() => setShowComposer(true)}>Start a research project <ChevronRight size={17} /></button> : <div className="research-composer">
          <label className="field">What do you want to understand?<textarea className="text-input research-prompt" value={prompt} onChange={(e) => { setPrompt(e.target.value); setBrief(null); }} placeholder="For example: How is artificial intelligence transforming education in Africa? Focus on Nigeria, Ghana and Kenya. Include recent developments, practical examples, challenges and opportunities." rows={5} maxLength={2000} /></label>
          <label className="field">Research depth<select className="text-input" value={depth} onChange={(e) => { setDepth(e.target.value as ResearchDepth); setBrief(null); }}><option value="quick">Quick research</option><option value="detailed">Detailed research</option><option value="comprehensive">Comprehensive research</option></select><span className="hint">{depthCopy[depth]}</span></label>
          <details className="research-optional"><summary>Refine the assignment <span>Optional</span></summary><div className="research-optional-fields"><label className="field">Scope<input className="text-input" value={scope} onChange={(e) => setScope(e.target.value)} placeholder="Countries, industries, people or periods" maxLength={500} /></label><label className="field">Audience<select className="text-input" value={audience} onChange={(e) => setAudience(e.target.value)}><option>General reader</option><option>Student</option><option>Professional</option><option>Academic</option></select></label><label className="field">Freshness<select className="text-input" value={freshness} onChange={(e) => setFreshness(e.target.value)}><option>As appropriate to the topic</option><option>Prioritise current developments</option><option>Historical research; no recency preference</option></select></label><label className="field">Additional instructions<textarea className="text-input" value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder="Perspectives to include, exclusions, preferred evidence…" rows={3} maxLength={1200} /></label></div></details>
          {brief && <section className="research-outline-review"><div className="research-outline-heading"><ListChecks size={18} /><div><strong>Review your outline</strong><p>Adjust the section headings before research begins.</p></div></div><label className="field">Working title<input className="text-input" value={brief.workingTitle} onChange={(e) => setBrief({ ...brief, workingTitle: e.target.value })} /></label>{brief.sections.map((section, index) => <label className="field" key={index}>Section {index + 1}<input className="text-input" value={section.heading} onChange={(e) => setBrief({ ...brief, sections: brief.sections.map((s, i) => i === index ? { ...s, heading: e.target.value } : s) })} /><span className="hint">{section.purpose}</span></label>)}</section>}
          <div className="research-composer-actions"><button className="btn research-secondary" disabled={planning || starting || prompt.trim().length < 8} onClick={() => void prepareOutline()}>{planning ? <LoaderCircle className="research-spin" size={16} /> : <ListChecks size={16} />} {planning ? 'Preparing outline' : 'Prepare outline'}</button><button className="btn primary" disabled={starting || planning || prompt.trim().length < 8} onClick={() => void startResearch()}>{starting ? <LoaderCircle className="research-spin" size={16} /> : <Sparkles size={16} />} {starting ? 'Starting' : 'Start research'}</button></div>
          <button className="link-btn" onClick={() => { setShowComposer(false); setBrief(null); }}>Close composer</button>
        </div>}
      </section>
      <section className="research-projects"><div className="research-section-heading"><div><span className="research-kicker">YOUR KNOWLEDGE, GROWING</span><h2>My research</h2></div><button className="link-btn" onClick={() => setShowProjects((v) => !v)}>{showProjects ? 'Hide' : 'Show'}</button></div>
        {showProjects && (loadingList ? <p className="hint">Loading your research…</p> : projects.length ? <div className="research-project-list">{projects.map((item) => <button key={item.id} className="research-project-row" onClick={() => void openProject(item.id)}><span className="research-project-mark"><FileText size={18} /></span><span className="research-project-copy"><strong>{item.title}</strong><small>{item.depth} · {fmtDate(item.updated_at)} · {stages[item.stage] ?? stages[item.status] ?? item.status}</small>{(item.status === 'queued' || item.status === 'running') && <span className="research-mini-progress"><i style={{ width: `${item.progress}%` }} /></span>}</span><ChevronRight size={18} /></button>)}</div> : <div className="research-empty"><BookOpen size={22} /><strong>Your research will live here.</strong><p>Every completed investigation is saved with its article, sources and research history.</p></div>)}
      </section>
    </> : <section className="research-library-card"><div className="research-card-heading"><span className="research-icon"><BookOpen size={20} /></span><div><h2>Ask your library</h2><p>Answers are grounded in your imported documents, with links to the passages they come from.</p></div></div><label className="field">What would you like to find out?<textarea className="text-input research-prompt" value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="What do my books say about discipline? Compare these authors' views on leadership…" rows={3} maxLength={400} /></label><button className="btn primary wide" disabled={asking || question.trim().length < 3} onClick={() => void ask()}>{asking ? <LoaderCircle size={16} className="research-spin" /> : <Search size={16} />} {asking ? 'Searching your library' : 'Ask your library'}</button>{answer && <div className="research-library-answer"><span className="research-kicker">{answer.found ? 'FROM YOUR LIBRARY' : 'NO MATCH FOUND'}</span><p>{answer.answer}</p>{answer.citations.map((citation, i) => <div className="research-library-citation" key={`${citation.documentId}-${citation.blockId}-${i}`}><strong>{citation.documentTitle}</strong><small>{citation.sectionTitle || 'Document passage'}</small><blockquote>{citation.snippet}</blockquote></div>)}</div>}</section>}
    {error && <p className="research-error" role="alert">{error}</p>}
  </section>;
}
