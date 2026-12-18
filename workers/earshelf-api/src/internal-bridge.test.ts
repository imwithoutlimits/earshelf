import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleInternalBridge } from './internal-bridge.ts';

// Fake D1 that records which database each statement was prepared on.
function fakeDb(label: string, calls: string[], firstRow: unknown = { used: 3 }) {
  return {
    prepare(sql: string) {
      calls.push(`${label}:${sql.slice(0, 40)}`);
      const stmt: any = {
        bind: () => stmt,
        first: async () => firstRow,
        all: async () => ({ results: [] }),
        run: async () => ({ meta: { changes: 1 } }),
      };
      return stmt;
    },
    batch: async (stmts: unknown[]) => stmts.map(() => ({ meta: { changes: 1 } })),
  } as any;
}

function env(calls: string[]) {
  return {
    EARSHELF_DB: fakeDb('product', calls),
    TAPESTRY_DB: fakeDb('product', calls),
    SHARED_DB: fakeDb('shared', calls),
    MEDIA: {} as any,
    INTERNAL_API_SECRET: 'test-secret',
  } as any;
}

async function rpc(name: string, body: unknown, calls: string[], product: 'earshelf' | 'tapestry' = 'earshelf') {
  const url = new URL(`https://bridge.test/internal/v1/rpc/${name}`);
  const request = new Request(url, {
    method: 'POST',
    headers: { 'X-Internal-Token': 'test-secret', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return handleInternalBridge(request, env(calls), product, url);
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
