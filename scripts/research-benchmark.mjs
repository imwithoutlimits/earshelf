#!/usr/bin/env node
import { createRequire } from 'node:module';
import { writeFile } from 'node:fs/promises';

const require = createRequire(import.meta.url);
const topics = require('../services/api/src/ai/research-golden-topics.json');
const base = String(process.env.RESEARCH_API_URL ?? '').replace(/\/$/, '');
const token = process.env.RESEARCH_AUTH_TOKEN;
const depth = process.env.RESEARCH_DEPTH ?? 'detailed';
const allowGemini = process.env.RESEARCH_ALLOW_GEMINI === 'true';
const timeoutMs = Number(process.env.RESEARCH_BENCHMARK_TIMEOUT_MS ?? 45 * 60_000);
const args = process.argv.slice(2);
const runAll = args.includes('--all');
const allowProduction = args.includes('--allow-production');
const topicArg = args.find((arg) => arg.startsWith('--topic='))?.slice('--topic='.length) ?? args.find((arg) => !arg.startsWith('--'));
const selected = runAll ? topics : topics.filter((topic) => topic.id === (topicArg ?? 'history-01'));

// Exact production hosts used by the deployed EarShelf/Tapestry API routes.
// Keep this list explicit: unknown hosts are not silently assumed to be previews.
const PRODUCTION_HOSTS = new Set([
  'earshelf-api.buildingsaasapps.workers.dev',
  'tapestry-api.buildingsaasapps.workers.dev',
  'earshelf-api-tapestry.duckdns.org',
]);

function isProductionHost(value) {
  let url;
  try { url = new URL(value); } catch { return false; }
  return PRODUCTION_HOSTS.has(url.hostname.toLowerCase());
}

if (!base) {
  console.error('Set RESEARCH_API_URL to an isolated preview API.');
  process.exit(2);
}
if (isProductionHost(base) && !allowProduction) {
  console.error('Refusing to run the research benchmark against a known production host: ' + new URL(base).hostname);
  console.error('Use an isolated preview API. To deliberately override this protection, pass --allow-production.');
  process.exit(2);
}
if (!token) {
  console.error('Set RESEARCH_AUTH_TOKEN to a test-user bearer token.');
  process.exit(2);
}
if (!['quick', 'detailed', 'comprehensive'].includes(depth)) {
  console.error('RESEARCH_DEPTH must be quick, detailed or comprehensive.');
  process.exit(2);
}
if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
  console.error('RESEARCH_BENCHMARK_TIMEOUT_MS must be a positive number.');
  process.exit(2);
}
if (!selected.length) {
  console.error('Unknown topic. Choose one of: ' + topics.map((topic) => topic.id).join(', '));
  process.exit(2);
}
if (runAll) {
  console.error('Running all 12 topics creates 12 research projects and consumes the test account AI/search budget.');
  console.error('Use --all only against an isolated preview and a dedicated test account.');
}
if (allowProduction) {
  console.error('WARNING: --allow-production disables the production-host safety guard. Requests may create billable research projects.');
}

async function api(path, options = {}) {
  const response = await fetch(base + path, {
    ...options,
    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json',
      ...(allowGemini ? { 'X-AI-Gemini-Consent': 'yes' } : {}),
      ...(options.headers ?? {}),
    },
    signal: AbortSignal.timeout(60_000),
  });
  const text = await response.text();
  let data;
  try { data = text ? JSON.parse(text) : {}; } catch { throw new Error('API returned non-JSON (' + response.status + '): ' + text.slice(0, 300)); }
  if (!response.ok) throw new Error('API ' + response.status + ': ' + (data.message ?? data.error ?? text.slice(0, 300)));
  return data;
}

async function runTopic(topic) {
  const started = Date.now();
  console.log('\n[' + topic.id + '] ' + topic.prompt);
  const created = await api('/v1/research/jobs', {
    method: 'POST',
    body: JSON.stringify({ prompt: topic.prompt, depth, audience: 'Researcher', mode: 'strict', freshness: 'Current evidence where relevant' }),
  });
  const projectId = created.project?.id ?? created.projectId;
  const jobId = created.job?.id ?? created.jobId;
  if (!projectId || !jobId) throw new Error('The API accepted the request but did not return a project and job identifier.');
  console.log('Created project ' + projectId + ' / job ' + jobId);

  let last = null;
  while (Date.now() - started < timeoutMs) {
    last = await api('/v1/research/project?id=' + encodeURIComponent(projectId));
    const status = last.job?.status ?? last.project?.status;
    const stage = last.job?.stage ?? last.project?.stage ?? 'unknown';
    const progress = last.job?.progress ?? last.project?.progress ?? 0;
    process.stdout.write('\rStatus: ' + status + ' · ' + stage + ' · ' + progress + '%      ');
    if (['completed', 'failed', 'cancelled'].includes(status)) break;
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
  process.stdout.write('\n');
  if (!last) throw new Error('No project status was returned.');
  const project = last.project;
  const job = last.job;
  if (job?.status !== 'completed' || project?.status !== 'completed') {
    throw new Error('Research did not complete: ' + (job?.error ?? project?.error ?? job?.status ?? 'timeout'));
  }

  const article = project.article;
  if (!article?.markdown || !article?.title) throw new Error('Job completed but the saved article is missing.');
  const sources = project.sources ?? article.sources ?? [];
  const claims = project.claims ?? article.claims ?? [];
  const execution = article.execution && typeof article.execution === 'object' ? article.execution : null;
  const stageReport = execution ? Object.fromEntries(Object.entries(execution).map(([stage, attempts]) => {
    const calls = Array.isArray(attempts) ? attempts : [];
    return [stage, {
      attempts: calls.length,
      successes: calls.filter((call) => call?.success).length,
      failures: calls.filter((call) => !call?.success).length,
      selectedProvider: [...calls].reverse().find((call) => call?.success)?.provider ?? null,
      selectedModel: [...calls].reverse().find((call) => call?.success)?.model ?? null,
    }];
  })) : null;
  const report = {
    topicId: topic.id,
    category: topic.category,
    prompt: topic.prompt,
    projectId,
    jobId,
    status: job.status,
    elapsedMs: Date.now() - started,
    title: article.title,
    wordCount: article.markdown.trim().split(/\s+/).length,
    sourceCount: sources.length,
    claimCount: claims.length,
    verifiedClaimCount: claims.filter((claim) => claim.verification_status === 'verified' || claim.verificationStatus === 'verified').length,
    sourceProviders: Object.fromEntries(sources.reduce((map, source) => {
      const key = source.search_provider ?? source.searchProvider ?? 'not_recorded';
      map.set(key, (map.get(key) ?? 0) + 1);
      return map;
    }, new Map())),
    stageExecution: stageReport,
    stageExecutionAvailable: stageReport !== null,
    caveats: article.caveats ?? [],
  };
  const file = 'research-benchmark-' + topic.id + '-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json';
  await writeFile(file, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log('Completed: ' + report.title);
  console.log('Words: ' + report.wordCount + ' · Sources: ' + report.sourceCount + ' · Claims: ' + report.claimCount + ' · Verified: ' + report.verifiedClaimCount);
  console.log('Stage execution: ' + (stageReport ? JSON.stringify(stageReport) : 'not exposed by this API version'));
  console.log('Saved benchmark report: ' + file);
  return report;
}

const reports = [];
for (const topic of selected) {
  try { reports.push(await runTopic(topic)); }
  catch (error) {
    console.error('\n[' + topic.id + '] FAILED: ' + (error instanceof Error ? error.message : String(error)));
    process.exitCode = 1;
    if (!runAll) break;
  }
}
if (reports.length) console.log('\nCompleted ' + reports.length + ' of ' + selected.length + ' benchmark topics.');
