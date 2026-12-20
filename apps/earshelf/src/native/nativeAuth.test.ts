import test from 'node:test';
import assert from 'node:assert/strict';

import {
  LS_BEARER_KEY,
  STORE_BEARER_KEY,
  __configureForTests,
  clearMirroredToken,
  installNativeAuth,
  mirrorBearerToken,
} from './nativeAuth.ts';

interface FakeStore {
  data: Map<string, string>;
  sets: string[];
  removes: string[];
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

function fakeStore(): FakeStore {
  const data = new Map<string, string>();
  const sets: string[] = [];
  const removes: string[] = [];
  return {
    data,
    sets,
    removes,
    async get(key: string) { return data.get(key) ?? null; },
    async set(key: string, value: string) { sets.push(key); data.set(key, value); },
    async remove(key: string) { removes.push(key); data.delete(key); },
  };
}

interface FakeLS {
  map: Map<string, string>;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function fakeLS(): FakeLS {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => { map.set(key, value); },
    removeItem: (key) => { map.delete(key); },
  };
}

function deps(native: boolean, ls: FakeLS, store: FakeStore) {
  return { native: () => native, localStorageLike: () => ls, store };
}

test.afterEach(() => { __configureForTests(null); });

test('on the plain web build the mirror is a no-op', async () => {
  const store = fakeStore();
  const ls = fakeLS();
  __configureForTests(deps(false, ls, store));
  await installNativeAuth();
  await mirrorBearerToken('tok');
  await clearMirroredToken();
  assert.equal(store.sets.length, 0);
  assert.equal(store.removes.length, 0);
  assert.equal(ls.map.size, 0);
});

test('boot restores the token into localStorage when the WebView storage lost it', async () => {
  const store = fakeStore();
  store.data.set(STORE_BEARER_KEY, 'saved-token');
  const ls = fakeLS();
  __configureForTests(deps(true, ls, store));
  await installNativeAuth();
  assert.equal(ls.getItem(LS_BEARER_KEY), 'saved-token');
});

test('the fresher localStorage copy wins at boot and corrects the store', async () => {
  const store = fakeStore();
  store.data.set(STORE_BEARER_KEY, 'stale');
  const ls = fakeLS();
  ls.setItem(LS_BEARER_KEY, 'fresh');
  __configureForTests(deps(true, ls, store));
  await installNativeAuth();
  assert.equal(store.data.get(STORE_BEARER_KEY), 'fresh');
});

test('the same token mirrored twice writes to the store only once', async () => {
  const store = fakeStore();
  __configureForTests(deps(true, fakeLS(), store));
  await mirrorBearerToken('tok-1');
  await mirrorBearerToken('tok-1');
  assert.equal(store.sets.length, 1);
  await mirrorBearerToken('tok-2');
  assert.equal(store.sets.length, 2);
  assert.equal(store.data.get(STORE_BEARER_KEY), 'tok-2');
});

test('clear drops the mirrored token; the next mirror writes again', async () => {
  const store = fakeStore();
  __configureForTests(deps(true, fakeLS(), store));
  await mirrorBearerToken('tok');
  await clearMirroredToken();
  assert.equal(store.removes.length, 1);
  assert.equal(store.data.get(STORE_BEARER_KEY), null);
  await mirrorBearerToken('tok');
  assert.equal(store.sets.length, 2);
});

test('a blocked store never breaks the mirror callers', async () => {
  const ls = fakeLS();
  __configureForTests({
    native: () => true,
    localStorageLike: () => ls,
    store: {
      get: async () => null,
      set: async () => { throw new Error('full'); },
      remove: async () => { throw new Error('gone'); },
    },
  });
  await assert.doesNotReject(() => mirrorBearerToken('tok'));
  await assert.doesNotReject(() => clearMirroredToken());
  await assert.doesNotReject(() => installNativeAuth());
});

test('a boot with no token anywhere leaves both stores untouched', async () => {
  const store = fakeStore();
  const ls = fakeLS();
  __configureForTests(deps(true, ls, store));
  await installNativeAuth();
  assert.equal(store.sets.length, 0);
  assert.equal(ls.map.size, 0);
});
