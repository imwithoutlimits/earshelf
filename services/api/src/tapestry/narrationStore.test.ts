import test from 'node:test';
import assert from 'node:assert/strict';
import { narrationPath, sharedNarration, type NarrationStorage } from './narrationStore.ts';

const fake = () => {
  const files = new Map<string, Buffer>();
  const storage: NarrationStorage = {
    download: async (b, p) => files.get(`${b}/${p}`) ?? null,
    upload: async (b, p, body) => { files.set(`${b}/${p}`, Buffer.from(body)); },
  };
  return { files, storage };
};
const part = { mp3: Buffer.from('audio'), durationMs: 1200, verses: [{ n: 1, startMs: 0 }] };
const settle = () => new Promise((r) => setTimeout(r, 10));

test('a part is rendered once, then served from storage', async () => {
  const { storage } = fake(); let renders = 0;
  const render = async () => { renders++; return part; };
  assert.equal((await sharedNarration(storage, 'p', render, async () => true)).saved, false);
  await settle();
  const again = await sharedNarration(storage, 'p', render, async () => true);
  assert.equal(again.saved, true);
  assert.deepEqual(again.part, part);
  assert.equal(renders, 1);
});

test('listeners asking together share one render', async () => {
  const { storage } = fake(); let renders = 0;
  const render = async () => { renders++; await settle(); return part; };
  await Promise.all([sharedNarration(storage, 'q', render, async () => true), sharedNarration(storage, 'q', render, async () => true)]);
  assert.equal(renders, 1);
});

test('nothing is saved when the text is not the server\u2019s own, and storage failures do not stop listening', async () => {
  const { files, storage } = fake();
  await sharedNarration(storage, 'r', async () => part, async () => false);
  await settle();
  assert.equal(files.size, 0);
  const broken: NarrationStorage = { download: async () => { throw new Error('down'); }, upload: async () => { throw new Error('down'); } };
  assert.deepEqual((await sharedNarration(broken, 's', async () => part, async () => true)).part, part);
});

test('different words or voices get different files', () => {
  assert.notEqual(narrationPath(['kjv', 'kokoro', 'a', 'text']), narrationPath(['kjv', 'kokoro', 'b', 'text']));
  assert.notEqual(narrationPath(['kjv', 'kokoro', 'a', 'text']), narrationPath(['kjv', 'kokoro', 'a', 'other']));
});
