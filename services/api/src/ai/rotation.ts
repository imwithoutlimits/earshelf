/**
 * Spreads AI requests over several providers (Groq, Google Gemini, Cloudflare Workers AI, OpenRouter, optional local Ollama, or a legacy provider key),
 * so one provider's free-tier limit never stops a feature. Pure logic: the HTTP calls live in provider.ts, so this is easy to test.
 *
 * - `round-robin` (default): each request starts with the next provider in the list, spreading the load.
 * - `failover`: always starts at the first provider and only moves on when it fails.
 * - A provider that answers 429 (slow down) or fails is rested for a while and skipped. If everyone is resting, the one that
 *   comes back soonest is tried anyway, so a request is never refused only because of the rest timers.
 */
export interface Completion { (system: string, user: string, opts?: { maxTokens?: number; validate?: (output: string) => boolean; stage?: string }): Promise<string> }
export interface ProviderAttempt { provider: string; model: string; stage: string; outcome: 'ok' | 'error' | 'invalid' | 'timeout'; status: number; latencyMs: number; restMs: number; error?: string }
export interface PoolMember { id: string; label: string; model: string; complete: Completion }
export interface PoolProvider { id: string; model: string; complete: Completion; stats(): PoolStat[]; lastProvider?: string; lastModel?: string }
export interface PoolStat { id: string; label: string; model: string; ok: number; failed: number; restingMs: number; lastError: string; avgLatencyMs?: number; lastLatencyMs?: number; inputTokens?: number; outputTokens?: number; estimatedUsd?: number; requestsToday?: number }

/** Thrown by a member so the rotation knows why it failed. */
export class ProviderError extends Error {
  status: number; retryAfterMs: number;
  constructor(message: string, status = 0, retryAfterMs = 0) { super(message); this.name = 'ProviderError'; this.status = status; this.retryAfterMs = retryAfterMs; }
}

/** How long to leave a provider alone after a failure. A bad request (400) is our fault, not the provider's, so it is not rested. */
export function restFor(e: unknown): number {
  if (!(e instanceof ProviderError)) return 30_000; // network error or timeout
  if (e.status === 400 || e.status === 413 || e.status === 422) return 0;
  if (e.status === 401 || e.status === 403 || e.status === 404) return 10 * 60_000; // wrong or expired key: stop hammering it
  if (e.status === 429) return Math.min(10 * 60_000, Math.max(15_000, e.retryAfterMs || 60_000));
  return 30_000;
}

/**
 * Shape-only description of a response that failed validation, for server
 * logs: distinguishes malformed JSON from valid JSON with missing/wrong
 * fields and from adapter misreads, without logging any content values.
 * Key names are filtered to short identifier-like tokens.
 */
export function describeInvalidOutput(out: string): Record<string, unknown> {
  const trimmed = out.trim();
  const shape: Record<string, unknown> = {
    length: out.length,
    startsWithBrace: trimmed.startsWith('{'),
    startsWithBracket: trimmed.startsWith('['),
    hasCodeFence: trimmed.includes('```'),
  };
  try {
    const value: unknown = JSON.parse(trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
    shape.jsonParseable = true;
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const record = value as Record<string, unknown>;
      shape.topLevelKeys = Object.keys(record).filter((key) => /^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(key)).slice(0, 12);
      shape.approvedType = typeof record.approved;
      shape.issuesType = Array.isArray(record.issues) ? 'array' : typeof record.issues;
      shape.caveatsType = Array.isArray(record.caveats) ? 'array' : typeof record.caveats;
      shape.claimReviewsType = Array.isArray(record.claimReviews) ? 'array' : typeof record.claimReviews;
      if (Array.isArray(record.claimReviews)) shape.claimReviewsCount = record.claimReviews.length;
    } else {
      shape.topLevelType = Array.isArray(value) ? 'array' : typeof value;
    }
  } catch {
    shape.jsonParseable = false;
  }
  return shape;
}

export function parseRetryAfter(h: string | null | undefined, now = Date.now()): number {
  if (!h) return 0;
  const s = Number(h);
  if (Number.isFinite(s)) return Math.max(0, s * 1000);
  const t = Date.parse(h);
  return Number.isFinite(t) ? Math.max(0, t - now) : 0;
}

export function makeRotation(members: PoolMember[], o: { mode?: 'round-robin' | 'failover'; now?: () => number; onAttempt?: (a: ProviderAttempt) => void; onExhausted?: (stage: string, attempts: ProviderAttempt[]) => void } = {}): PoolProvider {
  // Structured per-attempt logging (no prompt/content): without this, a failed
  // research job only surfaces the last provider's error and the rest of the
  // failover chain is invisible in production logs.
  const logAttempt = o.onAttempt ?? ((a: ProviderAttempt) => console.log(JSON.stringify({ event: 'ai_provider_attempt', ...a })));
  const now = o.now ?? Date.now;
  const mode = o.mode ?? 'round-robin';
  const state = members.map(() => ({ until: 0, ok: 0, failed: 0, lastError: '', totalMs: 0, samples: 0, lastLatencyMs: 0 }));
  let cursor = 0;
  let lastProvider = ''; let lastModel = '';

  const complete: Completion = async (system, user, opts) => {
    if (!members.length) throw new Error('No AI provider is set up.');
    const start = mode === 'round-robin' ? cursor++ % members.length : 0;
    const order = members.map((_, i) => (start + i) % members.length);
    const t = now();
    const ready = order.filter((i) => state[i].until <= t);
    // Everyone is resting: try the one that is back soonest rather than refusing.
    const tryOrder = ready.length ? ready : [order.slice().sort((a, b) => state[a].until - state[b].until)[0]];
    let last: unknown = null;
    const attempts: ProviderAttempt[] = [];
    for (const i of tryOrder) {
      const started = now();
      let invalid = false;
      try {
        const memberOpts = opts ? { maxTokens: opts.maxTokens } : undefined;
        let out = await members[i].complete(system, user, memberOpts);
        if (!out || !out.trim()) { invalid = true; throw new ProviderError(`${members[i].label} sent an empty answer.`, 502); }
        if (opts?.validate && !opts.validate(out)) {
          // A malformed structured response is a provider failure: move to the next model
          // instead of spending another long request asking the same model to repair itself.
          invalid = true;
          console.log(JSON.stringify({ event: 'ai_invalid_format', provider: members[i].id, model: members[i].model, stage: opts?.stage ?? 'unknown', shape: describeInvalidOutput(out) }));
          throw new ProviderError(`${members[i].label} returned an invalid response format.`, 502);
        }
        lastProvider = members[i].id; lastModel = members[i].model;
        state[i].ok++; state[i].lastLatencyMs = Math.max(0, now() - started); state[i].totalMs += state[i].lastLatencyMs; state[i].samples++;
        logAttempt({ provider: members[i].id, model: members[i].model, stage: opts?.stage ?? 'unknown', outcome: 'ok', status: 200, latencyMs: state[i].lastLatencyMs, restMs: 0 });
        return out;
      } catch (e) {
        last = e;
        state[i].failed++; state[i].lastLatencyMs = Math.max(0, now() - started); state[i].totalMs += state[i].lastLatencyMs; state[i].samples++; state[i].lastError = e instanceof Error ? e.message.slice(0, 400) : 'failed';
        const rest = restFor(e);
        if (rest > 0) state[i].until = now() + rest;
        const name = (e as { name?: string } | null)?.name;
        const attempt: ProviderAttempt = { provider: members[i].id, model: members[i].model, stage: opts?.stage ?? 'unknown', outcome: invalid ? 'invalid' : (name === 'TimeoutError' || name === 'AbortError') ? 'timeout' : 'error', status: e instanceof ProviderError ? e.status : 0, latencyMs: state[i].lastLatencyMs, restMs: rest, error: state[i].lastError };
        attempts.push(attempt);
        logAttempt(attempt);
      }
    }
    (o.onExhausted ?? ((stage, list) => console.log(JSON.stringify({ event: 'ai_pool_exhausted', stage, attempts: list }))))(opts?.stage ?? 'unknown', attempts);
    if (attempts.length > 1 && last instanceof Error) {
      // Aggregate: keep the last error first (UI/retry classification key off it)
      // but name every provider tried, so job errors self-diagnose.
      const summary = attempts.map((a) => `${a.provider} ${a.outcome}${a.status ? ` ${a.status}` : ''} ${a.latencyMs}ms`).join('; ');
      throw new ProviderError(`${last.message} (all providers failed: ${summary})`, last instanceof ProviderError ? last.status : 504);
    }
    throw last instanceof Error ? last : new Error('The AI providers did not answer.');
  };

  return {
    id: 'rotation',
    get lastProvider() { return lastProvider; },
    get lastModel() { return lastModel; },
    get model() { return members.map((m) => m.model).join(' | '); },
    complete,
    stats: () => members.map((m, i) => ({ id: m.id, label: m.label, model: m.model, ok: state[i].ok, failed: state[i].failed, restingMs: Math.max(0, state[i].until - now()), lastError: state[i].lastError, avgLatencyMs: state[i].samples ? Math.round(state[i].totalMs / state[i].samples) : 0, lastLatencyMs: state[i].lastLatencyMs })),
  };
}

/** Structured retry classification for job-level retries: provider status/code first, message only as fallback. Internal 429/502 errors (daily caps, empty/invalid output) carry a status even though their message has no status digits. */
export function isRetryableProviderError(error: unknown): boolean {
  if (error instanceof ProviderError) return [429, 500, 502, 503, 504].includes(error.status);
  const e = error as { name?: string; code?: string; message?: string } | null;
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError') return true;
  if (e?.code && ['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_SOCKET'].includes(e.code)) return true;
  return /(?:\b429\b|\b500\b|\b502\b|\b503\b|\b504\b|timeout|timed out|fetch failed|network|socket)/i.test(e?.message ?? '');
}
