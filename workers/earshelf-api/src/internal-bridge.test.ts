import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleInternalBridge } from './internal-bridge.ts';

// Fake D1 that records which database each statement was prepared on.
function fakeDb(label: string, calls: string[], firstRow: unknown = { used: 3 }, batchResults?: unknown[], batchImpl?: (stmts: unknown[]) => Promise<unknown[]>) {
  return {
    prepare(sql: string) {
      calls.push(`${label}:${sql}`);
      const stmt: any = {
        bind: (...args: unknown[]) => { calls.push(`${label}:bind:${JSON.stringify(args)}`); return stmt; },
        first: async () => firstRow,
        all: async () => ({ results: [] }),
        run: async () => ({ meta: { changes: 1 } }),
      };
      return stmt;
    },
    batch: async (stmts: unknown[]) => batchImpl ? batchImpl(stmts) : (batchResults ?? stmts.map(() => ({ meta: { changes: 1 }, results: [] }))),
  } as any;
}

function env(calls: string[], batchResults?: unknown[], batchImpl?: (stmts: unknown[]) => Promise<unknown[]>) {
  return {
    EARSHELF_DB: fakeDb('product', calls),
    TAPESTRY_DB: fakeDb('product', calls),
    SHARED_DB: fakeDb('shared', calls, { used: 3 }, batchResults, batchImpl),
    MEDIA: {} as any,
    INTERNAL_API_SECRET: 'test-secret',
  } as any;
}

async function rpc(name: string, body: unknown, calls: string[], product: 'earshelf' | 'tapestry' = 'earshelf', batchResults?: unknown[], batchImpl?: (stmts: unknown[]) => Promise<unknown[]>) {
  const url = new URL(`https://bridge.test/internal/v1/rpc/${name}`);
  const request = new Request(url, {
    method: 'POST',
    headers: { 'X-Internal-Token': 'test-secret', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return handleInternalBridge(request, env(calls, batchResults, batchImpl), product, url);
}

test('refund_usage routes to SHARED_DB (usage_counters lives there)', async () => {
  const calls: string[] = [];
  const res = await rpc('refund_usage', { p_user: 'u1', p_product: 'earshelf', p_metric: 'ai_requests', p_amount: 7 }, calls);
  assert.equal(res?.status, 200);
  assert.deepEqual(await res?.json(), [{ total_used: 3 }]);
  assert.ok(calls.length > 0 && calls.every((c) => c.startsWith('shared:')), `expected shared DB only, got ${calls}`);
});

test('start_trial routes to SHARED_DB (trials lives there)', async () => {
  const calls: string[] = [];
  const res = await rpc('start_trial', { p_user: 'u1', p_product: 'earshelf' }, calls);
  assert.equal(res?.status, 200);
  assert.ok(calls.length > 0 && calls.every((c) => c.startsWith('shared:')), `expected shared DB only, got ${calls}`);
});

test('research RPCs stay on the product DB', async () => {
  const calls: string[] = [];
  const res = await rpc('reserve_research_provider_budget', { p_provider: 'tavily', p_usage_day: '2026-12-18', p_units: 2, p_daily_limit: 60 }, calls);
  assert.equal(res?.status, 200);
  assert.ok(calls.length > 0 && calls.every((c) => c.startsWith('product:')), `expected product DB only, got ${calls}`);
});

test('keyed refund uses supplied consumption period and ledger claim guard', async () => {
  const calls: string[] = [];
  const batch = [{ meta: { changes: 1 }, results: [] }, { meta: { changes: 1 }, results: [{ used: 0 }] }, { meta: { changes: 1 }, results: [] }];
  const res = await rpc('refund_usage', { p_user: 'u1', p_product: 'earshelf', p_metric: 'ai_requests', p_amount: 7, p_period_start: '2026-11-01', p_refund_key: 'research-job:job-1' }, calls, 'earshelf', batch);
  assert.equal(res?.status, 200);
  assert.deepEqual(await res?.json(), [{ total_used: 0 }]);
  assert.ok(calls.some((c) => c.includes('usage_refunds')), 'ledger touched');
  assert.ok(calls.some((c) => c.includes('EXISTS(SELECT 1 FROM usage_refunds')), 'decrement guarded by ledger claim');
  assert.ok(calls.some((c) => c.includes('"2026-11-01"')), `original period bound, got ${calls}`);
  assert.ok(!calls.some((c) => /CREATE TABLE/i.test(c)), `normal refund issues no DDL, got ${calls}`);
});

test('replayed keyed refund does not decrement again', async () => {
  const calls: string[] = [];
  // Ledger insert ignored + guarded decrement matched nothing (already applied).
  const batch = [{ meta: { changes: 0 }, results: [] }, { meta: { changes: 0 }, results: [] }, { meta: { changes: 0 }, results: [] }];
  const res = await rpc('refund_usage', { p_user: 'u1', p_product: 'earshelf', p_metric: 'ai_requests', p_amount: 7, p_period_start: '2026-11-01', p_refund_key: 'research-job:job-1' }, calls, 'earshelf', batch);
  assert.equal(res?.status, 200);
  assert.deepEqual(await res?.json(), [{ total_used: 3 }]);
  assert.ok(!calls.some((c) => /CREATE TABLE/i.test(c)), `replay issues no DDL, got ${calls}`);
});

test('missing usage_refunds table creates ledger once and retries refund once', async () => {
  const calls: string[] = [];
  let attempts = 0;
  const batchImpl = async () => {
    attempts++;
    if (attempts === 1) throw new Error('D1_ERROR: no such table: usage_refunds');
    return [{ meta: { changes: 1 }, results: [] }, { meta: { changes: 1 }, results: [{ used: 0 }] }, { meta: { changes: 1 }, results: [] }];
  };
  const res = await rpc('refund_usage', { p_user: 'u1', p_product: 'earshelf', p_metric: 'ai_requests', p_amount: 7, p_period_start: '2026-11-01', p_refund_key: 'research-job:job-1' }, calls, 'earshelf', undefined, batchImpl);
  assert.equal(res?.status, 200);
  assert.deepEqual(await res?.json(), [{ total_used: 0 }]);
  assert.equal(attempts, 2, 'refund retried exactly once');
  assert.equal(calls.filter((c) => /CREATE TABLE IF NOT EXISTS usage_refunds/i.test(c)).length, 1, `ledger created once, got ${calls}`);
});

test('usage_refunds is in canonical D1 schemas and migration 0004', async () => {
  const { readFile } = await import('node:fs/promises');
  for (const path of ['d1/earshelf-complete.sql', 'd1/tapestry-complete.sql', 'd1/migrations/0004_usage_refunds.sql']) {
    const sql = await readFile(new URL(`../../../${path}`, import.meta.url), 'utf8');
    assert.match(sql, /CREATE TABLE (IF NOT EXISTS )?"?usage_refunds"?/, `${path} defines usage_refunds`);
    assert.match(sql, /refund_key TEXT (primary key|PRIMARY KEY)/i, `${path} keys ledger by refund_key`);
  }
});
