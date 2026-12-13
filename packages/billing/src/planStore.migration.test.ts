import test from 'node:test';
import assert from 'node:assert/strict';
import { makePlanStore } from './planStore.ts';

test('PlanStore.start safely ignores a Better Auth API client passed as legacy Supabase', () => {
  const apiClient = {
    get: async () => ({}),
    post: async () => ({}),
    put: async () => ({}),
  };

  const store = makePlanStore({
    // This is the exact migration shape used by both apps: a truthy HTTP
    // client incorrectly supplied to the legacy Supabase option.
    supabase: apiClient as any,
    product: 'earshelf',
    storage: null,
  });

  assert.doesNotThrow(() => {
    const stop = store.start();
    assert.equal(typeof stop, 'function');
    stop();
  });
});

test('PlanStore.refresh safely ignores a non-Supabase API client', async () => {
  const apiClient = { get: async () => ({}) };
  const store = makePlanStore({
    supabase: apiClient as any,
    product: 'tapestry',
    storage: null,
  });

  await assert.doesNotReject(() => store.refresh());
  assert.equal(store.uid(), '');
});
