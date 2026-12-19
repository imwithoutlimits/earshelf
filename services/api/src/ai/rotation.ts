/**
 * Spreads AI requests over several providers (Groq, Google Gemini, Cloudflare Workers AI, OpenRouter, optional local Ollama, or a legacy provider key),
 * so one provider's free-tier limit never stops a feature. Pure logic: the HTTP calls live in provider.ts, so this is easy to test.
 *
 * - `round-robin` (default): each request starts with the next provider in the list, spreading the load.
 * - `failover`: always starts at the first provider and only moves on when it fails.
 * - A provider that answers 429 (slow down) or fails is rested for a while and skipped. If everyone is resting, the one that
 *   comes back soonest is tried anyway, so a request is never refused only because of the rest timers.
 */
export interface Completion { (system: string, user: string, opts?: { maxTokens?: number; validate?: (output: string) => boolean; stage?: string; json?: boolean; timeoutMs?: number; deadlineAt?: number }): Promise<string> }
export interface ProviderAttempt { provider: string; model: string; stage: string; outcome: 'ok' | 'error' | 'invalid' | 'timeout'; status: number; latencyMs: number; restMs: number; error?: string }
export interface PoolMember { id: string; label: string; model: string; complete: Completion }
export interface PoolProvider { id: string; model: string; complete: Completion; stats(): PoolStat[]; lastProvider?: string; lastModel?: string }
export interface PoolStat { id: string; label: string; model: string; ok: number; failed: number; restingMs: number; lastError: string; avgLatencyMs?: number; lastLatencyMs?: number; inputTokens?: number; outputTokens?: number; estimatedUsd?: number; requestsToday?: number }

/** Thrown by a member so the rotation knows why it failed. */
export class ProviderError extends Error {
  status: number; retryAfterMs: number; dailyQuota: boolean;
  constructor(message: string, status = 0, retryAfterMs = 0, dailyQuota = false) { super(message); this.name = 'ProviderError'; this.status = status; this.retryAfterMs = retryAfterMs; this.dailyQuota = dailyQuota; }
}

/** How long to leave a provider alone after a failure. A bad request (400) is our fault, not the provider's, so it is not rested. */
export function restFor(e: unknown, stage?: string): number {
  if (!(e instanceof ProviderError)) return 30_000; // network error or timeout
  if (e.status === 400 || e.status === 413 || e.status === 422) return 0;
  if (e.status === 401 || e.status === 403 || e.status === 404) return 10 * 60_000; // wrong or expired key: stop hammering it
  // Confirmed daily-quota exhaustion is a GLOBAL fact (prod: Cloudflare
  // reported its daily allocation exhausted during writing, before
  // verifying): honoured until reset whichever stage learned it. Ordinary
  // 429s (TPM/rate limits) keep main's exact 10-minute cap at every stage,
  // so provider selection elsewhere is unchanged.
  if (e.status === 429) return Math.min(e.dailyQuota ? 24 * 60 * 60_000 : 10 * 60_000, Math.max(15_000, e.retryAfterMs || 60_000));
  return 30_000;
}


/** Balanced {...}/[...] candidates in text, respecting JSON strings/escapes. */
function balancedCandidates(text: string): string[] {
  const out: string[] = [];
  for (let start = 0; start < text.length; start++) {
    if (text[start] !== '{' && text[start] !== '[') continue;
    let depth = 0, inString = false, escaped = false;
    for (let i = start; i < text.length; i++) {
      const ch = text[i];
      if (inString) { if (escaped) escaped = false; else if (ch === '\\') escaped = true; else if (ch === '"') inString = false; continue; }
      if (ch === '"') inString = true;
      else if (ch === '{' || ch === '[') depth++;
      else if (ch === '}' || ch === ']') { depth--; if (depth === 0) { out.push(text.slice(start, i + 1)); break; } if (depth < 0) break; }
    }
    if (out.length >= 8) break;
  }
  return out;
}
/** Remove trailing commas outside strings (safe, common model slip). */
function stripTrailingCommas(text: string): string {
  let out = '', inString = false, escaped = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) { out += ch; if (escaped) escaped = false; else if (ch === '\\') escaped = true; else if (ch === '"') inString = false; continue; }
    if (ch === '"') { inString = true; out += ch; continue; }
    if (ch === ',') { let j = i + 1; while (j < text.length && /\s/.test(text[j])) j++; if (text[j] === '}' || text[j] === ']') continue; }
    out += ch;
  }
  return out;
}
/**
 * Robustly extract a JSON value from model output: fenced blocks (Gemini
 * repeatedly returned ```json fences that failed naive parsing in prod),
 * prose around the object, and trailing commas. Truncated JSON is NOT
 * repaired by inventing closers — that could fabricate completeness.
 */
export function parseJsonValue(raw: string): unknown {
  const candidates: string[] = [];
  for (const m of raw.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)) candidates.push(m[1].trim());
  candidates.push(...balancedCandidates(raw));
  candidates.push(raw.trim());
  for (const c of candidates) {
    if (!c) continue;
    try { return JSON.parse(c); } catch { /* try repaired */ }
    try { return JSON.parse(stripTrailingCommas(c)); } catch { /* next candidate */ }
  }
  return null;
}

/**
 * Shape-only description of a response that failed validation, for server
 * logs: distinguishes malformed JSON from valid JSON with missing/wrong
 * fields and from adapter misreads, without logging any content values.
 * Key names are filtered to short identifier-like tokens.
 */
export function describeInvalidOutput(out: string, stage?: string): Record<string, unknown> {
  const trimmed = out.trim();
  const shape: Record<string, unknown> = {
    length: out.length,
    startsWithBrace: trimmed.startsWith('{'),
    startsWithBracket: trimmed.startsWith('['),
    hasCodeFence: trimmed.includes('```'),
  };
  // Robust extraction is verifying-only; other stages keep main's exact
  // fence-strip + brace-slice diagnostic parse.
  let value: unknown = null;
  if (stage === 'verifying') value = parseJsonValue(out);
  else { try { value = JSON.parse(trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')); } catch { value = null; } }
  if (value !== null) {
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
  } else {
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

export function makeRotation(members: PoolMember[], o: { mode?: 'round-robin' | 'failover'; now?: () => number; onAttempt?: (a: ProviderAttempt) => void; onExhausted?: (stage: string, attempts: ProviderAttempt[]) => void; stageOrder?: Record<string, string[]> } = {}): PoolProvider {
  // Structured per-attempt logging (no prompt/content): without this, a failed
  // research job only surfaces the last provider's error and the rest of the
  // failover chain is invisible in production logs.
  const logAttempt = o.onAttempt ?? ((a: ProviderAttempt) => console.log(JSON.stringify({ event: 'ai_provider_attempt', ...a })));
  const now = o.now ?? Date.now;
  const mode = o.mode ?? 'round-robin';
  const state = members.map(() => ({ until: 0, quotaUntil: 0, ok: 0, failed: 0, lastError: '', totalMs: 0, samples: 0, lastLatencyMs: 0 }));
  // Verifying-only affinity: planning/evaluating/writing work (0-80%) and
  // must not be disrupted, so success memory / stage-rest / priors apply
  // ONLY at verifying (82%). There, a provider that succeeds is preferred
  // for the next chunk; one that returns invalid/empty/timeout is rested
  // for verifying (10 min) instead of being retried first on every chunk
  // after a short global rest. Prod evidence: OpenRouter verified every
  // chunk in 3-13s while Gemini/Cloudflare burned 40-108s per chunk.
  const stageState = new Map<string, Array<{ ok: number; invalid: number; errors: number; totalMs: number; samples: number; until: number }>>();
  const stageRow = (stage: string) => { let row = stageState.get(stage); if (!row) { row = members.map(() => ({ ok: 0, invalid: 0, errors: 0, totalMs: 0, samples: 0, until: 0 })); stageState.set(stage, row); } return row; };
  let cursor = 0;
  let lastProvider = ''; let lastModel = '';

  const complete: Completion = async (system, user, opts) => {
    if (!members.length) throw new Error('No AI provider is set up.');
    const stage = opts?.stage ?? 'unknown';
    const verifying = stage === 'verifying';
    const srow = stageRow('verifying');
    const start = mode === 'round-robin' ? cursor++ % members.length : 0;
    let order = members.map((_, i) => (start + i) % members.length);
    const prior = verifying ? o.stageOrder?.verifying : undefined;
    if (prior?.length) order = order.slice().sort((a, b) => { const ia = prior.indexOf(members[a].id), ib = prior.indexOf(members[b].id); return (ia < 0 ? prior.length : ia) - (ib < 0 ? prior.length : ib); });
    const t = now();
    const score = (i: number) => { const r = srow[i]; const avg = r.samples ? r.totalMs / r.samples : 0; return r.ok * 3 - r.invalid * 4 - r.errors * 2 - avg / 30_000; };
    const affinity = mode === 'failover' && verifying;
    const ready = order.filter((i) => state[i].until <= t && state[i].quotaUntil <= t && (!affinity || srow[i].until <= t));
    if (affinity) ready.sort((a, b) => (score(b) - score(a)) || (order.indexOf(a) - order.indexOf(b)));
    // Everyone resting: main tries the soonest back — EXCEPT at verifying,
    // where that escape hatch would immediately retry a stage-rested
    // provider on the next chunk. No eligible verifying provider is a
    // controlled failure; the chunk is retained qualified, never verified.
    // Daily-quota rest is never bypassed by the soonest-try escape hatch,
    // at any stage: an exhausted allocation cannot succeed before reset.
    const quotaEligible = order.filter((i) => state[i].quotaUntil <= t);
    if (!ready.length && !quotaEligible.length) {
      const err = new ProviderError('All providers have exhausted their daily quota; resting until reset.', 429);
      (o.onExhausted ?? ((s, list) => console.log(JSON.stringify({ event: 'ai_pool_exhausted', stage: s, attempts: list }))))(stage, []);
      throw err;
    }
    if (verifying && !ready.length) {
      const err = new ProviderError('All verifying providers are resting after invalid, empty, timed-out or quota responses; audit chunk deferred and retained qualified.', 502);
      (o.onExhausted ?? ((s, list) => console.log(JSON.stringify({ event: 'ai_pool_exhausted', stage: s, attempts: list }))))(stage, []);
      throw err;
    }
    const tryOrder = ready.length ? ready : [quotaEligible.slice().sort((a, b) => state[a].until - state[b].until)[0]];
    let last: unknown = null;
    const attempts: ProviderAttempt[] = [];
    for (const i of tryOrder) {
      const started = now();
      let invalid = false;
      try {
        // Absolute verifying deadline: each attempt gets only the time left,
        // recomputed after earlier failovers, never a fresh full timeout.
        let timeoutMs = opts?.timeoutMs;
        if (opts?.deadlineAt !== undefined) {
          timeoutMs = opts.deadlineAt - now();
          if (timeoutMs <= 0) throw new ProviderError('Evidence-audit time budget reached before this provider attempt; chunk retained qualified.', 504);
        }
        const memberOpts = opts ? { maxTokens: opts.maxTokens, stage: opts.stage, json: verifying && (opts.json ?? !!opts.validate), timeoutMs } : undefined;
        let out = await members[i].complete(system, user, memberOpts);
        if (!out || !out.trim()) { invalid = true; throw new ProviderError(`${members[i].label} sent an empty answer.`, 502); }
        if (opts?.validate && !opts.validate(out)) {
          // A malformed structured response is a provider failure: move to the next model
          // instead of spending another long request asking the same model to repair itself.
          invalid = true;
          console.log(JSON.stringify({ event: 'ai_invalid_format', provider: members[i].id, model: members[i].model, stage: opts?.stage ?? 'unknown', shape: describeInvalidOutput(out, stage) }));
          throw new ProviderError(`${members[i].label} returned an invalid response format.`, 502);
        }
        lastProvider = members[i].id; lastModel = members[i].model;
        if (verifying) { srow[i].ok++; srow[i].samples++; srow[i].totalMs += Math.max(0, now() - started); } state[i].ok++; state[i].lastLatencyMs = Math.max(0, now() - started); state[i].totalMs += state[i].lastLatencyMs; state[i].samples++;
        logAttempt({ provider: members[i].id, model: members[i].model, stage: opts?.stage ?? 'unknown', outcome: 'ok', status: 200, latencyMs: state[i].lastLatencyMs, restMs: 0 });
        return out;
      } catch (e) {
        last = e;
        state[i].failed++; state[i].lastLatencyMs = Math.max(0, now() - started); state[i].totalMs += state[i].lastLatencyMs; state[i].samples++; state[i].lastError = e instanceof Error ? e.message.slice(0, 400) : 'failed';
        const rest = restFor(e, stage);
        if (rest > 0) state[i].until = now() + rest;
        if (e instanceof ProviderError && e.dailyQuota && rest > 0) state[i].quotaUntil = now() + rest;
        if (verifying) {
          srow[i].samples++; srow[i].totalMs += Math.max(0, now() - started);
          const errName = (e as { name?: string } | null)?.name;
          if (invalid) { srow[i].invalid++; srow[i].until = now() + 10 * 60_000; }
          else if (errName === 'TimeoutError' || errName === 'AbortError') { srow[i].errors++; srow[i].until = now() + 5 * 60_000; }
          else srow[i].errors++;
        }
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
