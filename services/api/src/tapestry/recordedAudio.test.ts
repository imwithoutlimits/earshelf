import test from 'node:test';
import assert from 'node:assert/strict';
import { isRecordedChapterRequest, loadRecordedChapterAudio } from './recordedAudio.ts';

test('loads a recorded KJV Orion chapter and converts verse offsets to milliseconds', async () => {
  const calls: string[] = [];
  const audioBytes = Buffer.alloc(512, 7);
  const fetcher = (async (input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    if (url.endsWith('.mp3')) return new Response(audioBytes, { status: 200, headers: { 'Content-Type': 'audio/mpeg' } });
    return Response.json({ voice: 'aura-2-orion-en', duration: 123.45, verses: [{ verse: 1, start: 0 }, { verse: 2, start: 4.25 }] });
  }) as typeof fetch;
  const result = await loadRecordedChapterAudio('https://object.example/p/readonly/n/ns/b/bucket/o/', 'eng-kjv2006', 43, 1, fetcher);
  assert.ok(result);
  assert.deepEqual(calls.sort(), [
    'https://object.example/p/readonly/n/ns/b/bucket/o/tts/eng-kjv2006/orion/43/1.json',
    'https://object.example/p/readonly/n/ns/b/bucket/o/tts/eng-kjv2006/orion/43/1.mp3',
  ]);
  assert.equal(result.durationMs, 123450);
  assert.deepEqual(result.verses, [{ n: 1, startMs: 0 }, { n: 2, startMs: 4250 }]);
  assert.deepEqual(result.mp3, audioBytes);
});

test('missing Oracle objects return null so live narration can take over', async () => {
  const fetcher = (async () => new Response('missing', { status: 404 })) as typeof fetch;
  assert.equal(await loadRecordedChapterAudio('https://object.example/o', 'eng-kjv2006', 43, 1, fetcher), null);
});

test('invalid translation ids and chapter numbers are rejected before fetching', async () => {
  let calls = 0;
  const fetcher = (async () => { calls++; return new Response('no'); }) as typeof fetch;
  assert.equal(await loadRecordedChapterAudio('https://object.example/o', '../other', 43, 1, fetcher), null);
  assert.equal(await loadRecordedChapterAudio('https://object.example/o', 'eng-kjv2006', 67, 1, fetcher), null);
  assert.equal(calls, 0);
});

test('only a full, non-dramatized KJV Orion chapter selects the recording fast path', () => {
  const request = { translation: 'eng-kjv2006', provider: 'deepgram', voice: 'aura-2-orion-en', dramatized: false, fullChapter: true };
  assert.equal(isRecordedChapterRequest(request), true);
  assert.equal(isRecordedChapterRequest({ ...request, fullChapter: false }), false);
  assert.equal(isRecordedChapterRequest({ ...request, provider: 'kokoro' }), false);
  assert.equal(isRecordedChapterRequest({ ...request, voice: 'aura-2-thalia-en' }), false);
  assert.equal(isRecordedChapterRequest({ ...request, dramatized: true }), false);
  assert.equal(isRecordedChapterRequest({ ...request, translation: 'engwebp' }), false);
});

test('successful default Oracle reads are cached and concurrent reads share one fetch', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async (input: string | URL | Request) => {
    calls++;
    if (String(input).endsWith('.mp3')) return new Response(Buffer.alloc(256, 9), { status: 200 });
    return Response.json({ voice: 'aura-2-orion-en', duration: 10, verses: [{ verse: 1, start: 0 }] });
  }) as typeof fetch;
  try {
    const url = 'https://cache-test.example/par-token-unique';
    const [a, b] = await Promise.all([
      loadRecordedChapterAudio(url, 'eng-kjv2006', 43, 2),
      loadRecordedChapterAudio(url, 'eng-kjv2006', 43, 2),
    ]);
    assert.ok(a && b);
    assert.equal(calls, 2, 'one MP3 and one timing fetch are shared by concurrent callers');
    await loadRecordedChapterAudio(url, 'eng-kjv2006', 43, 2);
    assert.equal(calls, 2, 'a later request reuses the in-memory chapter cache');
  } finally { globalThis.fetch = original; }
});
