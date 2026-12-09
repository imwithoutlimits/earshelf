import test from 'node:test';
import assert from 'node:assert/strict';
import { openAiMember } from './provider.ts';

test('Groq GPT-OSS requests use max_completion_tokens and return content', async () => {
  const sent: { body?: Record<string, unknown> } = {};
  const member = openAiMember({ id: 'groq', label: 'Groq', base: 'https://api.groq.com/openai/v1', key: 'secret', model: 'openai/gpt-oss-120b', timeoutMs: 1000 }, async (_url, init) => {
    sent.body = JSON.parse(String(init?.body));
    return new Response(JSON.stringify({ choices: [{ message: { content: 'A good answer.' } }] }), { status: 200 });
  });
  assert.equal(await member.complete('system', 'user', { maxTokens: 321 }), 'A good answer.');
  assert.equal(sent.body?.max_completion_tokens, 321);
  assert.equal(sent.body?.max_tokens, undefined);
});

test('OpenAI-compatible adapters preserve model-specific request and auth headers', async () => {
  let headers: HeadersInit | undefined;
  let url = '';
  const member = openAiMember({ id: 'cloudflare', label: 'Cloudflare', base: 'https://api.cloudflare.com/client/v4/accounts/abc/ai/v1', key: 'cf-token', model: '@cf/qwen/qwen3.8-27b', timeoutMs: 1000 }, async (input, init) => {
    url = String(input); headers = init?.headers;
    return new Response(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }), { status: 200 });
  });
  assert.equal(await member.complete('s', 'u'), 'OK');
  assert.equal(url, 'https://api.cloudflare.com/client/v4/accounts/abc/ai/v1/chat/completions');
  assert.equal(new Headers(headers).get('authorization'), 'Bearer cf-token');
});
