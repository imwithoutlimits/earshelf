import test from 'node:test';
import assert from 'node:assert/strict';
import { makePlanStore, type KeyValue } from './planStore.ts';
import { priceLabel, yearlySaving, PITCH, SELLABLE } from './pitch.ts';

const memory = (): KeyValue & { data: Map<string, string> } => { const data = new Map<string, string>(); return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); }, removeItem: (k) => { data.delete(k); } }; };
const free = { plan: 'free', source: 'free', paidPlan: 'free', trial: { status: 'none', plan: 'pro', startedAt: null, endsAt: null, daysLeft: 0 } } as const;
const paid = { plan: 'pro', source: 'paid', paidPlan: 'pro', trial: { status: 'none', plan: 'pro', startedAt: null, endsAt: null, daysLeft: 0 } } as const;

test('signed in: retrieves server-authoritative plan and records the Better Auth user id', async () => {
  const store = makePlanStore({ product: 'tapestry', storage: memory(), getSession: async () => ({ data: { user: { id: 'u1' } } }), getPlan: async () => paid as any });
  await store.refresh();
  assert.equal(store.uid(), 'u1');
  assert.equal(store.get().plan, 'pro');
});

test('signed out: clears plan and cached copy', async () => {
  const storage = memory();
  let signedIn = true;
  const store = makePlanStore({ product: 'earshelf', storage, getSession: async () => ({ data: signedIn ? { user: { id: 'u1' } } : null }), getPlan: async () => paid as any });
  await store.refresh();
  assert.ok(storage.data.has('wells:plan:earshelf'));
  signedIn = false;
  await store.refresh();
  assert.equal(store.uid(), '');
  assert.equal(store.get().plan, 'free');
  assert.equal(storage.data.has('wells:plan:earshelf'), false);
});

test('a cached plan is not exposed before the current Better Auth identity is known', async () => {
  const storage = memory();
  storage.setItem('wells:plan:earshelf', JSON.stringify({ uid: 'previous-user', info: paid }));
  const store = makePlanStore({ product: 'earshelf', storage, getSession: async () => ({ data: null }), getPlan: async () => paid as any });
  assert.equal(store.get().plan, 'free');
  await store.refresh();
  assert.equal(store.get().plan, 'free');
});

test('server failure preserves current in-memory plan without granting new access', async () => {
  let fail = false;
  const store = makePlanStore({ product: 'earshelf', storage: null, getSession: async () => ({ data: { user: { id: 'u1' } } }), getPlan: async () => { if (fail) throw new Error('offline'); return paid as any; } });
  await store.refresh();
  fail = true;
  await assert.rejects(store.refresh());
  assert.equal(store.get().plan, 'pro');
});

test('waitForPaid polls until the server reports a paid entitlement', async () => {
  let isPaid = false;
  const store = makePlanStore({ product: 'earshelf', storage: null, getSession: async () => ({ data: { user: { id: 'u1' } } }), getPlan: async () => (isPaid ? paid : free) as any });
  setTimeout(() => { isPaid = true; }, 30);
  assert.equal(await store.waitForPaid({ everyMs: 10, maxMs: 500 }), true);
});

test('prices and yearly savings come from the real price list', () => {
  assert.equal(priceLabel('plus', 'month'), '$9.99/mo');
  assert.equal(priceLabel('plus', 'year'), '$89/yr');
  assert.equal(priceLabel('pro', 'year'), '$169/yr');
  assert.equal(yearlySaving('plus'), 26);
  assert.equal(yearlySaving('pro'), 30);
});

test('every plan has copy for both apps, and promised-but-unbuilt items are marked', () => {
  for (const app of ['earshelf', 'tapestry'] as const) for (const plan of ['free', 'plus', 'pro'] as const) assert.ok(PITCH[app][plan].lines.length >= 3, `${app} ${plan}`);
  assert.ok(PITCH.tapestry.pro.lines.some((line) => line.soon));
});

test('a plan with no real features behind it is not on sale', () => {
  assert.deepEqual([...SELLABLE.earshelf], ['plus', 'pro']);
  assert.deepEqual([...SELLABLE.tapestry], ['plus', 'pro']);
  for (const app of ['earshelf', 'tapestry'] as const) for (const plan of SELLABLE[app]) assert.ok(PITCH[app][plan].lines.filter((line) => !line.soon && !/^Everything in/.test(line.text)).length >= 2, `${app} ${plan} needs real features`);
});

test('transient session error preserves paid plan; cached plan restores for same user', async () => {
  const storage = memory();
  let mode: 'in' | 'error' = 'in';
  const store = makePlanStore({ product: 'tapestry', storage, getSession: async () => mode === 'in' ? ({ data: { user: { id: 'u1' } } }) : ({ data: null, error: new Error('network') } as any), getPlan: async () => paid as any });
  await store.refresh(); assert.equal(store.get().plan, 'pro');
  mode = 'error'; await store.refresh(); assert.equal(store.get().plan, 'pro');
  const store2 = makePlanStore({ product: 'tapestry', storage, getSession: async () => ({ data: { user: { id: 'u1' } } }), getPlan: async () => { throw new Error('offline'); } });
  await assert.rejects(store2.refresh()); assert.equal(store2.get().plan, 'pro');
});
