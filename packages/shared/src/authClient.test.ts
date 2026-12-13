import test from 'node:test';
import assert from 'node:assert/strict';
import { getAuthBearerToken, resolveAuthBaseUrl } from './authClient.ts';

test('resolveAuthBaseUrl uses the configured product Worker and strips trailing slash', () => {
  assert.equal(resolveAuthBaseUrl('https://auth.example.workers.dev/'), 'https://auth.example.workers.dev');
  assert.equal(resolveAuthBaseUrl(undefined, 'https://fallback.example.workers.dev/'), 'https://fallback.example.workers.dev');
});

test('getAuthBearerToken reads the Better Auth session token', async () => {
  assert.equal(await getAuthBearerToken({ getSession: async () => ({ data: { session: { token: 'session-token' }, user: { id: 'u1' } }, error: null }) } as any), 'session-token');
  assert.equal(await getAuthBearerToken({ getSession: async () => ({ data: null, error: null }) } as any), null);
});
