import test from 'node:test';
import assert from 'node:assert/strict';
import { narrationCache, partKey, withTimeLimit, type PartTable, type SavedPart } from './narrationCache.ts';

const table = () => {
  const rows = new Map<string, SavedPart>();
  const t: PartTable = {
    get: async (k) => rows.get(k), put: async (r) => { rows.set(r.key, r); },
    toArray: async () => [...rows.values()], bulkDelete: async (keys) => { keys.forEach((k) => rows.delete(k)); },
  };
  return { rows, t };
};
const row = (key: string, kept = false) => ({ key, blob: new Blob(['x'.repeat(10)]), durationMs: 1, chunkCount: 1, verses: [], recorded: false, kept });

test('the key changes with the voice and the words', () => {
  const base = { trId: 'eng-kjv2006', key: 'JHN.3', style: 'single', engine: 'deepgram', voice: 'orion', text: 'For God so loved' };
  assert.notEqual(partKey(base, 0), partKey({ ...base, voice: 'other' }, 0));
  assert.notEqual(partKey(base, 0), partKey({ ...base, text: 'For God so loves' }, 0));
  assert.notEqual(partKey(base, 0), partKey(base, 1));
});

test('trimming drops the oldest listened parts and never a saved one', async () => {
  const { rows, t } = table(); let clock = 0;
  const cache = narrationCache(t, () => ++clock);
  await cache.put(row('kept', true)); await cache.put(row('old')); await cache.put(row('new'));
  await cache.trim(10);
  assert.deepEqual([...rows.keys()].sort(), ['kept', 'new']);
  assert.equal(await cache.keep('new'), true);
  assert.equal(await cache.keep('missing'), false);
});

test('a hung request is given up on and tried again', async () => {
  let calls = 0;
  const out = await withTimeLimit(async () => (++calls === 1 ? new Promise<string>(() => {}) : 'ok'), 20);
  assert.equal(out, 'ok');
  assert.equal(calls, 2);
  await assert.rejects(withTimeLimit(() => new Promise(() => {}), 10), /too long/);
});

test('a refusal from the server is not retried', async () => {
  let calls = 0;
  await assert.rejects(withTimeLimit(async () => { calls++; throw Object.assign(new Error('no'), { status: 429 }); }, 50));
  assert.equal(calls, 1);
});
