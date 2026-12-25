import { test } from 'node:test';
import assert from 'node:assert/strict';
import { forwardOracleRequest } from './oracle-proxy.ts';

test("forwards WellGems original-language, Strong's occurrence and related-passage routes with auth and query intact", async () => {
  const upstreamRequests: Request[] = [];
  const fetcher: typeof fetch = async (input) => {
    const request = input instanceof Request ? input : new Request(input);
    upstreamRequests.push(request);
    return Response.json({ ok: true, path: new URL(request.url).pathname });
  };
  const cors = { 'Access-Control-Allow-Origin': 'https://tapestry.lehemnetwork.org' };
  const routes = ['/v1/tapestry/original?ref=GEN.1.1', '/v1/tapestry/word-occurrences?strongs=H0430', '/v1/tapestry/cross-refs?ref=GEN.1.1'];
  for (const route of routes) {
    const response = await forwardOracleRequest(
      new Request('https://tapestry-api.buildingsaasapps.workers.dev' + route, {
        headers: { Authorization: 'Bearer test-session-token', Origin: 'https://tapestry.lehemnetwork.org' },
      }),
      'https://oracle.example.test/', cors, fetcher,
    );
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Access-Control-Allow-Origin'), 'https://tapestry.lehemnetwork.org');
  }
  assert.equal(upstreamRequests.length, 3);
  assert.equal(upstreamRequests[0].url, 'https://oracle.example.test/v1/tapestry/original?ref=GEN.1.1');
  assert.equal(upstreamRequests[1].url, 'https://oracle.example.test/v1/tapestry/word-occurrences?strongs=H0430');
  assert.equal(upstreamRequests[2].url, 'https://oracle.example.test/v1/tapestry/cross-refs?ref=GEN.1.1');
  for (const request of upstreamRequests) {
    assert.equal(request.headers.get('Authorization'), 'Bearer test-session-token');
    assert.equal(request.headers.get('X-App-Source'), 'tapestry');
  }
});