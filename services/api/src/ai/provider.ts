import { config } from '../config.ts';
import { makeRotation, parseRetryAfter, ProviderError, type PoolMember, type PoolProvider } from './rotation.ts';

export interface AiProvider {
  id: string;
  model: string;
  complete(system: string, user: string, opts?: { maxTokens?: number }): Promise<string>;
  /** Present only when several providers share the work (see rotation.ts). */
  stats?(): import('./rotation.ts').PoolStat[];
}

const anthropic: AiProvider = {
  id: 'anthropic',
  get model() { return config.ai.model; },
  async complete(system, user, opts = {}) {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': config.ai.key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: config.ai.model, max_tokens: opts.maxTokens ?? 1500, system, messages: [{ role: 'user', content: user }] }),
    });
    if (!res.ok) throw new ProviderError(`AI provider returned ${res.status}`, res.status, parseRetryAfter(res.headers.get('retry-after')));
    const data = (await res.json()) as { content: Array<{ type: string; text?: string }> };
    return data.content.filter((b) => b.type === 'text').map((b) => b.text ?? '').join('');
  },
};

/** OpenAI, Ollama (/v1), LM Studio and any other server with a chat-completions endpoint. */
const openaiCompatible: AiProvider = {
  id: 'openai-compatible',
  get model() { return config.ai.model; },
  async complete(system, user, opts = {}) {
    const res = await fetch(`${config.ai.base || 'https://api.openai.com/v1'}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(config.ai.key ? { Authorization: `Bearer ${config.ai.key}` } : {}) },
      body: JSON.stringify({ model: config.ai.model, max_tokens: opts.maxTokens ?? 1500, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
    });
    if (!res.ok) throw new ProviderError(`AI provider returned ${res.status}`, res.status, parseRetryAfter(res.headers.get('retry-after')));
    const data = (await res.json()) as { choices: Array<{ message: { content: string } }> };
    return data.choices[0]?.message?.content ?? '';
  },
};

/** One chat-completions provider from the pool (Groq, Google AI Studio, OpenRouter, Ollama). All of them speak the OpenAI format. */
export function openAiMember(m: { id: string; label: string; base: string; key: string; model: string; timeoutMs: number }, f: typeof fetch = fetch): PoolMember {
  return {
    id: m.id, label: m.label, model: m.model,
    async complete(system, user, opts = {}) {
      const res = await f(`${m.base}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(m.key ? { Authorization: `Bearer ${m.key}` } : {}) },
        body: JSON.stringify({ model: m.model, max_tokens: opts.maxTokens ?? 1500, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
        signal: AbortSignal.timeout(m.timeoutMs),
      });
      if (!res.ok) throw new ProviderError(`${m.label} returned ${res.status}`, res.status, parseRetryAfter(res.headers.get('retry-after')));
      const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
      return data.choices?.[0]?.message?.content ?? '';
    },
  };
}

let pool: PoolProvider | null | undefined;
let poolKey = '';

/**
 * The list of providers to rotate over, in order: a paid key or address you set yourself (AI_*) first, then the free ones whose keys
 * are present, then the local Ollama. Nothing is called until a feature is used, and a provider with no key is left out.
 */
export function buildPool(): PoolMember[] {
  const out: PoolMember[] = [];
  const a = config.ai;
  if (a.provider === 'anthropic' && a.key) out.push({ id: 'anthropic', label: 'Anthropic', model: a.model, complete: (s, u, o) => anthropic.complete(s, u, o) });
  else if (a.provider === 'openai-compatible' && (a.key || a.base) && !a.usesOllamaDefault) out.push({ id: 'openai-compatible', label: 'Your AI provider', model: a.model, complete: (s, u, o) => openaiCompatible.complete(s, u, o) });
  for (const p of a.pool) out.push(openAiMember({ ...p, timeoutMs: p.id === 'ollama' ? 120_000 : 45_000 }));
  return out;
}

/** Returns null when no provider is configured, so AI features switch off cleanly. */
export function getAiProvider(): AiProvider | null {
  const members = buildPool();
  if (!members.length) return null;
  // One provider and no rotation wanted: behave exactly as before.
  if (members.length === 1 && members[0].id === 'anthropic') return anthropic;
  if (members.length === 1 && members[0].id === 'openai-compatible') return openaiCompatible;
  const key = members.map((m) => `${m.id}:${m.model}`).join(',') + config.ai.rotation;
  if (!pool || key !== poolKey) { pool = makeRotation(members, { mode: config.ai.rotation }); poolKey = key; }
  return pool;
}

export function parseJson<T>(raw: string): T | null {
  const s = raw.replace(/```(?:json)?/gi, '').trim();
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(s.slice(a, b + 1)) as T; } catch { return null; }
}
