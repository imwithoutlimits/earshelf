import { test } from 'node:test';
import assert from 'node:assert/strict';
import { queueResearchUpdate, type ResearchUpdateProjectRow } from './research-update.ts';

const project: ResearchUpdateProjectRow = {
  id: 'p1', status: 'completed', stage: 'completed', progress: 100,
  brief: { workingTitle: 'Old' }, instructions: 'original instructions', error: null,
  updated_at: '2026-12-18T10:00:00.000Z',
};

// Minimal in-memory rest fake honouring eq filters on research_projects.
function fakeRest(jobInsert: () => Promise<unknown>) {
  const row: Record<string, unknown> = { ...project, user_id: 'u1' };
  const calls: string[] = [];
  const rest = async (path: string, options: { method?: string; body?: any; prefer?: string } = {}) => {
    calls.push(`${options.method ?? 'GET'} ${path}`);
    if (path.startsWith('research_projects?') && options.method === 'PATCH') {
      const params = new URLSearchParams(path.split('?')[1]);
      for (const [key, raw] of params) {
        if (raw.startsWith('eq.') && String(row[key]) !== raw.slice(3)) return [];
      }
      Object.assign(row, options.body);
      return [{ ...row }];
    }
    if (path === 'research_jobs' && options.method === 'POST') return jobInsert();
    throw new Error(`unexpected rest call: ${path}`);
  };
  return { row, calls, rest: rest as any };
}

const input = { userId: 'u1', project, stampedInstructions: 'merged update instructions', jobBody: { id: 'job-1', project_id: 'p1', status: 'queued' } };

test('concurrent update conflict restores original project state (not stuck queued)', async () => {
  const { row, rest } = fakeRest(async () => { throw new Error('UNIQUE constraint failed: research_jobs.project_id (research_jobs_one_active_per_project)'); });
  await assert.rejects(queueResearchUpdate(rest, input), /research_update_conflict/);
  assert.equal(row.status, 'completed');
  assert.equal(row.stage, 'completed');
  assert.equal(row.progress, 100);
  assert.equal(row.instructions, 'original instructions');
  assert.deepEqual(row.brief, { workingTitle: 'Old' });
  assert.equal(row.updated_at, project.updated_at);
});

test('non-conflict job insert failure also restores original state', async () => {
  const { row, rest } = fakeRest(async () => { throw new Error('bridge unavailable'); });
  await assert.rejects(queueResearchUpdate(rest, input), /bridge unavailable/);
  assert.equal(row.status, 'completed');
  assert.equal(row.instructions, 'original instructions');
});

test('stale project snapshot loses the CAS and writes nothing', async () => {
  const { row, calls, rest } = fakeRest(async () => ({}));
  row.updated_at = '2026-12-18T11:00:00.000Z'; // someone else updated first
  row.status = 'running';
  await assert.rejects(queueResearchUpdate(rest, input), /research_update_conflict/);
  assert.equal(row.status, 'running');
  assert.equal(calls.filter((c) => c.includes('research_jobs')).length, 0);
});

test('successful update queues project and job', async () => {
  const { row, rest } = fakeRest(async () => ({}));
  const out = await queueResearchUpdate(rest, input);
  assert.deepEqual(out, { projectId: 'p1', jobId: 'job-1' });
  assert.equal(row.status, 'queued');
  assert.equal(row.instructions, 'merged update instructions');
});
