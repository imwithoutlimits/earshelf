import test from 'node:test';
import assert from 'node:assert/strict';
import { geminiConsentHeader, makeApi } from './api.ts';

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

test('geminiConsentHeader reads the exact Settings key and defaults to no', () => {
  const values = new Map([['earshelf-gemini-consent:user-123', 'yes'], ['earshelf-gemini-consent:device', 'no']]);
  const storage = { getItem: (k: string) => values.get(k) ?? null };
  assert.equal(geminiConsentHeader('earshelf', 'user-123', storage), 'yes');
  assert.equal(geminiConsentHeader('earshelf', 'someone-else', storage), 'no');
  assert.equal(geminiConsentHeader('earshelf', null, storage), 'no');
  assert.equal(geminiConsentHeader('tapestry', 'user-123', storage), 'no');
  assert.equal(geminiConsentHeader('earshelf', 'user-123', null), 'no');
});
