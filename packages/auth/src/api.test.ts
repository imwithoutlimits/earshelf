import test from 'node:test';
import assert from 'node:assert/strict';
import { makeApi } from './api.ts';

test('API client sends the user-scoped Gemini consent and defaults to no', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => values.get(k) ?? null,
      setItem: (k: string, v: string) => values.set(k, v),
    },
  });
  const sent: { headers?: Headers } = {};
  try {
    const api = makeApi({
      auth: {
        getSession: async () => ({
          data: {
            session: { token: 'token', user: { id: 'user-123' } },
            user: { id: 'user-123' },
          },
        }),
      },
      apiUrl: 'https://api.example.test',
      appName: 'earshelf',
      fetchImpl: async (_input, init) => {
        sent.headers = new Headers(init?.headers);
        return new Response('{}', { status: 200 });
      },
    });
    await api.apiPost('/v1/ai/summary', {});
    assert.equal(sent.headers?.get('x-ai-gemini-consent'), 'no');
    values.set('earshelf-gemini-consent:user-123', 'yes');
    await api.apiPost('/v1/ai/summary', {});
    assert.equal(sent.headers?.get('x-ai-gemini-consent'), 'yes');
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  }
});


test('shared Gemini consent lookup uses the app and current user key and defaults safely', async () => {
  const { getGeminiConsentHeader } = await import('./api.ts');
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const values = new Map<string, string>([['earshelf-gemini-consent:user-456', 'yes'], ['tapestry-gemini-consent:user-456', 'no']]);
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => values.get(key) ?? null } });
  try {
    const auth = { getSession: async () => ({ data: { user: { id: 'user-456' }, session: null } }) };
    assert.equal(await getGeminiConsentHeader(auth, 'earshelf'), 'yes');
    assert.equal(await getGeminiConsentHeader(auth, 'tapestry'), 'no');
    assert.equal(await getGeminiConsentHeader(null, 'earshelf'), 'no');
    assert.equal(await getGeminiConsentHeader({ getSession: async () => { throw new Error('offline'); } }, 'earshelf'), 'no');
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  }
});
