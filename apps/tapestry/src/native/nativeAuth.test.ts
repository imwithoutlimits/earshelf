import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BEARER_KEY,
  __configureAuthForTests,
  authPersistenceStatus,
  clearMirroredToken,
  installNativeAuth,
  mirrorBearerToken,
  nativeBearerToken,
  type NativeAuthDeps,
} from './nativeAuth.ts';

function harness(native = true) {
  const secure = new Map<string, string>();
  const local = new Map<string, string>();
  const deps: NativeAuthDeps = {
    native: () => native,
    secureGet: async (k) => secure.get(k) ?? null,
    secureSet: async (k, v) => { secure.set(k, v); },
    secureDelete: async (k) => { secure.delete(k); },
    storage: {
      getItem: (k) => local.get(k) ?? null,
      setItem: (k, v) => { local.set(k, v); },
      removeItem: (k) => { local.delete(k); },
    },
  };
  __configureAuthForTests(deps);
  return { secure, local, deps };
}

test.afterEach(() => { __configureAuthForTests(null); });

test('mirror keeps the token in memory + secure store, never in localStorage', async () => {
  const h = harness();
  h.local.set(BEARER_KEY, 'legacy');
  await mirrorBearerToken('tok-1');
  assert.equal(nativeBearerToken(), 'tok-1');
  assert.equal(h.secure.get(BEARER_KEY), 'tok-1');
  assert.equal(h.local.has(BEARER_KEY), false);
});

test('mirror dedupes by value and re-mirrors a rotated token', async () => {
  const h = harness();
  await mirrorBearerToken('tok-1');
  h.secure.set(BEARER_KEY, 'tampered');
  await mirrorBearerToken('tok-1');
  assert.equal(h.secure.get(BEARER_KEY), 'tampered'); // deduped: no rewrite
  await mirrorBearerToken('tok-2');
  assert.equal(h.secure.get(BEARER_KEY), 'tok-2');
  assert.equal(nativeBearerToken(), 'tok-2');
});

test('boot restores from the secure store into memory only', async () => {
  const h = harness();
  h.secure.set(BEARER_KEY, 'stored');
  await installNativeAuth();
  assert.equal(nativeBearerToken(), 'stored');
  assert.equal(h.local.has(BEARER_KEY), false);
});

test('boot migrates a legacy localStorage token into the secure store and deletes it', async () => {
  const h = harness();
  h.local.set(BEARER_KEY, 'legacy');
  await installNativeAuth();
  assert.equal(nativeBearerToken(), 'legacy');
  assert.equal(h.secure.get(BEARER_KEY), 'legacy');
  assert.equal(h.local.has(BEARER_KEY), false);
});

test('sign-out clears memory, secure store and localStorage residue', async () => {
  const h = harness();
  await mirrorBearerToken('tok-1');
  h.local.set(BEARER_KEY, 'residue');
  await clearMirroredToken();
  assert.equal(nativeBearerToken(), null);
  assert.equal(h.secure.has(BEARER_KEY), false);
  assert.equal(h.local.has(BEARER_KEY), false);
});

test('the plain web build is a complete no-op', async () => {
  const h = harness(false);
  h.local.set(BEARER_KEY, 'web-token');
  await installNativeAuth();
  await mirrorBearerToken('web-token');
  assert.equal(nativeBearerToken(), null);
  assert.equal(h.secure.size, 0);
  assert.equal(h.local.get(BEARER_KEY), 'web-token'); // web persistence untouched
});

test('secure-store write failure is visible as degraded persistence (D8)', async () => {
  const h = harness();
  h.deps.secureSet = async () => { throw new Error('keystore unavailable'); };
  __configureAuthForTests(h.deps);
  await mirrorBearerToken('tok-x');
  assert.equal(nativeBearerToken(), 'tok-x'); // session still serves
  assert.equal(authPersistenceStatus().degraded, true);
  assert.match(authPersistenceStatus().error ?? '', /keystore/);
});
