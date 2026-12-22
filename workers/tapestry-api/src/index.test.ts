import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from './index.ts';

test('forwards Tapestry original-language and related-passage routes to the API service', async () => {
  const originalFetch = globalThis.fetch;
  const upstreamRequests: Request[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    upstreamRequests.push(request);
    return Response.json({ ok: true, path: new URL(request.url).pathname });
  }) as typeof fetch;

  try {
    const routes = [
      '/v1/tapestry/original?ref=GEN.1.1',
      '/v1/tapestry/cross-refs?ref=GEN.1.1',
    ];

    for (const route of routes) {
      const response = await worker.fetch(
        new Request(`https://tapestry-api.buildingsaasapps.workers.dev${route}`, {
          method: 'GET',
          headers: {
            Authorization: 'Bearer test-session-token',
            Origin: 'https://tapestry.lehemnetwork.org',
          },
        }),
        { API_ORIGIN: 'https://oracle.example.test' } as any,
        {} as ExecutionContext,
      );

      assert.equal(response.status, 200, `${route} should reach the API service`);
      const body = await response.json() as { ok: boolean };
      assert.equal(body.ok, true);
    }

    assert.equal(upstreamRequests.length, 2);
    assert.equal(upstreamRequests[0].url, 'https://oracle.example.test/v1/tapestry/original?ref=GEN.1.1');
    assert.equal(upstreamRequests[1].url, 'https://oracle.example.test/v1/tapestry/cross-refs?ref=GEN.1.1');
    for (const request of upstreamRequests) {
      assert.equal(request.headers.get('Authorization'), 'Bearer test-session-token');
      assert.equal(request.headers.get('X-App-Source'), 'tapestry');
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});
