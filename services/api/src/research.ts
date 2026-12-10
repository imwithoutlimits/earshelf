import { randomUUID } from 'node:crypto';
import { rest, storageUpload } from './supa.ts';
import { analyze, cleanPages, DEFAULT_CLEANUP, estimateMinutes, parseStructure } from '../../../packages/core/src/index.ts';
import { getAiProvider } from './ai/provider.ts';
import { buildResearchArticle, type ResearchBrief, type ResearchDepth, type ResearchArticle } from './ai/research.ts';

export interface ResearchJobRow { id: string; project_id: string; user_id: string; status: string; stage: string; progress: number; error: string | null; cancel_requested: boolean; allow_gemini: boolean; created_at: string; updated_at: string }
interface ResearchProjectRow { id: string; document_id?: string | null; user_id: string; title: string; prompt: string; depth: ResearchDepth; scope: string; audience: string; freshness: string; instructions: string; status: string; stage: string; progress: number; brief: ResearchBrief | null; article: ResearchArticle | null; active_revision: number; created_at: string; updated_at: string; completed_at: string | null; error: string | null }
let workerStarted = false;
let workerBusy = false;

const one = <T,>(rows: T[]): T | null => rows[0] ?? null;
export async function createResearchJob(input: { userId: string; prompt: string; depth: ResearchDepth; scope: string; audience: string; freshness: string; instructions: string; brief?: ResearchBrief; allowGemini: boolean; provider?: string; model?: string }) {
  const id = randomUUID(); const jobId = randomUUID(); const now = new Date().toISOString();
  const project = {
    id, user_id: input.userId, product: 'earshelf', title: input.brief?.workingTitle || input.prompt.slice(0, 120), prompt: input.prompt,
    depth: input.depth, scope: input.scope, audience: input.audience, freshness: input.freshness, instructions: input.instructions,
    status: 'queued', stage: 'queued', progress: 0, brief: input.brief ?? null, article: null, active_revision: 0, error: null, created_at: now, updated_at: now,
  };
  await rest('research_projects', { method: 'POST', body: project, prefer: 'return=minimal' });
  try { await rest('research_jobs', { method: 'POST', body: { id: jobId, project_id: id, user_id: input.userId, product: 'earshelf', status: 'queued', stage: 'queued', progress: 0, error: null, cancel_requested: false, allow_gemini: input.allowGemini, provider: input.provider ?? null, model: input.model ?? null }, prefer: 'return=minimal' }); }
  catch (error) { await rest(`research_projects?id=eq.${id}&user_id=eq.${input.userId}`, { method: 'DELETE', prefer: 'return=minimal' }).catch(() => {}); throw error; }
  return { projectId: id, jobId };
}

export async function listResearchProjects(userId: string) {
  return rest<ResearchProjectRow[]>(`research_projects?user_id=eq.${userId}&product=eq.earshelf&select=id,title,prompt,depth,status,stage,progress,active_revision,created_at,updated_at,completed_at,error&order=updated_at.desc&limit=50`);
}
export async function getResearchProject(userId: string, id: string) {
  const project = one(await rest<ResearchProjectRow[]>(`research_projects?id=eq.${id}&user_id=eq.${userId}&product=eq.earshelf&select=*`));
  if (!project) return null;
  const revision = project.active_revision ? one(await rest<Array<{ id: string; version: number; article: ResearchArticle; created_at: string }>>(`research_revisions?project_id=eq.${id}&version=eq.${project.active_revision}&select=id,version,article,created_at`)) : null;
  const sources = revision ? await rest<Array<Record<string, unknown>>>(`research_sources?revision_id=eq.${revision.id}&select=source_id,title,url,published_date,author,publisher,source_type,evidence_quality,relevance,rationale,excerpt,independent,duplicate_of&order=source_id.asc`) : [];
  const claims = revision ? await rest<Array<Record<string, unknown>>>(`research_claims?revision_id=eq.${revision.id}&select=claim_text,source_ids,verification_status,verification_note&order=created_at.asc`) : [];
  return { ...project, revision, sources, claims };
}
export async function getResearchJob(userId: string, id: string) {
  return one(await rest<ResearchJobRow[]>(`research_jobs?id=eq.${id}&user_id=eq.${userId}&select=*`));
}
export async function getLatestResearchJob(userId: string, projectId: string) {
  return one(await rest<ResearchJobRow[]>(`research_jobs?project_id=eq.${projectId}&user_id=eq.${userId}&select=*&order=created_at.desc&limit=1`));
}
export async function cancelResearchJob(userId: string, id: string) {
  const queued = await rest<ResearchJobRow[]>(`research_jobs?id=eq.${id}&user_id=eq.${userId}&status=eq.queued`, { method: 'PATCH', body: { status: 'cancelled', stage: 'cancelled', error: 'Research cancelled before it began.' }, prefer: 'return=representation' });
  if (queued.length) {
    await rest(`research_projects?id=eq.${queued[0].project_id}&user_id=eq.${userId}`, { method: 'PATCH', body: { status: 'cancelled', stage: 'cancelled', error: 'Research cancelled before it began.' }, prefer: 'return=minimal' });
    return queued;
  }
  return rest<ResearchJobRow[]>(`research_jobs?id=eq.${id}&user_id=eq.${userId}&status=eq.running`, { method: 'PATCH', body: { cancel_requested: true }, prefer: 'return=representation' });
}
export async function retryResearchProject(userId: string, projectId: string, allowGemini: boolean, provider?: string, model?: string) {
  const project = one(await rest<ResearchProjectRow[]>(`research_projects?id=eq.${projectId}&user_id=eq.${userId}&product=eq.earshelf&select=*`));
  if (!project) return null;
  const jobId = randomUUID();
  await rest('research_jobs', { method: 'POST', body: { id: jobId, project_id: project.id, user_id: userId, product: 'earshelf', status: 'queued', stage: 'queued', progress: 0, error: null, cancel_requested: false, allow_gemini: allowGemini, provider: provider ?? null, model: model ?? null }, prefer: 'return=minimal' });
  await rest(`research_projects?id=eq.${projectId}&user_id=eq.${userId}`, { method: 'PATCH', body: { status: 'queued', stage: 'queued', progress: 0, error: null }, prefer: 'return=minimal' });
  return { projectId, jobId };
}

async function setStage(job: ResearchJobRow, stage: string, progress: number) {
  await rest(`research_jobs?id=eq.${job.id}`, { method: 'PATCH', body: { stage, progress, status: 'running', error: null }, prefer: 'return=minimal' });
  await rest(`research_projects?id=eq.${job.project_id}`, { method: 'PATCH', body: { stage, progress, status: 'running', updated_at: new Date().toISOString() }, prefer: 'return=minimal' });
  const latest = one(await rest<Array<{ cancel_requested: boolean }>>(`research_jobs?id=eq.${job.id}&select=cancel_requested`));
  if (latest?.cancel_requested) throw new Error('RESEARCH_CANCELLED');
}

export async function ensureResearchLibraryDocument(userId: string, projectId: string, article: ResearchArticle, version: number): Promise<string> {
  const project = one(await rest<Array<{ document_id: string | null }>>(`research_projects?id=eq.${projectId}&user_id=eq.${userId}&product=eq.earshelf&select=document_id`));
  if (!project) throw new Error('Research project was not found while preparing its library document.');
  const documentId = project.document_id ?? projectId;
  const existingDocument = one(await rest<Array<{ id: string }>>(`documents?id=eq.${documentId}&user_id=eq.${userId}&deleted_at=is.null&select=id&limit=1`));
  if (!existingDocument) {
    const pages = [article.markdown];
    const cleanup = { ...DEFAULT_CLEANUP };
    const parsed = parseStructure(cleanPages(pages, cleanup), { title: article.title, sourceType: 'md' });
    const report = analyze(pages);
    const safeTitle = article.title.replace(/[^a-z0-9 -]/gi, '').trim().replace(/\s+/g, '-').slice(0, 72) || 'Research-article';
    const sourceName = `${safeTitle}.md`;
    const contentPath = `${userId}/${documentId}/content.json`;
    await storageUpload('originals', contentPath, JSON.stringify({ parsed, pages, cleanup, report, researchProjectId: projectId, researchRevision: version }), 'application/json');
    await rest('documents', { method: 'POST', body: { id: documentId, user_id: userId, title: article.title, author: null, source_type: 'md', language: null, word_count: parsed.wordCount, page_count: null, duration_min: estimateMinutes(parsed.wordCount), status: 'ready', reading_mode: 'clean', tags: ['research'], last_played_at: null, content_path: contentPath, cleanup, report, deleted_at: null, created_at: new Date().toISOString(), source_name: sourceName }, prefer: 'resolution=merge-duplicates,return=minimal' });
  }
  if (!project.document_id) await rest(`research_projects?id=eq.${projectId}&user_id=eq.${userId}`, { method: 'PATCH', body: { document_id: documentId }, prefer: 'return=minimal' });
  return documentId;
}

async function processResearchJob(job: ResearchJobRow) {
  const project = one(await rest<ResearchProjectRow[]>(`research_projects?id=eq.${job.project_id}&user_id=eq.${job.user_id}&select=*`));
  if (!project) throw new Error('Research project was not found.');
  const ai = getAiProvider({ allowGemini: job.allow_gemini, task: 'research' });
  if (!ai) throw new Error('AI features are not switched on for this server.');
  const article = await buildResearchArticle(ai, project.prompt, undefined, {
    depth: project.depth, brief: project.brief ?? undefined,
    context: { scope: project.scope, audience: project.audience, freshness: project.freshness, instructions: project.instructions }, evaluateSources: true, strictVerification: true,
    onBrief: async (brief) => { await rest(`research_projects?id=eq.${project.id}`, { method: 'PATCH', body: { brief, title: brief.workingTitle }, prefer: 'return=minimal' }); },
    onStage: (stage, progress) => setStage(job, stage, progress),
  });
  const { sourceEvidence = [], ...storedArticle } = article;
  const revisionId = randomUUID(); const version = project.active_revision + 1;
  await rest('research_revisions', { method: 'POST', body: { id: revisionId, project_id: project.id, user_id: job.user_id, product: 'earshelf', version, article: storedArticle, brief: article.brief, provider: ai.lastProvider ?? ai.id, model: ai.lastModel ?? ai.model, prompt_version: 'research-v2', search_queries: article.brief.searchQueries, created_at: new Date().toISOString() }, prefer: 'return=minimal' });
  const sourceRows = article.sources.map((source) => ({ id: randomUUID(), project_id: project.id, revision_id: revisionId, user_id: job.user_id, product: 'earshelf', source_id: source.id, title: source.title, url: source.url, published_date: source.publishedDate, author: source.author, publisher: source.publisher, source_type: source.sourceType, evidence_quality: source.quality, relevance: source.relevance, rationale: source.rationale, excerpt: source.excerpt, content: sourceEvidence.find((item) => item.id === source.id)?.content ?? '', independent: source.independent, duplicate_of: source.duplicateOf }));
  if (sourceRows.length) await rest('research_sources', { method: 'POST', body: sourceRows, prefer: 'return=minimal' });
  const claimRows = article.claims.map((claim) => ({ id: randomUUID(), project_id: project.id, revision_id: revisionId, user_id: job.user_id, product: 'earshelf', claim_text: claim.text, source_ids: claim.sourceIds, verification_status: claim.verificationStatus, verification_note: claim.verificationNote ?? null }));
  if (claimRows.length) await rest('research_claims', { method: 'POST', body: claimRows, prefer: 'return=minimal' });
  const now = new Date().toISOString();
  // Persist the revision before creating the library document. If document creation fails,
  // the project retains its verified article and a retry can safely create the linked document.
  await rest(`research_projects?id=eq.${project.id}`, { method: 'PATCH', body: { title: article.title, brief: article.brief, status: 'running', stage: 'delivering', progress: 96, article: storedArticle, active_revision: version, updated_at: now, error: null }, prefer: 'return=minimal' });

  const documentId = await ensureResearchLibraryDocument(job.user_id, project.id, storedArticle, version);
  await rest(`research_projects?id=eq.${project.id}`, { method: 'PATCH', body: { document_id: documentId, status: 'completed', stage: 'completed', progress: 100, completed_at: now, updated_at: now, error: null }, prefer: 'return=minimal' });
  await rest(`research_jobs?id=eq.${job.id}`, { method: 'PATCH', body: { status: 'completed', stage: 'completed', progress: 100, provider: ai.lastProvider ?? ai.id, model: ai.lastModel ?? ai.model, updated_at: now }, prefer: 'return=minimal' });
  void rest('ai_generations', { method: 'POST', prefer: 'return=minimal', body: { user_id: job.user_id, product: 'earshelf', kind: 'research-article', provider: ai.lastProvider ?? ai.id, model: ai.lastModel ?? ai.model, prompt_version: 'research-v2', input_ref: { projectId: project.id, prompt: project.prompt }, output: { title: article.title, sourceCount: article.sources.length, revision: version } } }).catch(() => {});
}

async function pollResearchQueue() {
  if (workerBusy) return;
  workerBusy = true;
  try {
    const queued = await rest<ResearchJobRow[]>('research_jobs?status=eq.queued&cancel_requested=eq.false&select=*&order=created_at.asc&limit=1');
    const candidate = one(queued); if (!candidate) return;
    const claimed = await rest<ResearchJobRow[]>(`research_jobs?id=eq.${candidate.id}&status=eq.queued`, { method: 'PATCH', body: { status: 'running', stage: 'understanding', progress: 5, attempts: 1 }, prefer: 'return=representation' });
    const job = one(claimed); if (!job) return;
    try { await processResearchJob(job); }
    catch (error) {
      const cancelled = error instanceof Error && error.message === 'RESEARCH_CANCELLED';
      const message = cancelled ? 'Research cancelled.' : error instanceof Error ? error.message.slice(0, 1000) : 'Research failed.';
      const status = cancelled ? 'cancelled' : 'failed'; const now = new Date().toISOString();
      await rest(`research_jobs?id=eq.${job.id}`, { method: 'PATCH', body: { status, stage: status, error: message, updated_at: now }, prefer: 'return=minimal' });
      await rest(`research_projects?id=eq.${job.project_id}`, { method: 'PATCH', body: { status, stage: status, error: message, updated_at: now }, prefer: 'return=minimal' });
    }
  } catch (error) { console.error('Research queue poll failed:', error instanceof Error ? error.message : error); }
  finally { workerBusy = false; }
}

export function startResearchWorker() {
  if (workerStarted) return; workerStarted = true;
  // A process restart returns abandoned jobs to the durable queue. The queue claim is conditional on status=queued.
  void rest('research_jobs?status=eq.running&updated_at=lt.' + encodeURIComponent(new Date(Date.now() - 10 * 60_000).toISOString()), { method: 'PATCH', body: { status: 'queued', stage: 'queued', progress: 0 }, prefer: 'return=minimal' }).catch((error) => console.error('Could not recover interrupted research jobs:', error instanceof Error ? error.message : error));
  const timer = setInterval(() => { void pollResearchQueue(); }, 2500); timer.unref?.();
  void pollResearchQueue();
}
