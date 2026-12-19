import { config } from '../config.ts';
import { makeRotation, parseJsonValue, parseRetryAfter, ProviderError, type PoolMember, type PoolProvider, type PoolStat } from './rotation.ts';

export type AiTask = 'simple' | 'document' | 'complex' | 'research' | 'tapestry';
/** Consent as stored/transported: boolean in-process, but D1/bridge rows return 1/0 (or '1'/'0'). Normalise at the pool boundary so a consented job (allow_gemini=1) is not treated as consent withheld. */
export type GeminiConsent = boolean | number | string | null | undefined;
export function normalizeAllowGemini(value: GeminiConsent): boolean {
  return value === true || value === 1 || value === '1' || value === 'true';
}

/**
 * Redact secrets from an upstream provider error body before it is logged.
 * Server logs only: the body must never reach user-facing diagnostics or API
 * responses, so callers log the redacted detail and throw a generic error.
 */
export function redactSecrets(text: string, knownSecret = ''): string {
  let out = text;
  if (knownSecret) out = out.split(knownSecret).join('[redacted]');
  return out
    .replace(/https?:\/\/[^\s/@:]+:[^\s/@]+@/gi, (m) => m.replace(/\/\/[^@]+@/, '//[redacted]@'))
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]')
    .replace(/\b(authorization|x-api-key|api[_-]?key|access[_-]?token|refresh[_-]?token|token|secret|password|passwd|credential)s?\b(\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;}&]+)/gi, '$1$2[redacted]')
    .replace(/\b(sk|gsk|xai|hf|ghp|gho|ghu|ghs|ghr|github_pat)[-_][A-Za-z0-9._~+/=-]{8,}/g, '[redacted]')
    .replace(/\bAIza[A-Za-z0-9._~+/=-]{8,}/g, '[redacted]')
    .replace(/([?&](?:key|api_key|apikey|token|access_token|secret|password)=)[^&\s]+/gi, '$1[redacted]');
}
export interface AiProvider {
  id: string;
  model: string;
  lastProvider?: string;
  lastModel?: string;
  complete(system: string, user: string, opts?: { maxTokens?: number; validate?: (output: string) => boolean; stage?: string; json?: boolean; timeoutMs?: number; deadlineAt?: number }): Promise<string>;
  stats?(): PoolStat[];
}

const costPerMillion: Record<string, { input: number; output: number }> = {
  groq: { input: 0.33, output: 0.71 }, gemini: { input: 1.50, output: 7.50 }, anthropic: { input: 1, output: 5 }, 'legacy-openai-compatible': { input: 1, output: 5 }, cloudflare: { input: 0, output: 0 }, openrouter: { input: 0, output: 0 }, ollama: { input: 0, output: 0 },
};
const dailySpend = new Map<string, { day: string; usd: number; requests: number }>();
const providerUsage = new Map<string, { inputTokens: number; outputTokens: number; estimatedUsd: number; requestsToday: number; day: string }>();
const inFlight = new Map<string, number>();
async function withProviderSlot<T>(id: string, run: () => Promise<T>): Promise<T> {
  const active = inFlight.get(id) ?? 0;
  const cap = Math.max(1, config.ai.maxConcurrent);
  if (active >= cap) throw new ProviderError(`${id} is at its concurrency limit`, 429, 5_000);
  inFlight.set(id, active + 1);
  try { return await run(); }
  finally { const remaining = (inFlight.get(id) ?? 1) - 1; if (remaining > 0) inFlight.set(id, remaining); else inFlight.delete(id); }
}
function reserveBudget(id: string, system: string, user: string, maxTokens: number): void {
  const price = costPerMillion[id] ?? { input: 0, output: 0 };
  const estimate = ((system.length + user.length) / 4 / 1_000_000) * price.input + (maxTokens / 1_000_000) * price.output;
  const day = new Date().toISOString().slice(0, 10);
  const current = dailySpend.get(id);
  const spent = current?.day === day ? current.usd : 0;
  const requests = current?.day === day ? current.requests : 0;
  const limit = Math.max(0, config.ai.maxDailyUsd);
  const requestLimit = config.ai.dailyRequests[id as keyof typeof config.ai.dailyRequests] ?? config.ai.dailyRequests.default;
  if (requestLimit > 0 && requests >= requestLimit) throw new ProviderError(`${id} daily request safeguard reached`, 429, 60 * 60_000);
  if (estimate > 0 && spent + estimate > limit) throw new ProviderError(`${id} daily AI budget reached`, 429, 60 * 60_000);
  dailySpend.set(id, { day, usd: spent + estimate, requests: requests + 1 });
  const usage = providerUsage.get(id); providerUsage.set(id, { inputTokens: usage?.day === day ? usage.inputTokens : 0, outputTokens: usage?.day === day ? usage.outputTokens : 0, estimatedUsd: usage?.day === day ? usage.estimatedUsd : 0, requestsToday: requests + 1, day });
}

export function openAiMember(m: { id: string; label: string; base: string; key: string; model: string; timeoutMs: number }, f: typeof fetch = fetch): PoolMember {
  return {
    id: m.id, label: m.label, model: m.model,
    async complete(system, user, opts = {}) {
      return withProviderSlot(m.id, async () => {
      const requestedTokens = Math.max(64, Math.min(config.ai.maxOutputTokens, opts.maxTokens ?? 1500));
      // Reasoning models (GLM via OpenRouter, GPT-OSS via Groq) spend output
      // tokens thinking before any visible content: with the small budgets
      // used for evaluating/planning they returned empty/invalid answers in
      // production. Cap reasoning effort where supported and, for OpenRouter/Cloudflare
      // (Qwen reasoning ate the whole 2,400-token audit budget in production:
      // finishReason length, empty answer), add headroom so reasoning cannot
      // consume the entire answer budget. Groq gets no headroom: its TPM
      // accounting counts max_completion_tokens against the limit.
      const maxTokens = (m.id === 'openrouter' || m.id === 'cloudflare') ? Math.min(config.ai.maxOutputTokens, requestedTokens + 2048) : requestedTokens;
      if (system.length + user.length > config.ai.maxInputChars) throw new ProviderError('AI request exceeded the configured input-size limit.', 413);
      reserveBudget(m.id, system, user, maxTokens);
      const headers: Record<string, string> = { 'content-type': 'application/json', ...(m.key ? { Authorization: `Bearer ${m.key}` } : {}) };
      if (m.id === 'openrouter') { headers['HTTP-Referer'] = 'https://theearshelf.app'; headers['X-Title'] = 'Earshelf and Tapestry'; }
      const reasoning = m.id === 'openrouter' ? { reasoning: { effort: 'low', exclude: true } }
        : m.id === 'groq' && m.model.startsWith('openai/gpt-oss') ? { reasoning_effort: 'low' } : {};
      // JSON mode is verifying-only (0-80% stages keep main's exact request
      // shape): Gemini returned malformed audit JSON and Groq truncated
      // audit JSON in prod at default temperature. Cloudflare/legacy/local
      // excluded (support unverified; Cloudflare is last at verifying anyway).
      const jsonMode = opts.stage === 'verifying' && !!opts.json && ['gemini', 'groq', 'openrouter'].includes(m.id)
        ? { response_format: { type: 'json_object' }, temperature: 0.2 } : {};
      const res = await f(`${m.base}/chat/completions`, {
        method: 'POST', headers,
        body: JSON.stringify({ model: m.model, ...reasoning, ...jsonMode, ...(m.model.startsWith('openai/gpt-oss') ? { max_completion_tokens: maxTokens } : { max_tokens: maxTokens }), messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
        signal: AbortSignal.timeout(opts.timeoutMs !== undefined ? Math.max(1, Math.min(m.timeoutMs, opts.timeoutMs)) : m.timeoutMs),
      });
      if (!res.ok) {
        // Capture a redacted, truncated upstream error body in SERVER LOGS
        // ONLY: a bare "returned 413" cannot distinguish payload-too-large
        // from rate-limit/context errors, but the body must never leak into
        // user-facing job errors/diagnostics, so the thrown error is generic.
        const detail = redactSecrets(await res.text().catch(() => ''), m.key).replace(/\s+/g, ' ').trim().slice(0, 300);
        if (detail) console.log(JSON.stringify({ event: 'ai_upstream_error', provider: m.id, model: m.model, status: res.status, detail }));
        const quota = res.status === 429 && /(daily[^.]{0,60}(allocation|quota|limit)|used up[^.]{0,60}daily|free allocation|neurons)/i.test(detail); // confirmed daily exhaustion, any stage
        const untilMidnightUtc = (() => { const d = new Date(); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1) - d.getTime(); })();
        throw new ProviderError(`${m.label} returned ${res.status}`, res.status, quota ? Math.max(parseRetryAfter(res.headers.get('retry-after')), untilMidnightUtc) : parseRetryAfter(res.headers.get('retry-after')), quota);
      }
      const data = (await res.json()) as { choices?: Array<{ finish_reason?: string; message?: { content?: string | Array<{ type?: string; text?: string }>; reasoning?: unknown; reasoning_content?: unknown } }> };
      const choice = data.choices?.[0];
      const content = choice?.message?.content;
      const output = typeof content === 'string' ? content : Array.isArray(content) ? content.map((x) => x.text ?? '').join('') : '';
      if (!output.trim()) console.log(JSON.stringify({ event: 'ai_empty_answer', provider: m.id, model: m.model, finishReason: choice?.finish_reason ?? null, hasReasoning: !!(choice?.message?.reasoning || choice?.message?.reasoning_content), maxTokens }));
      const usage = providerUsage.get(m.id); if (usage) { const inputTokens = Math.ceil((system.length + user.length) / 4); const outputTokens = Math.ceil(output.length / 4); const price = costPerMillion[m.id] ?? { input: 0, output: 0 }; usage.inputTokens += inputTokens; usage.outputTokens += outputTokens; usage.estimatedUsd += (inputTokens * price.input + outputTokens * price.output) / 1_000_000; }
      return output;
      });
    },
  };
}


/** True when a base URL points at a local/self-hosted endpoint (Ollama-style). */
export function isLocalAiBase(base: string): boolean {
  try {
    const host = new URL(base).hostname.toLowerCase();
    return host === 'ollama' || host === 'localhost' || host === '127.0.0.1' || host === '::1'
      || /^192\.168\./.test(host) || /^10\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host)
      || !host.includes('.');
  } catch { return false; }
}

/**
 * A legacy openai-compatible member whose model name belongs to a hosted
 * provider (Claude/GPT/Gemini) but whose base URL is a local endpoint can
 * never succeed: the local server does not have that model. Production hit
 * exactly this (a Claude model name sent to local Ollama, prepended in the
 * rotation). Exclude it from generation and warn once instead of failing
 * every rotation that lands on it.
 */
export function isMismatchedLegacyConfig(cfg: { provider: string; base: string; model: string }): boolean {
  return cfg.provider === 'openai-compatible' && isLocalAiBase(cfg.base)
    && /^(claude|gpt-|chatgpt|o1[-.]|o3[-.]|o4[-.]|gemini)/i.test(cfg.model.trim());
}

/**
 * Research synthesis/audit must never rotate onto a free-tier router model
 * of unknown identity, a small local model, or the mismatched legacy member
 * above. Those stages need a known, capable model; weak members remain
 * available to lighter tasks.
 */
/** Why a member is excluded from research, or null when eligible. Surfaced in pool logs/diagnostics so env problems are visible without guessing. */
export function researchExclusionReason(member: { id: string; model: string }): string | null {
  if (member.id === 'ollama') return 'local model excluded from research';
  if (member.id === 'openrouter' && (member.model === 'openrouter/free' || member.model.endsWith(':free'))) return 'free-router model excluded from research; set OPENROUTER_MODEL to a named model';
  if (member.id === 'legacy-openai-compatible' && isMismatchedLegacyConfig(config.ai)) return 'legacy model/base mismatch';
  return null;
}
export function isResearchEligibleMember(member: { id: string; model: string }): boolean {
  if (member.id === 'ollama') return false;
  if (member.id === 'openrouter' && (member.model === 'openrouter/free' || member.model.endsWith(':free'))) return false;
  if (member.id === 'legacy-openai-compatible' && isMismatchedLegacyConfig(config.ai)) return false;
  return true;
}

let warnedLegacyMismatch = false;

let pools = new Map<string, PoolProvider>();
export interface PoolInfo { members: Array<{ id: string; model: string }>; excluded: Array<{ id: string; reason: string }> }
function membersFor(allowGemini: boolean, task: AiTask): { members: PoolMember[]; excluded: Array<{ id: string; reason: string }> } {
  const excluded: Array<{ id: string; reason: string }> = [];
  for (const id of ['groq', 'gemini', 'cloudflare', 'openrouter']) if (!config.ai.pool.some((p) => p.id === id)) excluded.push({ id, reason: 'not configured (missing API key or base/account id)' });
  if (!allowGemini && config.ai.pool.some((p) => p.id === 'gemini')) excluded.push({ id: 'gemini', reason: 'Gemini consent not given for this user/job' });
  const configured = config.ai.pool.filter((p) => p.id !== 'gemini' || allowGemini);
  const legacy: PoolMember[] = [];
  if (config.ai.provider === 'anthropic' && config.ai.key) legacy.push({ id: 'anthropic', label: 'Anthropic (legacy configured provider)', model: config.ai.model, complete: async (system, user, opts = {}) => withProviderSlot('anthropic', async () => {
    const maxTokens = Math.max(64, Math.min(config.ai.maxOutputTokens, opts.maxTokens ?? 1500));
    if (system.length + user.length > config.ai.maxInputChars) throw new ProviderError('AI request exceeded the configured input-size limit.', 413);
    reserveBudget('anthropic', system, user, maxTokens);
    const res = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'x-api-key': config.ai.key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }, body: JSON.stringify({ model: config.ai.model, max_tokens: maxTokens, system, messages: [{ role: 'user', content: user }] }), signal: AbortSignal.timeout(opts.timeoutMs !== undefined ? Math.max(1, Math.min(60_000, opts.timeoutMs)) : 60_000) });
    if (!res.ok) throw new ProviderError(`Anthropic returned ${res.status}`, res.status, parseRetryAfter(res.headers.get('retry-after')));
    const data = await res.json() as { content?: Array<{ type: string; text?: string }>; usage?: { input_tokens?: number; output_tokens?: number } };
    const usage = providerUsage.get('anthropic'); if (usage && data.usage) { usage.inputTokens += data.usage.input_tokens ?? 0; usage.outputTokens += data.usage.output_tokens ?? 0; usage.estimatedUsd += (((data.usage.input_tokens ?? 0) * 1) + ((data.usage.output_tokens ?? 0) * 5)) / 1_000_000; }
    return (data.content ?? []).filter((x) => x.type === 'text').map((x) => x.text ?? '').join('');
  }) });
  else if (config.ai.provider === 'openai-compatible' && (config.ai.key || config.ai.base) && !config.ai.usesOllamaDefault) {
    if (isMismatchedLegacyConfig(config.ai)) {
      excluded.push({ id: 'legacy-openai-compatible', reason: researchExclusionReason({ id: 'legacy-openai-compatible', model: config.ai.model }) ?? 'legacy model/base mismatch' });
      if (!warnedLegacyMismatch) { warnedLegacyMismatch = true; console.warn(JSON.stringify({ event: 'ai_legacy_config_excluded', reason: 'AI_MODEL names a hosted-provider model but AI_BASE_URL is a local endpoint; that model cannot exist there. Fix AI_MODEL to a model the endpoint serves, or clear AI_BASE_URL/AI_MODEL.', model: config.ai.model })); }
    } else legacy.push(openAiMember({ id: 'legacy-openai-compatible', label: 'Configured OpenAI-compatible provider', base: config.ai.base || 'https://api.openai.com/v1', key: config.ai.key, model: config.ai.model, timeoutMs: 120_000 }));
  }
  const rank: Record<AiTask, string[]> = {
    simple: ['groq', 'cloudflare', 'gemini', 'openrouter', 'ollama'],
    document: ['groq', 'gemini', 'cloudflare', 'openrouter', 'ollama'],
    complex: ['gemini', 'groq', 'cloudflare', 'openrouter', 'ollama'],
    research: ['gemini', 'groq', 'cloudflare', 'openrouter', 'ollama'],
    tapestry: ['groq', 'cloudflare', 'gemini', 'openrouter', 'ollama'],
  };
  const order = rank[task];
  const ranked = configured.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id)).map((p) => openAiMember(p));
  if (task === 'research') {
    // Rank order for research: gemini (consent-gated) > groq > cloudflare >
    // openrouter (non-free) > valid legacy. Weak/unknown members are excluded
    // entirely rather than rotated onto for writing/auditing.
    const all = [...ranked, ...legacy];
    for (const m of all) { const reason = researchExclusionReason(m); if (reason) excluded.push({ id: m.id, reason }); }
    return { members: all.filter(isResearchEligibleMember), excluded };
  }
  return { members: [...legacy, ...ranked], excluded };
}

/** Research pool composition + exclusion reasons, for diagnostics (no secrets). */
export function researchPoolInfo(allowGemini: GeminiConsent): PoolInfo {
  const { members, excluded } = membersFor(normalizeAllowGemini(allowGemini), 'research');
  return { members: members.map((m) => ({ id: m.id, model: m.model })), excluded };
}

export function getAiProvider(options: { allowGemini?: GeminiConsent; task?: AiTask; poolVariant?: 'standard' | 'critical' } = {}): AiProvider | null {
  const allowGemini = normalizeAllowGemini(options.allowGemini);
  const task = options.task ?? 'document';
  // 'critical' isolates writing/verifying rest state from planning/evaluating:
  // non-critical stages must not bench (rest) the providers writing needs.
  const variant = options.poolVariant ?? 'standard';
  const { members, excluded } = membersFor(allowGemini, task);
  if (!members.length) return null;
  // Research stages are sequential and quality-sensitive: always fail over in
  // rank order instead of round-robin, whatever AI_ROTATION says for lighter tasks.
  const mode = task === 'research' ? 'failover' as const : config.ai.rotation;
  const key = `${allowGemini}:${task}:${variant}:${members.map((m) => `${m.id}:${m.model}`).join(',')}:${mode}`;
  let pool = pools.get(key);
  // Verifying-only prior (job 80d759f5: OpenRouter 3-13s verifying;
  // Gemini 38-91s invalid, Cloudflare 68-108s empty). Planning/evaluating/
  // writing keep main's rank order exactly — they work, do not disrupt.
  const stageOrder = task === 'research' ? { verifying: ['openrouter', 'groq', 'gemini', 'cloudflare'] } : undefined;
  if (!pool) { pool = makeRotation(members, { mode, stageOrder }); pools.set(key, pool); console.log(JSON.stringify({ event: 'ai_pool', task, variant, members: members.map((m) => ({ id: m.id, model: m.model })), excluded })); }
  const activePool = pool;
  return { get id() { return activePool.id; }, get model() { return activePool.model; }, get lastProvider() { return activePool.lastProvider; }, get lastModel() { return activePool.lastModel; }, complete: activePool.complete, stats: () => activePool.stats().map((row) => { const usage = providerUsage.get(row.id); const today = new Date().toISOString().slice(0, 10); return { ...row, inputTokens: usage?.day === today ? usage.inputTokens : 0, outputTokens: usage?.day === today ? usage.outputTokens : 0, estimatedUsd: usage?.day === today ? usage.estimatedUsd : 0, requestsToday: usage?.day === today ? usage.requestsToday : 0 }; }) };
}

export function parseJson<T>(raw: string, opts?: { robust?: boolean }): T | null {
  // Default is main's exact parser (fence-strip + brace slice) so every
  // pre-verifying stage parses identically to main. Robust extraction
  // (prose-wrapped / trailing-comma repair, truncated never fabricated)
  // is opt-in for verifying audit output only.
  if (opts?.robust) {
    const value = parseJsonValue(raw);
    return value && typeof value === 'object' ? value as T : null;
  }
  const s = raw.replace(/```(?:json)?/gi, '').trim();
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(s.slice(a, b + 1)) as T; } catch { return null; }
}
