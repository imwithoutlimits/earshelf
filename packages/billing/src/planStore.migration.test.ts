import test from 'node:test';
import assert from 'node:assert/strict';
import { makePlanStore } from './planStore.ts';

const freePlan = { plan: 'free', source: 'free', paidPlan: 'free', trial: { status: 'none', plan: 'pro', startedAt: null, endsAt: null, daysLeft: 0 } } as const;

test('Better Auth PlanStore loads the server-authoritative plan for the signed-in user', async () => {
  let fetched = 0;
  const store = makePlanStore({
    product: 'earshelf', storage: null,
    getSession: async () => ({ data: { user: { id: 'user-1' }, session: {} }, error: null }),
    getPlan: async () => { fetched++; return freePlan as any; },
  });
  await store.refresh();
  assert.equal(store.uid(), 'user-1');
  assert.equal(store.get().plan, 'free');
  assert.equal(fetched, 1);
});

test('Better Auth PlanStore clears cached identity when signed out', async () => {
  let signedIn = true;
  const store = makePlanStore({
    product: 'tapestry', storage: null,
    getSession: async () => ({ data: signedIn ? { user: { id: 'user-2' } } : null, error: null }),
    getPlan: async () => freePlan as any,
  });
  await store.refresh();
  assert.equal(store.uid(), 'user-2');
  signedIn = false;
  await store.refresh();
  assert.equal(store.uid(), '');
});
