import { randomUUID } from 'node:crypto';
import { rest, storageUpload } from './persistence.ts';
import { analyze, cleanPages, DEFAULT_CLEANUP, estimateMinutes, parseStructure } from '../../../packages/core/src/index.ts';
import { getAiProvider } from './ai/provider.ts';
import { buildResearchArticle, type ResearchBrief, type ResearchDepth, type ResearchArticle } from './ai/research.ts';

export interface ResearchJobRow { id: string; project_id: string; user_id: string; status: string; stage: string; progress: number; error: string | null; cancel_requested: boolean; allow_gemini: boolean; attempts?: number; lease_owner?: string | null; lease_expires_at?: string | null; created_at: string; updated_at: string }
interface ResearchProjectRow { id: string; document_id?: string | null; user_id: string; title: string; prompt: string; depth: ResearchDepth; scope: string; audience: string; freshness: string; instructions: string; status: string; stage: string; progress: number; brief: ResearchBrief | null; article: (ResearchArticle & { revisionId?: string; revisionVersion?: number }) | null; active_revision: number; created_at: string; updated_at: string; completed_at: string | null; error: string | null }
let workerStarted = false;
let workerBusy = false;
const workerId = randomUUID();

const one = <T,>(rows: T[]): T | null => rows[0] ?? null;
export async function createResearchJob(input: { userId: string; prompt: string; depth: ResearchDepth; scope: string; audience: string; freshness: string; instructions: string; brief?: ResearchBrief; allowGemini: boolean; provider?: string; model?: string; mode?: 'strict' | 'draft' }) {
  const id = randomUUID(); const jobId = randomUUID(); const now = new Date().toISOString();
  const mode = input.mode ?? (input.depth === 'quick' ? 'draft' : 'strict');
  const stampedInstructions = `[research-mode:${mode}]\n${input.instructions ?? ''}`.trim();
  const project = {
    id, user_id: input.userId, product: 'earshelf', title: input.brief?.workingTitle || input.prompt.slice(0, 120), prompt: input.prompt,
    depth: input.depth, scope: input.scope, audience: input.audience, freshness: input.freshness, instructions: stampedInstructions,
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
  const sources = revision ? await rest<Array<Record<string, unknown>>>(`research_sources?revision_id=eq.${revision.id}&select=source_id,title,url,published_date,author,publisher,search_provider,source_type,evidence_quality,relevance,rationale,excerpt,content,independent,duplicate_of,canonical_url,domain,publication_date_valid,authority_signals&order=source_id.asc`) : [];
  const claims = revision ? await rest<Array<Record<string, unknown>>>(`research_claims?revision_id=eq.${revision.id}&select=claim_text,source_ids,verification_status,verification_note,supporting_evidence&order=created_at.asc`) : [];
  return { ...project, revision, sources, claims };
}
export async function listResearchRevisions(userId: string, projectId: string) {
  const project = one(await rest<Array<{ id: string }>>(`research_projects?id=eq.${projectId}&user_id=eq.${userId}&product=eq.earshelf&select=id`));
  if (!project) return null;
  return rest<Array<{ id: string; version: number; article: ResearchArticle; brief: ResearchBrief; provider: string | null; model: string | null; created_at: string }>>(`research_revisions?project_id=eq.${projectId}&user_id=eq.${userId}&product=eq.earshelf&select=id,version,article,brief,provider,model,created_at&order=version.desc`);
}

export async function updateResearchProject(userId: string, projectId: string, updateInstructions: string, allowGemini: boolean, provider?: string, model?: string) {
  const project = one(await rest<ResearchProjectRow[]>(`research_projects?id=eq.${projectId}&user_id=eq.${userId}&product=eq.earshelf&select=*`));
  if (!project) return null;
  if (project.status === 'queued' || project.status === 'running') throw new Error('This research project is already running. Wait for it to finish before requesting an update.');
  const activeJobs = await rest<ResearchJobRow[]>(`research_jobs?project_id=eq.${projectId}&user_id=eq.${userId}&status=in.(queued,running)&select=id&limit=1`);
  if (activeJobs.length) throw new Error('This research project already has an active job. Wait for it to finish before requesting an update.');
  if (project.active_revision < 1 || !project.article) throw new Error('Complete the first research article before requesting an update.');
  // An explicit new update supersedes any incomplete next revision left by an earlier failed run.
  const abandoned = one(await rest<Array<{ id: string }>>(`research_revisions?project_id=eq.${projectId}&version=eq.${project.active_revision + 1}&select=id&limit=1`));
  if (abandoned) {
    await rest(`research_claims?revision_id=eq.${abandoned.id}&user_id=eq.${userId}&product=eq.earshelf`, { method: 'DELETE', prefer: 'return=minimal' });
    await rest(`research_sources?revision_id=eq.${abandoned.id}&user_id=eq.${userId}&product=eq.earshelf`, { method: 'DELETE', prefer: 'return=minimal' });
    await rest(`research_revisions?id=eq.${abandoned.id}&user_id=eq.${userId}&product=eq.earshelf`, { method: 'DELETE', prefer: 'return=minimal' });
  }
  const mergedInstructions = [`Research update requested ${new Date().toISOString()}: ${updateInstructions.trim().slice(0, 1200)}. Preserve established findings where still valid, prioritise changes since the previous research date, and explicitly identify what changed.`, `Previous revision summary: ${project.article.summary}. Previous revision number: ${project.active_revision}.`, project.instructions].filter(Boolean).join('\n\n').slice(0, 2400);
  const jobId = randomUUID();
  await rest(`research_projects?id=eq.${projectId}&user_id=eq.${userId}`, { method: 'PATCH', body: { instructions: mergedInstructions, brief: null, status: 'queued', stage: 'queued', progress: 0, error: null }, prefer: 'return=minimal' });
  try { await rest('research_jobs', { method: 'POST', body: { id: jobId, project_id: projectId, user_id: userId, product: 'earshelf', status: 'queued', stage: 'queued', progress: 0, error: null, cancel_requested: false, allow_gemini: allowGemini, provider: provider ?? null, model: model ?? null }, prefer: 'return=minimal' }); }
  catch (error) { await rest(`research_projects?id=eq.${projectId}&user_id=eq.${userId}`, { method: 'PATCH', body: { status: project.status, stage: project.stage, progress: project.progress, brief: project.brief, instructions: project.instructions, error: project.error }, prefer: 'return=minimal' }).catch(() => {}); throw error; }
  return { projectId, jobId };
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
  if (project.status === 'queued' || project.status === 'running') throw new Error('This research project already has an active job. Wait for it to finish before retrying.');
  const activeJobs = await rest<ResearchJobRow[]>(`research_jobs?project_id=eq.${projectId}&user_id=eq.${userId}&status=in.(queued,running)&select=id&limit=1`);
  if (activeJobs.length) throw new Error('This research project already has an active job. Wait for it to finish before retrying.');
  const jobId = randomUUID();
  await rest('research_jobs', { method: 'POST', body: { id: jobId, project_id: project.id, user_id: userId, product: 'earshelf', status: 'queued', stage: 'queued', progress: 0, error: null, cancel_requested: false, allow_gemini: allowGemini, provider: provider ?? null, model: model ?? null }, prefer: 'return=minimal' });
  await rest(`research_projects?id=eq.${projectId}&user_id=eq.${userId}`, { method: 'PATCH', body: { status: 'queued', stage: 'queued', progress: 0, error: null }, prefer: 'return=minimal' });
  return { projectId, jobId };
}

async function setStage(job: ResearchJobRow, stage: string, progress: number) {
  const now = new Date().toISOString();
  const lease = await rest<ResearchJobRow[]>(`research_jobs?id=eq.${job.id}&status=eq.running&lease_owner=eq.${encodeURIComponent(workerId)}`, { method: 'PATCH', body: { stage, progress, status: 'running', error: null, heartbeat_at: now, lease_expires_at: new Date(Date.now() + 15 * 60_000).toISOString() }, prefer: 'return=representation' });
  if (!lease.length) throw new Error('RESEARCH_LEASE_LOST');
  await rest(`research_projects?id=eq.${job.project_id}`, { method: 'PATCH', body: { stage, progress, status: 'running', error: null, updated_at: now }, prefer: 'return=minimal' });
  const latest = one(await rest<Array<{ cancel_requested: boolean }>>(`research_jobs?id=eq.${job.id}&select=cancel_requested`));
  if (latest?.cancel_requested) throw new Error('RESEARCH_CANCELLED');
}

export async function ensureResearchLibraryDocument(userId: string, projectId: string, article: ResearchArticle, version: number): Promise<string> {
  const project = one(await rest<Array<{ document_id: string | null }>>(`research_projects?id=eq.${projectId}&user_id=eq.${userId}&product=eq.earshelf&select=document_id`));
  if (!project) throw new Error('Research project was not found while preparing its library document.');
  const documentId = project.document_id ?? projectId;
  const existingDocument = one(await rest<Array<{ id: string; tags?: string[] }>>(`documents?id=eq.${documentId}&user_id=eq.${userId}&deleted_at=is.null&select=id,tags&limit=1`));
  {
    const pages = [article.markdown];
    const cleanup = { ...DEFAULT_CLEANUP };
    const parsed = parseStructure(cleanPages(pages, cleanup), { title: article.title, sourceType: 'md' });
    const report = analyze(pages);
    const safeTitle = article.title.replace(/[^a-z0-9 -]/gi, '').trim().replace(/\s+/g, '-').slice(0, 72) || 'Research-article';
    const sourceName = `${safeTitle}.md`;
    const contentPath = `${userId}/${documentId}/content.json`;
    // The project/revision remains the source of truth; the linked library document is refreshed in place.
    await storageUpload('originals', contentPath, JSON.stringify({ parsed, pages, cleanup, report, researchProjectId: projectId, researchRevision: version }), 'application/json');
    const documentPayload = { id: documentId, user_id: userId, title: article.title, author: null, source_type: 'md', language: null, word_count: parsed.wordCount, page_count: null, duration_min: estimateMinutes(parsed.wordCount), status: 'ready', reading_mode: 'clean', tags: [...new Set([...(existingDocument?.tags ?? []), 'research'])], content_path: contentPath, cleanup, report, deleted_at: null, updated_at: new Date().toISOString(), source_name: sourceName };
    if (existingDocument) await rest(`documents?id=eq.${documentId}&user_id=eq.${userId}`, { method: 'PATCH', body: documentPayload, prefer: 'return=minimal' });
    else await rest('documents', { method: 'POST', body: { ...documentPayload, last_played_at: null, created_at: new Date().toISOString() }, prefer: 'resolution=merge-duplicates,return=minimal' });
  }
  if (!project.document_id) await rest(`research_projects?id=eq.${projectId}&user_id=eq.${userId}`, { method: 'PATCH', body: { document_id: documentId }, prefer: 'return=minimal' });
  return documentId;
}

async function persistResearchRevisionDetails(
  userId: string,
  projectId: string,
  revisionId: string,
  article: ResearchArticle,
  sourceEvidence: Array<{ id: string; content: string }>,
) {
  const sourceRows = article.sources.map((source) => ({
    id: randomUUID(), project_id: projectId, revision_id: revisionId, user_id: userId, product: 'earshelf',
    source_id: source.id, title: source.title, url: source.url, published_date: source.publishedDate,
    author: source.author, publisher: source.publisher, search_provider: source.searchProvider ?? null,
    source_type: source.sourceType, evidence_quality: source.quality, relevance: source.relevance,
    rationale: source.rationale, excerpt: source.excerpt,
    content: sourceEvidence.find((item) => item.id === source.id)?.content ?? '',
    independent: source.independent, duplicate_of: source.duplicateOf, canonical_url: source.url,
    domain: new URL(source.url).hostname.toLowerCase().replace(/^www\./, ''),
    publication_date_valid: !!source.publishedDate && !Number.isNaN(Date.parse(source.publishedDate)),
    authority_signals: { sourceType: source.sourceType, evidenceQuality: source.quality, independent: source.independent },
  }));
  if (sourceRows.length) await rest('research_sources?on_conflict=revision_id,source_id', { method: 'POST', body: sourceRows, prefer: 'resolution=merge-duplicates,return=minimal' });
  const claimRows = article.claims.map((claim, claim_index) => ({
    id: randomUUID(), claim_index, project_id: projectId, revision_id: revisionId, user_id: userId, product: 'earshelf',
    claim_text: claim.text, source_ids: claim.sourceIds, verification_status: claim.verificationStatus,
    verification_note: claim.verificationNote ?? null, supporting_evidence: claim.supportingEvidence ?? [],
  }));
  if (claimRows.length) await rest('research_claims?on_conflict=revision_id,claim_index', { method: 'POST', body: claimRows, prefer: 'resolution=merge-duplicates,return=minimal' });
}

async function processResearchJob(job: ResearchJobRow) {
  const project = one(await rest<ResearchProjectRow[]>('research_projects?id=eq.' + job.project_id + '&user_id=eq.' + job.user_id + '&select=*'));
  if (!project) throw new Error('Research project was not found.');

  // A revision row is the durable checkpoint. Rebuild any missing source/claim rows and
  // deliver the saved article rather than paying to repeat research after a partial write.
  const pendingVersion = project.active_revision + 1;
  const pendingRevision = one(await rest<Array<{
    id: string;
    article: ResearchArticle & { revisionId?: string; revisionVersion?: number };
    source_evidence: Array<{ id: string; content: string }> | null;
    provider: string | null;
    model: string | null;
  }>>('research_revisions?project_id=eq.' + project.id + '&user_id=eq.' + job.user_id + '&product=eq.earshelf&version=eq.' + pendingVersion + '&select=id,article,source_evidence,provider,model&limit=1'));
  if (pendingRevision?.article) {
    if (job.cancel_requested) throw new Error('RESEARCH_CANCELLED');
    const recoveredArticle = { ...pendingRevision.article, revisionId: pendingRevision.id, revisionVersion: pendingVersion };
    await persistResearchRevisionDetails(job.user_id, project.id, pendingRevision.id, recoveredArticle, pendingRevision.source_evidence ?? []);
    const now = new Date().toISOString();
    await rest('research_projects?id=eq.' + project.id, { method: 'PATCH', body: { title: recoveredArticle.title, brief: recoveredArticle.brief, status: 'running', stage: 'delivering', progress: 96, article: recoveredArticle, active_revision: pendingVersion, updated_at: now, error: null }, prefer: 'return=minimal' });
    const documentId = await ensureResearchLibraryDocument(job.user_id, project.id, recoveredArticle, pendingVersion);
    const completed = await rest<boolean>('rpc/complete_research_job', { method: 'POST', body: { p_job_id: job.id, p_project_id: project.id, p_worker_id: workerId, p_document_id: documentId, p_completed_at: now, p_provider: pendingRevision.provider ?? 'research-writer', p_model: pendingRevision.model ?? 'stage-attributed' }, prefer: 'return=representation' });
    if (completed !== true) {
      const currentJob = one(await rest<Array<{ status: string }>>('research_jobs?id=eq.' + job.id + '&select=status'));
      if (currentJob?.status === 'cancelled') throw new Error('RESEARCH_CANCELLED');
      throw new Error('RESEARCH_LEASE_LOST');
    }
    return;
  }

  // A fully persisted revision with its project pointer only needs library delivery.
  if (project.stage === 'delivering' && project.active_revision > 0 && project.article?.revisionId && project.article.revisionVersion === project.active_revision) {
    if (job.cancel_requested) throw new Error('RESEARCH_CANCELLED');
    const writerCall = project.article.execution?.writer?.at(-1);
    const provider = writerCall?.provider ?? 'research-writer';
    const model = writerCall?.model ?? 'stage-attributed';
    const documentId = await ensureResearchLibraryDocument(job.user_id, project.id, project.article, project.active_revision);
    const completed = await rest<boolean>('rpc/complete_research_job', { method: 'POST', body: { p_job_id: job.id, p_project_id: project.id, p_worker_id: workerId, p_document_id: documentId, p_completed_at: new Date().toISOString(), p_provider: provider, p_model: model }, prefer: 'return=representation' });
    if (completed !== true) {
      const currentJob = one(await rest<Array<{ status: string }>>('research_jobs?id=eq.' + job.id + '&select=status'));
      if (currentJob?.status === 'cancelled') throw new Error('RESEARCH_CANCELLED');
      throw new Error('RESEARCH_LEASE_LOST');
    }
    return;
  }
  const ai = getAiProvider({ allowGemini: job.allow_gemini, task: 'research' });
  if (!ai) throw new Error('AI features are not switched on for this server. Configure at least one of GROQ_API_KEY, GOOGLE_AI_API_KEY, CLOUDFLARE_AI_TOKEN, or OPENROUTER_API_KEY.');
  const providers = {
    planner: getAiProvider({ allowGemini: job.allow_gemini, task: 'research-planner' }) ?? ai,
    evaluator: getAiProvider({ allowGemini: job.allow_gemini, task: 'research-evaluator' }) ?? ai,
    writer: getAiProvider({ allowGemini: job.allow_gemini, task: 'research-writer' }) ?? ai,
    auditor: getAiProvider({ allowGemini: job.allow_gemini, task: 'research-auditor' }) ?? ai,
  };
  const modeMatch = /\[research-mode:(draft|strict)\]/i.exec(project.instructions ?? '');
  const mode = (modeMatch?.[1]?.toLowerCase() === 'draft' || project.depth === 'quick') ? 'draft' as const : 'strict' as const;
  const cleanInstructions = (project.instructions ?? '').replace(/\[research-mode:(?:draft|strict)\]\s*/ig, '').trim();
  const article = await buildResearchArticle(ai, project.prompt, undefined, {
    depth: project.depth, mode, brief: project.brief ?? undefined, providers,
    context: { scope: project.scope, audience: project.audience, freshness: project.freshness, instructions: cleanInstructions, previousResearch: cleanInstructions.includes('Research update requested') ? project.article?.markdown : undefined }, evaluateSources: true, strictVerification: mode === 'strict',
    onBrief: async (brief) => { await rest(`research_projects?id=eq.${project.id}`, { method: 'PATCH', body: { brief, title: brief.workingTitle }, prefer: 'return=minimal' }); },
    onStage: (stage, progress) => setStage(job, stage, progress),
  });
  const revisionId = job.id; const version = project.active_revision + 1;
  const { sourceEvidence = [], ...articleWithoutEvidence } = article;
  const storedArticle = { ...articleWithoutEvidence, revisionId, revisionVersion: version };
  await rest('research_revisions?on_conflict=id', { method: 'POST', body: { id: revisionId, project_id: project.id, user_id: job.user_id, product: 'earshelf', version, article: storedArticle, brief: article.brief, provider: providers.writer.lastProvider ?? providers.writer.id, model: providers.writer.lastModel ?? providers.writer.model, execution: article.execution ?? {}, source_evidence: sourceEvidence, prompt_version: 'research-v4', search_queries: article.brief.searchQueries, created_at: new Date().toISOString() }, prefer: 'resolution=merge-duplicates,return=minimal' });
  await persistResearchRevisionDetails(job.user_id, project.id, revisionId, article, sourceEvidence);
  const now = new Date().toISOString();
  // Persist the revision before creating the library document. If document creation fails,
  // the project retains its verified article and a retry can safely create the linked document.
  await rest(`research_projects?id=eq.${project.id}`, { method: 'PATCH', body: { title: article.title, brief: article.brief, status: 'running', stage: 'delivering', progress: 96, article: storedArticle, active_revision: version, updated_at: now, error: null }, prefer: 'return=minimal' });

  const documentId = await ensureResearchLibraryDocument(job.user_id, project.id, storedArticle, version);
  const completed = await rest<boolean>('rpc/complete_research_job', { method: 'POST', body: { p_job_id: job.id, p_project_id: project.id, p_worker_id: workerId, p_document_id: documentId, p_completed_at: now, p_provider: providers.writer.lastProvider ?? providers.writer.id, p_model: providers.writer.lastModel ?? providers.writer.model }, prefer: 'return=representation' });
  if (completed !== true) { const currentJob = one(await rest<Array<{ status: string }>>(`research_jobs?id=eq.${job.id}&select=status`)); if (currentJob?.status === 'cancelled') throw new Error('RESEARCH_CANCELLED'); throw new Error('RESEARCH_LEASE_LOST'); }
  void rest('ai_generations', { method: 'POST', prefer: 'return=minimal', body: { user_id: job.user_id, product: 'earshelf', kind: 'research-article', provider: providers.writer.lastProvider ?? providers.writer.id, model: providers.writer.lastModel ?? providers.writer.model, prompt_version: 'research-v4', input_ref: { projectId: project.id, prompt: project.prompt }, output: { title: article.title, sourceCount: article.sources.length, revision: version } } }).catch(() => {});
}

async function pollResearchQueue() {
  if (workerBusy) return;
  workerBusy = true;
  try {
    const claimed = await rest<ResearchJobRow[]>('rpc/claim_research_job', { method: 'POST', body: { p_worker_id: workerId, p_lease_seconds: 900 }, prefer: 'return=representation' });
    const job = one(claimed ?? []); if (!job) return;
    const heartbeat = setInterval(() => {
      void rest(`research_jobs?id=eq.${job.id}&status=eq.running&lease_owner=eq.${encodeURIComponent(workerId)}`, { method: 'PATCH', body: { heartbeat_at: new Date().toISOString(), lease_expires_at: new Date(Date.now() + 15 * 60_000).toISOString() }, prefer: 'return=minimal' }).catch((error) => console.error('Research worker heartbeat failed:', error instanceof Error ? error.message : error));
    }, 30_000);
    try { await processResearchJob(job); }
    catch (error) {
      const leaseLost = error instanceof Error && error.message === 'RESEARCH_LEASE_LOST';
      if (leaseLost) return;
      const cancelled = error instanceof Error && error.message === 'RESEARCH_CANCELLED';
      const message = cancelled ? 'Research cancelled.' : error instanceof Error ? error.message.slice(0, 1000) : 'Research failed.';
      const retryable = !cancelled && /(?:429|500|502|503|504|timeout|timed out|fetch failed|network|ECONNRESET|ECONNREFUSED|socket)/i.test(message);
      const shouldRetry = retryable && (job.attempts ?? 1) < 3;
      const status = cancelled ? 'cancelled' : shouldRetry ? 'queued' : 'failed'; const now = new Date().toISOString();
      const availableAt = shouldRetry ? new Date(Date.now() + Math.min(10, 2 ** (job.attempts ?? 1)) * 60_000).toISOString() : null;
      const finalMessage = shouldRetry ? `Temporary research service issue. Automatically retrying (attempt ${(job.attempts ?? 1) + 1} of 3): ${message}` : message;
      const failedJob = await rest<ResearchJobRow[]>(`research_jobs?id=eq.${job.id}&status=eq.running&lease_owner=eq.${encodeURIComponent(workerId)}`, { method: 'PATCH', body: { status, stage: status, error: finalMessage, available_at: availableAt, lease_owner: null, lease_expires_at: null, heartbeat_at: now, updated_at: now }, prefer: 'return=representation' });
      if (failedJob.length) await rest(`research_projects?id=eq.${job.project_id}`, { method: 'PATCH', body: { status, stage: status, ...(shouldRetry ? { progress: 0 } : {}), error: finalMessage, updated_at: now }, prefer: 'return=minimal' });
    } finally { clearInterval(heartbeat); }
  } catch (error) { console.error('Research queue poll failed:', error instanceof Error ? error.message : error); }
  finally { workerBusy = false; }
}

export function startResearchWorker() {
  if (workerStarted) return; workerStarted = true;
  // Expired leases are recovered centrally so multiple API instances cannot reset live work.
  void rest<number>('rpc/recover_expired_research_jobs', { method: 'POST', body: {}, prefer: 'return=representation' }).catch((error) => console.error('Could not recover interrupted research jobs:', error instanceof Error ? error.message : error));
  const recoveryTimer = setInterval(() => { void rest<number>('rpc/recover_expired_research_jobs', { method: 'POST', body: {}, prefer: 'return=representation' }).catch((error) => console.error('Research lease recovery failed:', error instanceof Error ? error.message : error)); }, 60_000); recoveryTimer.unref?.();
  const timer = setInterval(() => { void pollResearchQueue(); }, 2500); timer.unref?.();
  void pollResearchQueue();
}
