import test from 'node:test';
import assert from 'node:assert/strict';
import { redactErrorMessage } from './redact.ts';

test('redacts authorization headers and bearer credentials', () => {
  assert.equal(redactErrorMessage('Authorization: Bearer abc123'), 'Authorization=[redacted]');
  assert.equal(redactErrorMessage('Bearer abc123 was rejected'), 'Bearer [redacted] was rejected');
});

test('redacts common credential fields including quoted values', () => {
  const message = 'token=abc123 secret: "my secret value" password: pass api_key=key123';
  const result = redactErrorMessage(message);
  assert.equal(result.includes('abc123'), false);
  assert.equal(result.includes('my secret value'), false);
  assert.equal(result.includes('password: pass'), false);
  assert.match(result, /password=\[redacted\]/);
  assert.equal(result.includes('key123'), false);
  assert.equal((result.match(/\[redacted\]/g) ?? []).length, 4);
  const json = redactErrorMessage('{"token":"json-secret"}');
  assert.equal(json.includes('json-secret'), false);
  assert.equal(json, '{token=[redacted]}');
});

test('limits the stored error message length', () => {
  assert.equal(redactErrorMessage('x'.repeat(1500)).length, 1200);
});
