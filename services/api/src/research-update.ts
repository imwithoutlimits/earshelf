// Queueing a research update must never leave the project marked queued when
// no job was created. The project patch is a compare-and-swap on the status +
// updated_at we read, and if the job insert then loses the one-active-job race
// (unique partial index research_jobs_one_active_per_project), the previous
// project state is restored — but only if the row still carries our queued
// stamp, so a genuinely newer state is never overwritten.
export interface ResearchUpdateProjectRow {
  id: string;
  status: string;
  stage: string;
  progress: number;
  brief: unknown;
  instructions: string;
  error: string | null;
  updated_at: string;
}
export type ResearchRest = <T>(path: string, options?: { method?: string; body?: unknown; prefer?: string }) => Promise<T>;

export const isActiveJobConflict = (error: unknown) => /research_jobs_one_active_per_project|unique constraint failed: research_jobs\.project_id|duplicate key.*research_jobs/i.test(error instanceof Error ? error.message : String(error ?? ''));
export const activeJobConflict = () => new Error('research_update_conflict: This research project is already running. Wait for it to finish before retrying.');

export async function queueResearchUpdate(rest: ResearchRest, input: {
  userId: string;
  project: ResearchUpdateProjectRow;
  stampedInstructions: string;
  jobBody: Record<string, unknown>;
}): Promise<{ projectId: string; jobId: string }> {
  const { userId, project, stampedInstructions, jobBody } = input;
  const queuedAt = new Date().toISOString();
  // CAS: only queue if the project is still exactly as we read it. A concurrent
  // update/retry/worker transition changes status or updated_at and loses here
  // instead of clobbering newer state.
  const patched = await rest<ResearchUpdateProjectRow[]>(
    `research_projects?id=eq.${project.id}&user_id=eq.${userId}&status=eq.${encodeURIComponent(project.status)}&updated_at=eq.${encodeURIComponent(project.updated_at)}`,
    { method: 'PATCH', body: { instructions: stampedInstructions, brief: null, status: 'queued', stage: 'queued', progress: 0, error: null, updated_at: queuedAt }, prefer: 'return=representation' },
  );
  if (!patched.length) throw activeJobConflict();
  try {
    await rest('research_jobs', { method: 'POST', body: jobBody, prefer: 'return=minimal' });
  } catch (error) {
    // Restore the previous state, conditional on the row still being our queued
    // write (status + updated_at stamp). If something newer landed meanwhile,
    // the restore matches nothing and newer state wins.
    await rest(
      `research_projects?id=eq.${project.id}&user_id=eq.${userId}&status=eq.queued&updated_at=eq.${encodeURIComponent(queuedAt)}`,
      { method: 'PATCH', body: { status: project.status, stage: project.stage, progress: project.progress, brief: project.brief, instructions: project.instructions, error: project.error, updated_at: project.updated_at }, prefer: 'return=minimal' },
    ).catch(() => {});
    if (isActiveJobConflict(error)) throw activeJobConflict();
    throw error;
  }
  return { projectId: project.id, jobId: String(jobBody.id) };
}
