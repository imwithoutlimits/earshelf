import test from 'node:test';
import assert from 'node:assert/strict';
import { makePoolEngine, type PoolMember } from './pool.ts';
import type { TtsEngine } from './types.ts';

const pcm = (n: number) => ({ samples: new Int16Array([n]), sampleRate: 24000 });
function engine(id: string, behave: () => number | Error): TtsEngine & { calls: string[] } {
  const e = { id, label: id, commercialUseAllowed: true, calls: [] as string[], available: () => true, listVoices: async () => [], synthesize: async (_t: string, voice: string) => { e.calls.push(voice); const r = behave(); if (r instanceof Error) throw r; return pcm(r); } };
  return e;
}
const member = (id: string, e: TtsEngine): PoolMember => ({ id, label: id, engine: e, female: `${id}-f`, male: `${id}-m` });

test('every sentence of one audio part is spoken by the same engine, and parts take turns', async () => {
  const a = engine('a', () => 1), b = engine('b', () => 2);
  const p = makePoolEngine([member('a', a), member('b', b)]);
  const one = [await p.synthesize('x', 'narrator-female', { part: 'p1' }), await p.synthesize('y', 'narrator-female', { part: 'p1' })];
  assert.deepEqual(one.map((x) => x.samples[0]), [1, 1]);
  const two = await p.synthesize('z', 'narrator-female', { part: 'p2' });
  assert.equal(two.samples[0], 2);
});

test('the narrator kind is mapped to each engine\'s own voice', async () => {
  const a = engine('a', () => 1);
  const p = makePoolEngine([member('a', a)]);
  await p.synthesize('x', 'narrator-male', { part: 'q' });
  await p.synthesize('x', 'narrator-female', { part: 'q' });
  assert.deepEqual(a.calls, ['a-m', 'a-f']);
});

test('a failing engine is rested and the sentence is spoken by the next one', async () => {
  let t = 0;
  const a = engine('a', () => new Error('down')), b = engine('b', () => 2);
  const p = makePoolEngine([member('a', a), member('b', b)], () => t, 60_000);
  assert.equal((await p.synthesize('x', 'narrator-female', { part: 'p1' })).samples[0], 2);
  assert.equal(a.calls.length, 1);
  await p.synthesize('y', 'narrator-female', { part: 'p2' });
  assert.equal(a.calls.length, 1); // resting: not asked again
  t = 61_000;
  await p.synthesize('z', 'narrator-female', { part: 'p3' }); // may try a again after its rest
  assert.ok(p.stats().find((s) => s.id === 'a')!.failed >= 1);
});

test('when every engine fails the listener gets a clear error', async () => {
  const p = makePoolEngine([member('a', engine('a', () => new Error('boom')))]);
  await assert.rejects(() => p.synthesize('x', 'narrator-female', { part: 'p' }), /boom/);
});
