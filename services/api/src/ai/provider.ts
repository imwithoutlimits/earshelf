import { config } from '../config.ts';
import { rest } from '../persistence.ts';
import { makeRotation, parseRetryAfter, ProviderError, type PoolMember, type PoolProvider, type PoolStat, type ProviderCallRecord } from './rotation.ts';

export type AiTask = 'simple' | 'document' | 'complex' | 'research' | 'research-planner' | 'research-evaluator' | 'research-writer' | 'research-auditor' | 'tapestry';
export interface AiProvider {
  id: string;
  model: string;
  lastProvider?: string;
  lastModel?: string;
  complete(system: string, user: string, opts?: { maxTokens?: number; validate?: (output: string) => boolean }): Promise<string>;
  stats?(): PoolStat[];
  history?: ProviderCallRecord[];
}

const costPerMillion: Record<string, { input: number; output: number }> = {
  groq: { input: 0.33, output: 0.71 }, gemini: { input: 1.50, output: 7.50 }, anthropic: { input: 1, output: 5 }, 'legacy-openai-compatible': { input: 1, output: 5 }, cloudflare: { input: 0, output: 0 }, openrouter: { input: 0, output: 0 }, ollama: { input: 0, output: 0 },
};
const dailySpend = new Map<string, { day: string; usd: number; requests: number }>();
const providerUsage = new Map<string, { inputTokens: number; outputTokens: number; estimatedUsd: number; requestsToday: number; usageEstimated: boolean; day: string }>();
const inFlight = new Map<string, number>();
async function withProviderSlot<T>(id: string, run: () => Promise<T>): Promise<T> {
  const active = inFlight.get(id) ?? 0;
  const cap = Math.max(1, config.ai.maxConcurrent);
  if (active >= cap) throw new ProviderError(`${id} is at its concurrency limit`, 429, 5_000);
  inFlight.set(id, active + 1);
  try { return await run(); }
  finally { const remaining = (inFlight.get(id) ?? 1) - 1; if (remaining > 0) inFlight.set(id, remaining); else inFlight.delete(id); }
}
async function reserveBudget(id: string, system: string, user: string, maxTokens: number, durable = false): Promise<void> {
  const price = costPerMillion[id] ?? { input: 0, output: 0 };
  const estimate = ((system.length + user.length) / 4 / 1_000_000) * price.input + (maxTokens / 1_000_000) * price.output;
  const day = new Date().toISOString().slice(0, 10);
  const current = dailySpend.get(id);
  const spent = current?.day === day ? current.usd : 0;
  const requests = current?.day === day ? current.requests : 0;
  const limit = Math.max(0, config.ai.maxDailyUsd);
  const requestLimit = config.ai.dailyRequests[id as keyof typeof config.ai.dailyRequests] ?? config.ai.dailyRequests.default;
  if (!durable) {
    if (requestLimit > 0 && requests >= requestLimit) throw new ProviderError(id + ' daily request safeguard reached', 429, 60 * 60_000);
    if (estimate > 0 && spent + estimate > limit) throw new ProviderError(id + ' daily AI budget reached', 429, 60 * 60_000);
    dailySpend.set(id, { day, usd: spent + estimate, requests: requests + 1 });
    const usage = providerUsage.get(id);
    providerUsage.set(id, { inputTokens: usage?.day === day ? usage.inputTokens : 0, outputTokens: usage?.day === day ? usage.outputTokens : 0, estimatedUsd: usage?.day === day ? usage.estimatedUsd : 0, requestsToday: requests + 1, usageEstimated: usage?.day === day ? usage.usageEstimated : false, day });
    return;
  }
  try {
    const allowed = await rest<boolean>('rpc/reserve_ai_provider_budget', {
      method: 'POST',
      body: { p_provider: id, p_usage_day: day, p_estimated_usd: estimate, p_daily_limit_usd: limit, p_daily_request_limit: requestLimit, p_global_daily_limit_usd: config.ai.researchMaxDailyUsd },
      prefer: 'return=representation',
    });
    if (allowed !== true) throw new ProviderError(id + ' durable daily AI budget or request safeguard reached', 429, 60 * 60_000);
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (!/PGRST202|function .* does not exist|unknown function|rpc_not_implemented|Could not find the function|reserve_ai_provider_budget.*HTTP 404/i.test(message)) throw error;
    if (requestLimit > 0 && requests >= requestLimit) throw new ProviderError(id + ' daily request safeguard reached', 429, 60 * 60_000);
    if (estimate > 0 && spent + estimate > limit) throw new ProviderError(id + ' daily AI budget reached', 429, 60 * 60_000);
  }
  dailySpend.set(id, { day, usd: spent + estimate, requests: requests + 1 });
  const usage = providerUsage.get(id);
  providerUsage.set(id, { inputTokens: usage?.day === day ? usage.inputTokens : 0, outputTokens: usage?.day === day ? usage.outputTokens : 0, estimatedUsd: usage?.day === day ? usage.estimatedUsd : 0, requestsToday: requests + 1, usageEstimated: usage?.day === day ? usage.usageEstimated : false, day });
}

export function openAiMember(m: { id: string; label: string; base: string; key: string; model: string; timeoutMs: number }, f: typeof fetch = fetch, durableBudget = false): PoolMember {
  let actualModel = m.model;
  return {
    id: m.id, label: m.label, get model() { return actualModel; },
    async complete(system, user, opts = {}) {
      return withProviderSlot(m.id, async () => {
      const maxTokens = Math.max(64, Math.min(config.ai.maxOutputTokens, opts.maxTokens ?? 1500));
      if (system.length + user.length > config.ai.maxInputChars) throw new ProviderError('AI request exceeded the configured input-size limit.', 413);
      await reserveBudget(m.id, system, user, maxTokens, durableBudget);
      const headers: Record<string, string> = { 'content-type': 'application/json', ...(m.key ? { Authorization: `Bearer ${m.key}` } : {}) };
      if (m.id === 'openrouter') { headers['HTTP-Referer'] = 'https://theearshelf.app'; headers['X-Title'] = 'Earshelf and Tapestry'; }
      const res = await f(`${m.base}/chat/completions`, {
        method: 'POST', headers,
        body: JSON.stringify({ model: m.model, ...(m.model.startsWith('openai/gpt-oss') ? { max_completion_tokens: maxTokens } : { max_tokens: maxTokens }), messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
        signal: AbortSignal.timeout(m.timeoutMs),
      });
      if (!res.ok) throw new ProviderError(`${m.label} returned ${res.status}`, res.status, parseRetryAfter(res.headers.get('retry-after')));
      const data = (await res.json()) as { model?: string; choices?: Array<{ message?: { content?: string | Array<{ type?: string; text?: string }> } }>; usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } };
      if (typeof data.model === 'string' && data.model.trim()) actualModel = data.model.trim();
      const content = data.choices?.[0]?.message?.content;
      const output = typeof content === 'string' ? content : Array.isArray(content) ? content.map((x) => x.text ?? '').join('') : '';
      const usage = providerUsage.get(m.id); if (usage) { const inputTokens = data.usage?.prompt_tokens ?? Math.ceil((system.length + user.length) / 4); const outputTokens = data.usage?.completion_tokens ?? Math.ceil(output.length / 4); const price = costPerMillion[m.id] ?? { input: 0, output: 0 }; usage.inputTokens += inputTokens; usage.outputTokens += outputTokens; usage.usageEstimated ||= !data.usage; usage.estimatedUsd += (inputTokens * price.input + outputTokens * price.output) / 1_000_000; }
      return output;
      });
    },
  };
}

function membersFor(allowGemini: boolean, task: AiTask): PoolMember[] {
  const configured = config.ai.pool.filter((p) => p.id !== 'gemini' || allowGemini);
  const legacy: PoolMember[] = [];
  if (config.ai.provider === 'anthropic' && config.ai.key) legacy.push({ id: 'anthropic', label: 'Anthropic (legacy configured provider)', model: config.ai.model, complete: async (system, user, opts = {}) => withProviderSlot('anthropic', async () => {
    const maxTokens = Math.max(64, Math.min(config.ai.maxOutputTokens, opts.maxTokens ?? 1500));
    if (system.length + user.length > config.ai.maxInputChars) throw new ProviderError('AI request exceeded the configured input-size limit.', 413);
    await reserveBudget('anthropic', system, user, maxTokens, task.startsWith('research'));
    const res = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'x-api-key': config.ai.key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }, body: JSON.stringify({ model: config.ai.model, max_tokens: maxTokens, system, messages: [{ role: 'user', content: user }] }), signal: AbortSignal.timeout(60_000) });
    if (!res.ok) throw new ProviderError(`Anthropic returned ${res.status}`, res.status, parseRetryAfter(res.headers.get('retry-after')));
    const data = await res.json() as { content?: Array<{ type: string; text?: string }>; usage?: { input_tokens?: number; output_tokens?: number } };
    const usage = providerUsage.get('anthropic'); if (usage) { const inputTokens = data.usage?.input_tokens ?? Math.ceil((system.length + user.length) / 4); const outputTokens = data.usage?.output_tokens ?? Math.ceil((data.content ?? []).map((x) => x.text ?? '').join('').length / 4); usage.inputTokens += inputTokens; usage.outputTokens += outputTokens; usage.usageEstimated ||= !data.usage; usage.estimatedUsd += ((inputTokens * 1) + (outputTokens * 5)) / 1_000_000; }
    return (data.content ?? []).filter((x) => x.type === 'text').map((x) => x.text ?? '').join('');
  }) });
  else if (config.ai.provider === 'openai-compatible' && (config.ai.key || config.ai.base) && !config.ai.usesOllamaDefault) legacy.push(openAiMember({ id: 'legacy-openai-compatible', label: 'Configured OpenAI-compatible provider', base: config.ai.base || 'https://api.openai.com/v1', key: config.ai.key, model: config.ai.model, timeoutMs: 60_000 }));
  const rank: Record<AiTask, string[]> = {
    simple: ['groq', 'cloudflare', 'gemini', 'openrouter', 'ollama'],
    document: ['groq', 'gemini', 'cloudflare', 'openrouter', 'ollama'],
    complex: ['gemini', 'groq', 'cloudflare', 'openrouter', 'ollama'],
    research: ['gemini', 'groq', 'cloudflare', 'openrouter', 'ollama'],
    'research-planner': ['groq', 'gemini', 'cloudflare', 'openrouter', 'ollama'],
    'research-evaluator': ['gemini', 'groq', 'cloudflare', 'openrouter', 'ollama'],
    'research-writer': ['gemini', 'groq', 'cloudflare', 'openrouter', 'ollama'],
    'research-auditor': ['gemini', 'groq', 'cloudflare', 'openrouter', 'ollama'],
    tapestry: ['groq', 'cloudflare', 'gemini', 'openrouter', 'ollama'],
  };
  const stageSetting = task === 'research-planner' ? config.ai.researchStageProviders.planner : task === 'research-evaluator' ? config.ai.researchStageProviders.evaluator : task === 'research-writer' ? config.ai.researchStageProviders.writer : task === 'research-auditor' ? config.ai.researchStageProviders.auditor : '';
  const stageModel = task === 'research-planner' ? config.ai.researchStageModels.planner : task === 'research-evaluator' ? config.ai.researchStageModels.evaluator : task === 'research-writer' ? config.ai.researchStageModels.writer : task === 'research-auditor' ? config.ai.researchStageModels.auditor : '';
  const pinned = stageSetting && configured.some((member) => member.id === stageSetting.toLowerCase()) ? stageSetting.toLowerCase() : '';
  const preferred = pinned || (!stageSetting ? rank[task].find((id) => configured.some((member) => member.id === id)) || '' : '');
  const order = pinned ? [pinned, ...rank[task].filter((id) => id !== pinned)] : rank[task];
  const ordered = configured.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id)).map((p) => openAiMember({ ...p, model: stageModel && p.id === preferred ? stageModel : p.model }, fetch, task.startsWith('research')));
  return task.startsWith('research-') ? [...ordered, ...legacy] : [...legacy, ...ordered];
}

export function getAiProvider(options: { allowGemini?: boolean; task?: AiTask } = {}): AiProvider | null {
  const allowGemini = options.allowGemini === true;
  const task = options.task ?? 'document';
  const members = membersFor(allowGemini, task);
  if (!members.length) return null;
  // Each caller owns its rotation state; shared pools caused cross-job attribution races.
  // Research stages use deterministic priority + failover; ordinary tasks retain configured rotation.
  const activePool = makeRotation(members, { mode: task.startsWith('research-') ? 'failover' : config.ai.rotation });
  return { get id() { return activePool.id; }, get model() { return activePool.model; }, get lastProvider() { return activePool.lastProvider; }, get lastModel() { return activePool.lastModel; }, get history() { return activePool.calls; }, complete: activePool.complete, stats: () => activePool.stats().map((row) => { const usage = providerUsage.get(row.id); const today = new Date().toISOString().slice(0, 10); return { ...row, inputTokens: usage?.day === today ? usage.inputTokens : 0, outputTokens: usage?.day === today ? usage.outputTokens : 0, estimatedUsd: usage?.day === today ? usage.estimatedUsd : 0, requestsToday: usage?.day === today ? usage.requestsToday : 0, usageEstimated: usage?.day === today ? usage.usageEstimated : true }; }) };
}

export function parseJson<T>(raw: string): T | null {
  const s = raw.replace(/```(?:json)?/gi, '').trim();
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(s.slice(a, b + 1)) as T; } catch { return null; }
}
