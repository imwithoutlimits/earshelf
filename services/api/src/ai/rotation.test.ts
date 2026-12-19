import test from 'node:test';
import assert from 'node:assert/strict';
import { describeInvalidOutput, isRetryableProviderError, makeRotation, parseRetryAfter, ProviderError, restFor, type PoolMember } from './rotation.ts';

const member = (id: string, fn: () => Promise<string>): PoolMember & { calls: number } => { const m = { id, label: id, model: `${id}-m`, calls: 0, complete: async () => { m.calls++; return fn(); } }; return m; };
const clock = () => { let t = 1_000_000; return { now: () => t, advance: (ms: number) => { t += ms; } }; };

test('round-robin starts each request with the next provider', async () => {
  const a = member('a', async () => 'A'), b = member('b', async () => 'B'), c = member('c', async () => 'C');
  const r = makeRotation([a, b, c]);
  const seen = []; for (let i = 0; i < 6; i++) seen.push(await r.complete('s', 'u'));
  assert.deepEqual(seen, ['A', 'B', 'C', 'A', 'B', 'C']);
});

test('failover always starts with the first provider', async () => {
  const a = member('a', async () => 'A'), b = member('b', async () => 'B');
  const r = makeRotation([a, b], { mode: 'failover' });
  for (let i = 0; i < 4; i++) assert.equal(await r.complete('s', 'u'), 'A');
  assert.equal(b.calls, 0);
});

test('a rate-limited provider is skipped for a while, then tried again', async () => {
  const k = clock();
  let limited = true;
  const a = member('a', async () => { if (limited) throw new ProviderError('slow down', 429, 20_000); return 'A'; });
  const b = member('b', async () => 'B');
  const r = makeRotation([a, b], { mode: 'failover', now: k.now });
  assert.equal(await r.complete('s', 'u'), 'B'); // a fails with 429, b answers
  assert.equal(a.calls, 1);
  assert.equal(await r.complete('s', 'u'), 'B'); // a is resting: not called again
  assert.equal(a.calls, 1);
  limited = false; k.advance(30_000);
  assert.equal(await r.complete('s', 'u'), 'A'); // rest is over
  const st = r.stats().find((s) => s.id === 'a')!;
  assert.equal(st.failed, 1); assert.equal(st.ok, 1); assert.equal(st.restingMs, 0);
});

test('when every provider is resting, the one that returns soonest is still tried', async () => {
  const k = clock();
  const a = member('a', async () => { throw new ProviderError('x', 500); });
  const b = member('b', async () => { throw new ProviderError('y', 500); });
  const r = makeRotation([a, b], { mode: 'failover', now: k.now });
  await assert.rejects(() => r.complete('s', 'u'));
  assert.equal(a.calls + b.calls, 2);
  await assert.rejects(() => r.complete('s', 'u')); // both resting, but one is still tried
  assert.equal(a.calls + b.calls, 3);
});

test('an empty answer counts as a failure and the next provider answers', async () => {
  const a = member('a', async () => '  '), b = member('b', async () => 'B');
  const r = makeRotation([a, b], { mode: 'failover' });
  assert.equal(await r.complete('s', 'u'), 'B');
});

test('a bad request (400) is not rested, a wrong key (401) is rested for long', () => {
  assert.equal(restFor(new ProviderError('bad', 400)), 0);
  assert.ok(restFor(new ProviderError('key', 401)) >= 600_000);
  assert.ok(restFor(new ProviderError('model not found', 404)) >= 600_000);
  assert.equal(restFor(new ProviderError('limit', 429, 5_000)), 15_000); // never shorter than 15 s
  assert.equal(restFor(new Error('fetch failed')), 30_000);
});

test('Retry-After reads seconds and dates', () => {
  assert.equal(parseRetryAfter('12'), 12_000);
  assert.equal(parseRetryAfter(null), 0);
  assert.equal(parseRetryAfter(new Date(1_005_000).toUTCString(), 1_000_000) > 0, true);
});


test('invalid structured output is treated as a provider failure and fails over', async () => {
  const a = member('a', async () => '{not-json');
  const b = member('b', async () => '{"ok":true}');
  const r = makeRotation([a, b], { mode: 'failover' });
  assert.equal(await r.complete('s', 'u', { validate: (out) => { try { JSON.parse(out); return true; } catch { return false; } } }), '{"ok":true}');
  assert.equal(a.calls, 1); assert.equal(b.calls, 1);
});


test('invalid structured output skips same-provider repair and advances to the next model', async () => {
  const first = member('first', async () => 'not-json');
  const backup = member('backup', async () => '{"backup":true}');
  const r = makeRotation([first, backup], { mode: 'failover' });
  assert.equal(await r.complete('system', 'user', { validate: (out) => { try { return typeof JSON.parse(out).backup === 'boolean'; } catch { return false; } } }), '{"backup":true}');
  assert.equal(first.calls, 1); assert.equal(backup.calls, 1);
});

test('structured retry classification uses provider status, not message digits', () => {
  assert.equal(isRetryableProviderError(new ProviderError('groq daily request safeguard reached', 429)), true);
  assert.equal(isRetryableProviderError(new ProviderError('Groq returned an invalid response format.', 502)), true);
  assert.equal(isRetryableProviderError(new ProviderError('Groq returned 413', 413)), false);
  assert.equal(isRetryableProviderError(new ProviderError('Groq returned 401', 401)), false);
  assert.equal(isRetryableProviderError(Object.assign(new Error('aborted'), { name: 'TimeoutError' })), true);
  assert.equal(isRetryableProviderError(new Error('The evidence check found no cited claim.')), false);
});

test('attempt logging records order, outcome, stage and rest; exhausted pool aggregates all providers', async () => {
  const attempts: unknown[] = []; let exhausted: unknown = null;
  const gemini = member('gemini', async () => { throw new ProviderError('Google Gemini returned 404', 404); });
  const groq = member('groq', async () => 'not json');
  const r = makeRotation([gemini, groq], { mode: 'failover', onAttempt: (a) => attempts.push(a), onExhausted: (stage, list) => { exhausted = { stage, list }; } });
  await assert.rejects(() => r.complete('s', 'u', { stage: 'writing', validate: () => false }), (e: Error) => {
    assert.match(e.message, /^groq returned an invalid response format\. \(all providers failed: gemini error 404 \d+ms; groq invalid 502 \d+ms\)$/);
    assert.equal(isRetryableProviderError(e), true); // last-error status preserved
    return true;
  });
  assert.deepEqual(attempts.map((a) => [(a as { provider: string }).provider, (a as { outcome: string }).outcome, (a as { stage: string }).stage]), [['gemini', 'error', 'writing'], ['groq', 'invalid', 'writing']]);
  assert.equal((attempts[0] as { restMs: number }).restMs, 10 * 60_000);
  assert.equal((exhausted as { stage: string }).stage, 'writing');
});

test('timeout outcome is logged and single-provider error is unchanged', async () => {
  const attempts: Array<{ outcome: string }> = [];
  const only = member('gemini', async () => { throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }); });
  const r = makeRotation([only], { mode: 'failover', onAttempt: (a) => attempts.push(a), onExhausted: () => {} });
  await assert.rejects(() => r.complete('s', 'u', { stage: 'writing' }), /aborted due to timeout$/);
  assert.equal(attempts[0].outcome, 'timeout');
});

test('separate rotation instances isolate rest state (evaluating failure does not rest writing pool)', async () => {
  let fail = true;
  const mk = () => member('gemini', async () => { if (fail) throw new ProviderError('Google Gemini returned 404', 404); return 'OK'; });
  const evaluating = makeRotation([mk()], { mode: 'failover', onAttempt: () => {}, onExhausted: () => {} });
  const writing = makeRotation([mk()], { mode: 'failover', onAttempt: () => {}, onExhausted: () => {} });
  await assert.rejects(() => evaluating.complete('s', 'u', { stage: 'evaluating' }));
  fail = false;
  assert.equal(await writing.complete('s', 'u', { stage: 'writing' }), 'OK'); // not rested by evaluating pool
});

test('describeInvalidOutput reports shape only, never content values', () => {
  const malformed = describeInvalidOutput('Here is the audit: {"approved": true, "claimReviews": [');
  assert.equal(malformed.jsonParseable, false);
  assert.equal(malformed.startsWithBrace, false);
  const wrongShape = describeInvalidOutput(JSON.stringify({ approved: 'yes', claimReviews: 'none', secretNote: 'do not log this value' }));
  assert.equal(wrongShape.jsonParseable, true);
  assert.deepEqual(wrongShape.topLevelKeys, ['approved', 'claimReviews', 'secretNote']);
  assert.equal(wrongShape.approvedType, 'string');
  assert.equal(wrongShape.claimReviewsType, 'string');
  assert.ok(!JSON.stringify(wrongShape).includes('do not log this value'));
  const fenced = describeInvalidOutput('```json\n{"approved":true,"issues":[],"caveats":[],"claimReviews":[]}\n```');
  assert.equal(fenced.hasCodeFence, true);
  assert.equal(fenced.jsonParseable, true);
  assert.equal(fenced.claimReviewsCount, 0);
});

test('stage affinity: success preferred next chunk, invalid stage-rested, other stage unaffected', async () => {
  const k = clock();
  const slow = member('gemini', async () => 'not json');
  const fast = member('openrouter', async () => '{"ok":true}');
  const r = makeRotation([slow, fast], { mode: 'failover', now: k.now, onAttempt: () => {}, onExhausted: () => {}, stageOrder: { verifying: ['openrouter', 'gemini'] } });
  const validate = (out: string) => { try { return JSON.parse(out).ok === true; } catch { return false; } };
  // Prior puts openrouter first for verifying: gemini never tried.
  assert.equal(await r.complete('s', 'u', { stage: 'verifying', validate }), '{"ok":true}');
  assert.equal(slow.calls, 0);
  // Without prior, invalid at a stage rests that provider for that stage only.
  const r2 = makeRotation([slow, fast], { mode: 'failover', now: k.now, onAttempt: () => {}, onExhausted: () => {} });
  assert.equal(await r2.complete('s', 'u', { stage: 'verifying', validate }), '{"ok":true}');
  assert.equal(slow.calls, 1);
  k.advance(60_000); // global 30s rest over, stage rest (10m) still active
  assert.equal(await r2.complete('s', 'u', { stage: 'verifying', validate }), '{"ok":true}');
  assert.equal(slow.calls, 1); // not retried first on next chunk
  // A pre-verifying stage is unaffected (main rank order tries it first).
  await r2.complete('s', 'u', { stage: 'writing', validate }).catch(() => {});
  assert.equal(slow.calls, 2);
});

test('long daily-quota 429 rest is honoured beyond ten minutes', () => {
  assert.equal(restFor(new ProviderError('quota', 429, 6 * 60 * 60_000, true), 'verifying'), 6 * 60 * 60_000);
});

test('verifying stage-rest has no escape hatch; non-verifying keeps main soonest-try', async () => {
  const k = clock();
  const a = member('gemini', async () => 'not json');
  const b = member('groq', async () => 'also not json');
  const r = makeRotation([a, b], { mode: 'failover', now: k.now, onAttempt: () => {}, onExhausted: () => {} });
  const validate = () => false;
  await assert.rejects(() => r.complete('s', 'u', { stage: 'verifying', validate }));
  assert.equal(a.calls + b.calls, 2);
  k.advance(60_000); // global rests over, verifying stage-rest (10m) active
  await assert.rejects(() => r.complete('s', 'u', { stage: 'verifying', validate }), /resting.*retained qualified/);
  assert.equal(a.calls + b.calls, 2, 'stage-rested providers must not be retried via escape hatch');
  // Same providers at a pre-verifying stage: main behaviour, tried in rank order.
  await assert.rejects(() => r.complete('s', 'u', { stage: 'writing', validate }));
  assert.ok(a.calls + b.calls > 2);
});

test('verifying affinity/json/deadline do not touch planning/evaluating/writing', async () => {
  const seen: Array<{ id: string; stage?: string; json?: boolean; timeoutMs?: number }> = [];
  const mk = (id: string, out: string): PoolMember => ({ id, label: id, model: `${id}-m`, complete: async (_s, _u, opts) => { seen.push({ id, stage: opts?.stage, json: opts?.json, timeoutMs: opts?.timeoutMs }); return out; } });
  const r = makeRotation([mk('gemini', '{"ok":true}'), mk('openrouter', '{"ok":true}')], { mode: 'failover', onAttempt: () => {}, onExhausted: () => {}, stageOrder: { verifying: ['openrouter', 'gemini'] } });
  for (const stage of ['planning', 'evaluating', 'writing']) {
    seen.length = 0;
    await r.complete('s', 'u', { stage, validate: () => true });
    assert.equal(seen[0].id, 'gemini', `${stage} keeps main rank order`);
    assert.equal(seen[0].json, false, `${stage} gets no JSON mode`);
    assert.equal(seen[0].timeoutMs, undefined, `${stage} gets no deadline cap`);
  }
  seen.length = 0;
  await r.complete('s', 'u', { stage: 'verifying', validate: () => true, deadlineAt: Date.now() + 5_000 });
  assert.equal(seen[0].id, 'openrouter', 'verifying prior applies');
  assert.equal(seen[0].json, true);
  assert.ok((seen[0].timeoutMs ?? 0) > 0 && (seen[0].timeoutMs ?? 0) <= 5_000, 'attempt capped at remaining deadline');
});

test('verifying deadline recomputes remaining time per failover attempt', async () => {
  const k = clock();
  const timeouts: Array<number | undefined> = [];
  const slow: PoolMember = { id: 'gemini', label: 'gemini', model: 'g', complete: async (_s, _u, opts) => { timeouts.push(opts?.timeoutMs); k.advance(4_000); throw new ProviderError('gemini 503', 503); } };
  const fast: PoolMember = { id: 'openrouter', label: 'openrouter', model: 'o', complete: async (_s, _u, opts) => { timeouts.push(opts?.timeoutMs); return '{"ok":true}'; } };
  const r = makeRotation([slow, fast], { mode: 'failover', now: k.now, onAttempt: () => {}, onExhausted: () => {} });
  await r.complete('s', 'u', { stage: 'verifying', validate: () => true, deadlineAt: k.now() + 10_000 });
  assert.deepEqual(timeouts, [10_000, 6_000]);
  // Past deadline: no provider is called at all.
  const before = timeouts.length;
  await assert.rejects(() => r.complete('s', 'u', { stage: 'verifying', validate: () => true, deadlineAt: k.now() - 1 }), /budget|resting/);
  assert.equal(timeouts.length, before);
});

test('daily quota rest honoured at any stage; ordinary 429 capped at ten minutes', () => {
  for (const stage of ['verifying', 'writing', 'evaluating', 'planning', undefined]) {
    assert.equal(restFor(new ProviderError('quota', 429, 6 * 60 * 60_000, true), stage), 6 * 60 * 60_000, `daily quota learned at ${stage}`);
    assert.equal(restFor(new ProviderError('tpm', 429, 6 * 60 * 60_000), stage), 10 * 60_000, `ordinary 429 at ${stage}`);
  }
});

test('daily quota learned at writing blocks verifying and later stages until reset', async () => {
  const k = clock();
  const cf = member('cloudflare', async () => { throw new ProviderError('daily allocation exhausted', 429, 6 * 60 * 60_000, true); });
  const or = member('openrouter', async () => '{"ok":true}');
  const r = makeRotation([cf, or], { mode: 'failover', now: k.now, onAttempt: () => {}, onExhausted: () => {}, stageOrder: { verifying: ['cloudflare', 'openrouter'] } });
  assert.equal(await r.complete('s', 'u', { stage: 'writing', validate: () => true }), '{"ok":true}');
  assert.equal(cf.calls, 1);
  k.advance(11 * 60_000); // ordinary rests over; daily quota still exhausted
  assert.equal(await r.complete('s', 'u', { stage: 'verifying', validate: () => true }), '{"ok":true}');
  assert.equal(await r.complete('s', 'u', { stage: 'evaluating', validate: () => true }), '{"ok":true}');
  assert.equal(cf.calls, 1, 'quota-exhausted provider never retried before reset, any stage');
  // Sole quota-rested provider: controlled failure, no escape-hatch retry.
  const solo = member('cloudflare', async () => { throw new ProviderError('daily allocation exhausted', 429, 6 * 60 * 60_000, true); });
  const r2 = makeRotation([solo], { mode: 'failover', now: k.now, onAttempt: () => {}, onExhausted: () => {} });
  await assert.rejects(() => r2.complete('s', 'u', { stage: 'writing' }));
  await assert.rejects(() => r2.complete('s', 'u', { stage: 'verifying', validate: () => true }), /daily quota/);
  assert.equal(solo.calls, 1);
});
