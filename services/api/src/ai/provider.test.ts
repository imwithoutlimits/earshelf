import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { getAiProvider, isLocalAiBase, isMismatchedLegacyConfig, isResearchEligibleMember, normalizeAllowGemini, openAiMember, redactSecrets, researchExclusionReason, researchPoolInfo } from './provider.ts';

test('Groq GPT-OSS requests use max_completion_tokens and return content', async () => {
  const sent: { body?: Record<string, unknown> } = {};
  const member = openAiMember({ id: 'groq', label: 'Groq', base: 'https://api.groq.com/openai/v1', key: 'secret', model: 'openai/gpt-oss-120b', timeoutMs: 1000 }, async (_url, init) => {
    sent.body = JSON.parse(String(init?.body));
    return new Response(JSON.stringify({ choices: [{ message: { content: 'A good answer.' } }] }), { status: 200 });
  });
  assert.equal(await member.complete('system', 'user', { maxTokens: 321 }), 'A good answer.');
  assert.equal(sent.body?.max_completion_tokens, 321);
  assert.equal(sent.body?.max_tokens, undefined);
});

test('OpenAI-compatible adapters preserve model-specific request and auth headers', async () => {
  let headers: HeadersInit | undefined;
  let url = '';
  const member = openAiMember({ id: 'cloudflare', label: 'Cloudflare', base: 'https://api.cloudflare.com/client/v4/accounts/abc/ai/v1', key: 'cf-token', model: '@cf/qwen/qwen3.8-27b', timeoutMs: 1000 }, async (input, init) => {
    url = String(input); headers = init?.headers;
    return new Response(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }), { status: 200 });
  });
  assert.equal(await member.complete('s', 'u'), 'OK');
  assert.equal(url, 'https://api.cloudflare.com/client/v4/accounts/abc/ai/v1/chat/completions');
  assert.equal(new Headers(headers).get('authorization'), 'Bearer cf-token');
});

test('legacy config mismatch: hosted model name on a local base is detected', () => {
  assert.equal(isLocalAiBase('http://ollama:11434/v1'), true);
  assert.equal(isLocalAiBase('https://api.anthropic.com'), false);
  assert.equal(isMismatchedLegacyConfig({ provider: 'openai-compatible', base: 'http://ollama:11434/v1', model: 'claude-haiku-4-5-20251001' }), true);
  assert.equal(isMismatchedLegacyConfig({ provider: 'openai-compatible', base: 'http://ollama:11434/v1', model: 'qwen2.5:3b' }), false);
  assert.equal(isMismatchedLegacyConfig({ provider: 'anthropic', base: '', model: 'claude-haiku-4-5-20251001' }), false);
});

test('research eligibility excludes free router and local models', () => {
  assert.equal(isResearchEligibleMember({ id: 'openrouter', model: 'openrouter/free' }), false);
  assert.equal(isResearchEligibleMember({ id: 'openrouter', model: 'meta-llama/llama-3.3-70b-instruct:free' }), false);
  assert.equal(isResearchEligibleMember({ id: 'openrouter', model: 'anthropic/claude-sonnet-4' }), true);
  assert.equal(isResearchEligibleMember({ id: 'ollama', model: 'qwen2.5:3b' }), false);
  assert.equal(isResearchEligibleMember({ id: 'groq', model: 'openai/gpt-oss-120b' }), true);
  assert.equal(isResearchEligibleMember({ id: 'gemini', model: 'gemini-3.8-flash' }), true);
});

test('research exclusion reasons explain free router and local models', () => {
  assert.match(researchExclusionReason({ id: 'openrouter', model: 'openrouter/free' }) ?? '', /OPENROUTER_MODEL/);
  assert.match(researchExclusionReason({ id: 'ollama', model: 'qwen2.5:3b' }) ?? '', /local/);
  assert.equal(researchExclusionReason({ id: 'openrouter', model: 'z-ai/glm-5.3-flash' }), null);
  assert.equal(researchExclusionReason({ id: 'groq', model: 'openai/gpt-oss-120b' }), null);
});

test('research pool info reports members in rank order and exclusions (no Gemini without consent)', () => {
  const info = researchPoolInfo(false);
  assert.ok(!info.members.some((m) => m.id === 'gemini'));
  const order = ['gemini', 'groq', 'cloudflare', 'openrouter'];
  const idx = info.members.map((m) => order.indexOf(m.id)).filter((i) => i >= 0);
  assert.deepEqual(idx, [...idx].sort((a, b) => a - b));
  for (const e of info.excluded) assert.ok(e.reason.length > 0);
});

test('critical pool variant is a separate rotation from standard', () => {
  const a = getAiProvider({ allowGemini: false, task: 'research' });
  const b = getAiProvider({ allowGemini: false, task: 'research', poolVariant: 'critical' });
  if (a && b) assert.notEqual(a.complete, b.complete);
});

test('Gemini consent normalisation accepts D1/bridge truthy forms only', () => {
  // Regression: prod job c8237c4c had allow_gemini=1 in D1 and consent ON,
  // but the worker pool excluded Gemini as "consent not given" because the
  // check was === true against a numeric 1.
  assert.equal(normalizeAllowGemini(true), true);
  assert.equal(normalizeAllowGemini(1), true);
  assert.equal(normalizeAllowGemini('1'), true);
  assert.equal(normalizeAllowGemini('true'), true);
  assert.equal(normalizeAllowGemini(false), false);
  assert.equal(normalizeAllowGemini(0), false);
  assert.equal(normalizeAllowGemini('0'), false);
  assert.equal(normalizeAllowGemini('false'), false);
  assert.equal(normalizeAllowGemini(null), false);
  assert.equal(normalizeAllowGemini(undefined), false);
  // Pool info must not report a consent exclusion for numeric consent.
  const info = researchPoolInfo(1);
  assert.ok(!info.excluded.some((e) => e.id === 'gemini' && /consent/.test(e.reason)));
});

test('OpenRouter requests cap reasoning and add answer headroom', async () => {
  const sent: { body?: Record<string, unknown> } = {};
  const member = openAiMember({ id: 'openrouter', label: 'OpenRouter', base: 'https://openrouter.ai/api/v1', key: 'secret', model: 'z-ai/glm-5.3-flash', timeoutMs: 1000 }, async (_url, init) => {
    sent.body = JSON.parse(String(init?.body));
    return new Response(JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }), { status: 200 });
  });
  assert.equal(await member.complete('system', 'user', { maxTokens: 800 }), '{"ok":true}');
  assert.deepEqual(sent.body?.reasoning, { effort: 'low', exclude: true });
  assert.equal(sent.body?.max_tokens, 2848);
});

test('Groq GPT-OSS requests cap reasoning effort', async () => {
  const sent: { body?: Record<string, unknown> } = {};
  const member = openAiMember({ id: 'groq', label: 'Groq', base: 'https://api.groq.com/openai/v1', key: 'secret', model: 'openai/gpt-oss-120b', timeoutMs: 1000 }, async (_url, init) => {
    sent.body = JSON.parse(String(init?.body));
    return new Response(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }), { status: 200 });
  });
  assert.equal(await member.complete('s', 'u', { maxTokens: 800 }), 'OK');
  assert.equal(sent.body?.reasoning_effort, 'low');
  assert.equal(sent.body?.max_completion_tokens, 800);
});

test('upstream error body is redacted, server-log only, never in the thrown error', async () => {
  const fakeKey = 'gsk_FAKESECRETKEY1234567890';
  const body = JSON.stringify({ error: { message: `Request too large; gh ${'gh'+'o_'+'FAKEGHO123456'} ${'gh'+'u_'+'FAKEGHU123456'} ${'gh'+'s_'+'FAKEGHS123456'} ${'gh'+'r_'+'FAKEGHR123456'}; Authorization: Bearer ${fakeKey}; api_key=sk-FAKESECRET123456; token: "FAKESECRETTOKEN"; see https://user:FAKEPASS@example.com/x?key=FAKEQUERYKEY&ok=1` } });
  const member = openAiMember({ id: 'groq', label: 'Groq', base: 'https://api.groq.com/openai/v1', key: fakeKey, model: 'openai/gpt-oss-120b', timeoutMs: 1000 }, async () => new Response(body, { status: 413 }));
  const logs: string[] = [];
  const orig = console.log; console.log = (...a: unknown[]) => { logs.push(a.join(' ')); };
  try {
    await assert.rejects(member.complete('s', 'u', { stage: 'verifying' }), (err: unknown) => { const e = err as Error;
      // User-facing error must be generic: no body, no secret, in any form.
      assert.equal(e.message, 'Groq returned 413');
      assert.ok(!/FAKE|Request too large/.test(e.message));
      return true;
    });
  } finally { console.log = orig; }
  const log = logs.join('\n');
  assert.match(log, /ai_upstream_error/);
  assert.match(log, /Request too large/);
  assert.ok(!/FAKESECRET|FAKEPASS|FAKEQUERYKEY/.test(log), `secret leaked into log: ${log}`);
  assert.match(log, /\[redacted\]/);
});

test('redactSecrets covers common secret shapes', () => {
  const fake = (s: string) => 'FAKE' + s;
  const kv = (k: string, v: string) => k + '=' + v;
  const input = [
    'Author' + 'ization: Bear' + 'er ' + fake('BEARER123456'),
    'x-' + 'api' + '-key: ' + fake('HEADERKEY'),
    kv('api' + 'Key', '"' + fake('QUOTED') + '"'),
    kv('pass' + 'word', fake('PASS')),
    'https://user:' + fake('URLPASS') + '@host.example/?' + kv('access_' + 'token', fake('QUERYTOK')),
    's' + 'k-' + fake('SKKEY12345678'),
    'AI' + 'za' + fake('GOOGLEKEY123456'),
    ...['p', 'o', 'u', 's', 'r'].map((c) => 'gh' + c + '_' + fake('GITHUB' + c.toUpperCase() + '12345678')),
    'github' + '_pat_' + fake('GITHUBPAT12345678'),
    kv('known', fake('KNOWNKEY')),
  ].join(' ');
  const s = redactSecrets(input, fake('KNOWNKEY'));
  assert.ok(!s.includes('FAKE'), s);
  assert.match(s, /\[redacted\]/);
});
test('claim RPC row shape: consent survives DB-to-worker path', () => {
  // Bridge claim_research_job returns RETURNING * raw D1 row: allow_gemini
  // is integer 1/0, not boolean. getAiProvider previously strict-checked
  // === true, so consented jobs lost Gemini in the worker pools.
  for (const row of [{ allow_gemini: 1 }, { allow_gemini: true }, { allow_gemini: '1' }]) {
    assert.equal(normalizeAllowGemini(row.allow_gemini), true);
    assert.ok(!researchPoolInfo(row.allow_gemini).excluded.some((e) => e.id === 'gemini' && /consent/.test(e.reason)));
  }
  for (const row of [{ allow_gemini: 0 }, { allow_gemini: false }, { allow_gemini: null }, {}]) {
    assert.equal(normalizeAllowGemini((row as { allow_gemini?: unknown }).allow_gemini as never), false);
  }
});

test('provider selection path: numeric consent puts Gemini in the actual research pool', () => {
  // Exercises getAiProvider itself (the prod path), not just the normaliser:
  // a fresh process with fake provider keys so config builds a real pool.
  const script = `
    const { getAiProvider } = await import('./provider.ts');
    const ids = (v) => (getAiProvider({ allowGemini: v, task: 'research', poolVariant: 'critical' })?.stats() ?? []).map((s) => s.id);
    console.log(JSON.stringify({ one: ids(1), tru: ids(true), zero: ids(0), fals: ids(false), nul: ids(null), missing: ids(undefined) }));
  `;
  const out = execFileSync(process.execPath, ['--experimental-strip-types', '--input-type=module', '-e', script], {
    cwd: new URL('.', import.meta.url).pathname,
    env: { ...process.env, GROQ_API_KEY: 'fake-groq', GOOGLE_AI_API_KEY: 'fake-gemini', OPENROUTER_API_KEY: 'fake-or', OPENROUTER_MODEL: 'z-ai/glm-5.3-flash', AI_API_KEY: '', AI_BASE_URL: '', OLLAMA_BASE_URL: '' },
    encoding: 'utf8',
  });
  const pools = JSON.parse(out.trim().split('\n').at(-1) ?? '{}') as Record<string, string[]>;
  assert.ok(pools.one.includes('gemini'), `allowGemini=1 pool missing gemini: ${out}`);
  assert.ok(pools.tru.includes('gemini'));
  for (const k of ['zero', 'fals', 'nul', 'missing']) assert.ok(!pools[k].includes('gemini'), `${k} pool must exclude gemini: ${out}`);
});

test('Cloudflare requests add reasoning headroom like OpenRouter', async () => {
  const sent: { body?: Record<string, unknown> } = {};
  const member = openAiMember({ id: 'cloudflare', label: 'Cloudflare', base: 'https://api.cloudflare.com/client/v4/accounts/abc/ai/v1', key: 'cf-token', model: '@cf/qwen/qwen3.8-27b', timeoutMs: 1000 }, async (_url, init) => {
    sent.body = JSON.parse(String(init?.body));
    return new Response(JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }), { status: 200 });
  });
  assert.equal(await member.complete('system', 'user', { maxTokens: 900 }), '{"ok":true}');
  assert.equal(sent.body?.max_tokens, 2948);
});

test('parseJson default is main parser; robust extraction is verifying opt-in', async () => {
  const { parseJson } = await import('./provider.ts');
  assert.deepEqual(parseJson('```json\n{"ok":true}\n```'), { ok: true });
  // Pre-verifying stages parse exactly as main: trailing commas fail.
  assert.equal(parseJson('Here is the result:\n```\n{"a":1,}\n```\nHope that helps'), null);
  assert.equal(parseJson('prefix {"b":[1,2,],} suffix'), null);
  // Verifying audit opt-in: prose/fenced/trailing-comma repaired.
  assert.deepEqual(parseJson('Here is the result:\n```\n{"a":1,}\n```\nHope that helps', { robust: true }), { a: 1 });
  assert.deepEqual(parseJson('prefix {"b":[1,2,],} suffix', { robust: true }), { b: [1, 2] });
  // Truncated is never fabricated in either mode.
  assert.equal(parseJson('```json\n{"truncated":', { robust: true }), null);
  assert.equal(parseJson('{"malformed": }', { robust: true }), null);
});

test('JSON mode verifying-only for gemini/groq/openrouter, not cloudflare or other stages', async () => {
  for (const [id, model] of [['gemini', 'gemini-3.8-flash'], ['groq', 'openai/gpt-oss-120b'], ['openrouter', 'z-ai/glm-5.3-flash'], ['cloudflare', '@cf/qwen/qwen3.8-27b']] as const) {
    const sent: { body?: Record<string, unknown> } = {};
    const member = openAiMember({ id, label: id, base: 'https://example.com/v1', key: 'k', model, timeoutMs: 1000 }, async (_u, init) => {
      sent.body = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }), { status: 200 });
    });
    await member.complete('s', 'u', { json: true, stage: 'verifying', maxTokens: 100 });
    if (id === 'cloudflare') assert.equal(sent.body?.response_format, undefined);
    else { assert.deepEqual(sent.body?.response_format, { type: 'json_object' }); assert.equal(sent.body?.temperature, 0.2); }
  }
});

test('Cloudflare daily quota 429 rests until reset, not ten minutes', async () => {
  const member = openAiMember({ id: 'cloudflare', label: 'Cloudflare Workers AI', base: 'https://example.com/v1', key: 'k', model: '@cf/qwen/qwen3.8-27b', timeoutMs: 1000 },
    async () => new Response(JSON.stringify({ errors: [{ message: 'you have used up your daily free allocation of 10,000 neurons' }] }), { status: 429 }));
  const orig = console.log; console.log = () => {};
  try {
    await assert.rejects(member.complete('s', 'u', { stage: 'verifying' }), (err: unknown) => {
      const e = err as { status: number; retryAfterMs: number };
      assert.equal(e.status, 429);
      assert.ok(e.retryAfterMs > 10 * 60_000, `retryAfterMs=${e.retryAfterMs}`);
      return true;
    });
  } finally { console.log = orig; }
});

test('JSON mode does not apply pre-verifying; daily quota long-rest applies at any stage, ordinary 429 capped', async () => {
  const sent: { body?: Record<string, unknown>; signal?: AbortSignal } = {};
  const member = openAiMember({ id: 'groq', label: 'groq', base: 'https://example.com/v1', key: 'k', model: 'openai/gpt-oss-120b', timeoutMs: 120_000 }, async (_u, init) => {
    sent.body = JSON.parse(String(init?.body)); sent.signal = init?.signal ?? undefined;
    return new Response(JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }), { status: 200 });
  });
  await member.complete('s', 'u', { json: true, stage: 'writing', maxTokens: 100, timeoutMs: 1 });
  assert.equal(sent.body?.response_format, undefined, 'writing request shape unchanged from main');
  assert.equal(sent.body?.temperature, undefined);
  const quotaMember = openAiMember({ id: 'cloudflare', label: 'Cloudflare Workers AI', base: 'https://example.com/v1', key: 'k', model: '@cf/qwen/qwen3.8-27b', timeoutMs: 1000 },
    async () => new Response(JSON.stringify({ errors: [{ message: 'you have used up your daily free allocation of 10,000 neurons' }] }), { status: 429 }));
  const orig = console.log; console.log = () => {};
  try {
    // Prod: Cloudflare reported daily allocation exhausted during writing.
    await assert.rejects(quotaMember.complete('s', 'u', { stage: 'writing' }), (err: unknown) => {
      const e = err as { retryAfterMs: number; dailyQuota: boolean };
      assert.equal(e.dailyQuota, true);
      assert.ok(e.retryAfterMs > 10 * 60_000, `daily quota rests to reset at any stage, got ${e.retryAfterMs}`);
      return true;
    });
    const tpmMember = openAiMember({ id: 'groq', label: 'Groq', base: 'https://example.com/v1', key: 'k', model: 'openai/gpt-oss-120b', timeoutMs: 1000 },
      async () => new Response(JSON.stringify({ error: { message: 'Rate limit reached on tokens per minute (TPM): Limit 8000. Please try again in 6s.' } }), { status: 429, headers: { 'retry-after': '3600' } }));
    await assert.rejects(tpmMember.complete('s', 'u', { stage: 'writing' }), (err: unknown) => {
      const e = err as { retryAfterMs: number; dailyQuota: boolean };
      assert.equal(e.dailyQuota, false, 'ordinary TPM 429 is not daily quota');
      return true;
    });
  } finally { console.log = orig; }
});
