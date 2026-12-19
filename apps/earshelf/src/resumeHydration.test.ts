import test from 'node:test';
import assert from 'node:assert/strict';
import { joinHydration, resetHydrationForTests } from './resumeHydration.ts';

const deferred = <T,>() => {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
};

test('successful hydration is shared: concurrent callers join one attempt', async () => {
  resetHydrationForTests();
  let attempts = 0;
  const gate = deferred<boolean>();
  const attempt = () => { attempts++; return gate.promise; };
  const first = joinHydration('doc-1', attempt);
  const second = joinHydration('doc-1', attempt);
  gate.resolve(true);
  assert.equal(await first, true);
  assert.equal(await second, true);
  assert.equal(attempts, 1, 'one download for both callers');
});

test('cleanup/rerender during hydration does not strand the result', async () => {
  resetHydrationForTests();
  const gate = deferred<boolean>();
  const seen: boolean[] = [];
  // First effect mount starts hydration; Strict Mode cleanup runs, then the
  // replayed effect (with a fresh inline callback) joins the same attempt.
  void joinHydration('doc-2', () => gate.promise).then((ok) => seen.push(ok));
  const replayed = joinHydration('doc-2', async () => { throw new Error('must not start a second attempt'); });
  gate.resolve(false);
  assert.equal(await replayed, false, 'replayed effect still receives the failure');
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(seen, [false], 'original caller is notified too, not suppressed');
});

test('unavailable document reports failure instead of hanging', async () => {
  resetHydrationForTests();
  assert.equal(await joinHydration('missing', async () => false), false);
  assert.equal(await joinHydration('throws', async () => { throw new Error('offline'); }), false);
});

test('a settled failure is forgotten so a later tap retries', async () => {
  resetHydrationForTests();
  let attempts = 0;
  const attempt = async () => { attempts++; return attempts > 1; };
  assert.equal(await joinHydration('doc-3', attempt), false);
  assert.equal(await joinHydration('doc-3', attempt), true, 'retry after failure runs a fresh attempt');
  assert.equal(attempts, 2);
});

test('different documents hydrate independently', async () => {
  resetHydrationForTests();
  const a = deferred<boolean>(); const b = deferred<boolean>();
  const pa = joinHydration('a', () => a.promise);
  const pb = joinHydration('b', () => b.promise);
  b.resolve(true); a.resolve(false);
  assert.equal(await pa, false);
  assert.equal(await pb, true);
});
