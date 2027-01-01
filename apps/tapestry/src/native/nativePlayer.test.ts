import test from 'node:test';
import assert from 'node:assert/strict';

import {
  NativePlayer,
  __configurePlayerForTests,
  bindNativePlayerHooks,
  blobToBase64,
  nativeAudioAvailable,
  whyNot,
  type NativePlaybackEvent,
  type NativePlayerDeps,
  type NativePlayerHooks,
} from './nativePlayer.ts';

/**
 * The native controller's state machine, driven through a fake transport the
 * way the MediaSessionService would: commands go out through `call`, events
 * come back through `emit`. Default hooks = device voice; natural-voice tests
 * rebind them.
 */
const PASSAGES = [
  { key: 'HEB.11.1', title: 'Hebrews 11:1', text: 'Now faith is confidence in what we hope for', wellId: 'w1', wellName: 'Faith', index: 0 },
  { key: 'HEB.11.6', title: 'Hebrews 11:6', text: 'Without faith it is impossible to please God', wellId: 'w1', wellName: 'Faith', index: 1 },
  { key: 'PSA.23.1', title: 'Psalm 23:1', text: 'The Lord is my shepherd I shall not want', wellId: 'w2', wellName: 'Psalms', index: 0 },
];

function harness(overrides: Partial<NativePlayerDeps> = {}) {
  const calls: Array<{ method: string; args: Record<string, unknown> }> = [];
  let listener: ((e: NativePlaybackEvent) => void) | null = null;
  const online: Array<() => void> = [];
  const listens: Array<number> = [];
  let clock = 1_000_000;
  const deps: NativePlayerDeps = {
    native: () => true,
    audio: () => ({ call: async (method, args) => { calls.push({ method, args }); return null; } }),
    listen: (l) => { listener = l; return () => { listener = null; }; },
    onOnline: (l) => { online.push(l); return () => {}; },
    now: () => clock,
    narrate: async () => { throw Object.assign(new Error('offline'), { code: 'offline' }); },
    download: async () => new Blob([new Uint8Array([1, 2, 3])]),
    fetch: async () => new Blob([new Uint8Array([1])]),
    session: async () => ({ session: { id: 's' } }),
    online: () => true,
    withTimeLimit: (run) => run(new AbortController().signal),
    cacheGet: async () => null,
    cachePut: async () => true,
    cacheKeep: async () => true,
    translation: async () => 'engwebp',
    passage: async (key) => {
      const p = PASSAGES.find((x) => x.key === key) ?? PASSAGES[0];
      const [first, ...rest] = p.text.split(' ');
      return { text: p.text, title: p.title, verses: [{ n: 1, text: first }, { n: 2, text: rest.join(' ') }] };
    },
    setProgress: () => {},
    logListen: (s) => listens.push(s),
    saveRate: async () => {},
    diagnostics: () => {},
    ...overrides,
  };
  __configurePlayerForTests(deps);
  const player = new NativePlayer();
  const emitted: Array<NativePlaybackEvent> = [];
  const origListen = deps.listen;
  void origListen;
  return {
    player, calls, listens,
    emit: (e: NativePlaybackEvent) => { emitted.push(e); listener?.(e); },
    backOnline: () => online.forEach((l) => l()),
    advanceClock: (ms: number) => { clock += ms; },
    emitted,
    methods: () => calls.map((c) => c.method),
    last: (method: string) => [...calls].reverse().find((c) => c.method === method),
  };
}

const deviceHooks: NativePlayerHooks = { voicePrefs: () => ({ mode: 'device', style: 'single', voice: '', voiceByEngine: {}, engine: '' }), MIN_RATE: 0.5, MAX_RATE: 2 };
const naturalHooks: NativePlayerHooks = { voicePrefs: () => ({ mode: 'natural', style: 'single', voice: 'alba', voiceByEngine: { kokoro: 'alba' }, engine: '' }), MIN_RATE: 0.5, MAX_RATE: 2 };

const settle = () => new Promise<void>((r) => setTimeout(r, 5));

test.afterEach(() => { __configurePlayerForTests(null); bindNativePlayerHooks(deviceHooks); });
bindNativePlayerHooks(deviceHooks);

test('the selector is true only with both the shell and the audio plugin', () => {
  const h = harness();
  assert.equal(nativeAudioAvailable(), true);
  h.player.dispose();
  __configurePlayerForTests({ native: () => false });
  assert.equal(nativeAudioAvailable(), false);
});

test('device voice: play hands the passage to the session and follows the word boundaries', async () => {
  const h = harness();
  h.player.play(PASSAGES.slice(0, 2));
  await settle();
  assert.deepEqual(h.methods().slice(0, 4), ['stop', 'loadPassage', 'setRate', 'play']);
  assert.deepEqual(h.last('play')?.args, { engine: 'device', fromChar: 0 });
  assert.equal(h.player.get().playing, true);
  assert.equal(h.player.get().engine, 'device');
  assert.equal(h.player.get().loading, false);
  h.emit({ type: 'boundary', engine: 'device', charPos: 13 });
  assert.equal(h.player.get().charPos, 13);
  assert.equal(h.player.get().progress, 13 / PASSAGES[0].text.length);
  h.emit({ type: 'position', engine: 'device', positionMs: 2500, durationMs: 4000 });
  assert.equal(h.player.get().elapsed, 2.5);
  assert.equal(h.player.get().total, 4);
  h.player.dispose();
});

test('a passage ending moves to the next one, then the queue stops at the end', async () => {
  const h = harness();
  h.player.play(PASSAGES.slice(0, 2));
  await settle();
  h.emit({ type: 'ended' });
  await settle();
  assert.equal(h.player.get().index, 1);
  assert.equal(h.player.get().ended, 1);
  assert.equal(h.player.get().playing, true);
  assert.deepEqual(h.last('loadPassage')?.args, { key: 'HEB.11.6', title: 'Hebrews 11:6', wellName: 'Faith', text: PASSAGES[1].text });
  h.emit({ type: 'ended' });
  await settle();
  assert.equal(h.player.get().playing, false);
  assert.equal(h.player.get().progress, 1);
  assert.equal(h.player.get().index, 1);
  h.player.dispose();
});

test('the quiet beat: with silence on, a finished passage waits before the next one', async () => {
  const h = harness();
  h.player.play(PASSAGES.slice(0, 2));
  h.player.setMode({ silence: true });
  await settle();
  h.emit({ type: 'ended' });
  await settle();
  assert.equal(h.player.get().waiting, true);
  assert.equal(h.player.get().playing, false);
  assert.equal(h.player.get().index, 0);
  await new Promise((r) => setTimeout(r, 750)); // passageGapMs(true) = 650
  assert.equal(h.player.get().index, 1);
  assert.equal(h.player.get().playing, true);
  h.player.dispose();
});

test('repeat one replays the same passage', async () => {
  const h = harness();
  h.player.play(PASSAGES.slice(0, 2));
  h.player.setMode({ repeat: 'one' });
  await settle();
  h.emit({ type: 'ended' });
  await settle();
  assert.equal(h.player.get().index, 0);
  assert.equal(h.player.get().playing, true);
  h.player.dispose();
});

test('pause keeps the word and toggle reads on from it', async () => {
  const h = harness();
  h.player.play(PASSAGES);
  await settle();
  h.emit({ type: 'boundary', engine: 'device', charPos: 18 });
  h.player.pause();
  assert.equal(h.player.get().playing, false);
  assert.ok(h.methods().includes('pause'));
  const playsBefore = h.methods().filter((m) => m === 'play').length;
  h.player.toggle();
  await settle();
  assert.equal(h.player.get().playing, true);
  assert.equal(h.methods().filter((m) => m === 'play').length, playsBefore + 1);
  assert.deepEqual(h.last('play')?.args, { engine: 'device', fromChar: 18 });
  h.player.dispose();
});

test('a pause from the lock-screen card is mirrored the same way', async () => {
  const h = harness();
  h.player.play(PASSAGES);
  await settle();
  h.emit({ type: 'state', state: 'paused', engine: 'device', charPos: 9 });
  assert.equal(h.player.get().playing, false);
  assert.equal(h.player.get().charPos, 9);
  h.emit({ type: 'state', state: 'playing' });
  assert.equal(h.player.get().playing, true);
  h.player.dispose();
});

test('next / previous and the card buttons drive the queue', async () => {
  const h = harness();
  h.player.play(PASSAGES);
  await settle();
  h.player.next();
  await settle();
  assert.equal(h.player.get().index, 1);
  h.emit({ type: 'queueNext' });
  await settle();
  assert.equal(h.player.get().index, 2);
  h.emit({ type: 'queuePrevious' });
  await settle();
  // Less than three seconds in: previous goes back a passage.
  assert.equal(h.player.get().index, 1);
  h.emit({ type: 'position', engine: 'device', positionMs: 5000, durationMs: 8000 });
  h.player.prev();
  await settle();
  // More than three seconds in: previous restarts this passage.
  assert.equal(h.player.get().index, 1);
  assert.deepEqual(h.last('play')?.args, { engine: 'device', fromChar: 0 });
  h.player.dispose();
});

test('the sleep timer pauses at the chosen time', async () => {
  const h = harness();
  h.player.play(PASSAGES);
  h.player.setSleep(1);
  await settle();
  h.advanceClock(61_000);
  h.emit({ type: 'position', engine: 'device', positionMs: 1000, durationMs: 4000 });
  assert.equal(h.player.get().playing, false);
  assert.equal(h.player.get().sleepAt, null);
  h.player.dispose();
});

test('listening time is logged in whole seconds', async () => {
  const h = harness();
  h.player.play(PASSAGES);
  await settle();
  for (let i = 0; i < 4; i++) h.emit({ type: 'position', engine: 'device', positionMs: 250 * (i + 1), durationMs: 4000 });
  h.player.pause();
  assert.deepEqual(h.listens, [1]);
  h.player.dispose();
});

test('no device voice at all: the passage still runs its course (voiceless)', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const h = harness();
  h.player.play(PASSAGES.slice(0, 1));
  await settle();
  const total = h.player.get().total; // 9 words at 2.5 * 0.9 words/second
  assert.equal(Math.round(total * 1000), 4000);
  h.emit({ type: 'error', engine: 'device', message: 'no tts' });
  assert.equal(h.player.get().voiceless, true);
  for (let i = 0; i < 17; i++) t.mock.timers.tick(250);
  await settle();
  assert.equal(h.player.get().playing, false);
  assert.equal(h.player.get().progress, 1);
  h.player.dispose();
});

// ---- natural voice -------------------------------------------------------------------

test('natural voice: the part is fetched, cached and staged, then played by the session', async () => {
  bindNativePlayerHooks(naturalHooks);
  const narrated: Array<Record<string, unknown>> = [];
  const put: string[] = [];
  const h = harness({
    narrate: async (body) => { narrated.push(body); return { durationMs: 6000, chunkCount: 1, verses: [{ n: 1, startMs: 0 }, { n: 2, startMs: 3000 }], audioUrl: '/v1/audio/part.mp3' }; },
    cachePut: async (row) => { put.push(row.key); return true; },
  });
  h.player.play(PASSAGES.slice(0, 1));
  await settle(); await settle();
  assert.equal(h.player.get().engine, 'natural');
  assert.equal(h.player.get().playing, true);
  assert.equal(h.player.get().loading, false);
  assert.equal(narrated.length, 1);
  assert.equal(narrated[0].chunk, 0);
  assert.equal(narrated[0].voice, 'alba');
  assert.equal(put.length, 1);
  const staged = h.last('setPart')?.args;
  assert.equal(staged?.index, 0);
  assert.equal(typeof (staged?.part as { dataB64: string }).dataB64, 'string');
  assert.deepEqual(h.last('play')?.args, { engine: 'natural', partIndex: 0, partPosMs: 0 });
  // The session reports where it is; the highlighted word follows the verse timings.
  // Verse 1 is the single word "Now" (0-3 s); 4.5 s is inside verse 2.
  h.emit({ type: 'position', engine: 'natural', partIndex: 0, positionMs: 4500, durationMs: 6000, elapsedMs: 4500, totalMs: 6000 });
  const s = h.player.get();
  assert.equal(s.elapsed, 4.5);
  assert.equal(s.total, 6);
  assert.ok(s.charPos >= 4 && s.charPos < PASSAGES[0].text.length, 'charPos inside the second verse');
  h.player.dispose();
});

test('natural voice: a cached part plays with no server request at all', async () => {
  bindNativePlayerHooks(naturalHooks);
  let narrations = 0;
  const h = harness({
    narrate: async () => { narrations++; throw new Error('must not be called'); },
    cacheGet: async () => ({ key: 'k', blob: new Blob([new Uint8Array([9])]), bytes: 1, durationMs: 1000, chunkCount: 1, verses: [], recorded: false, kept: false, savedAt: 0 }),
  });
  h.player.play(PASSAGES.slice(0, 1));
  await settle(); await settle();
  assert.equal(narrations, 0);
  assert.deepEqual(h.last('play')?.args, { engine: 'natural', partIndex: 0, partPosMs: 0 });
  h.player.dispose();
});

test('signed out on first start: the device voice reads instead, with the reason', async () => {
  bindNativePlayerHooks(naturalHooks);
  const h = harness({ session: async () => ({ session: null }) });
  h.player.play(PASSAGES.slice(0, 1));
  await settle(); await settle(); await settle();
  const s = h.player.get();
  assert.equal(s.engine, 'device');
  assert.equal(s.playing, true);
  assert.match(s.note, /Sign in/);
  assert.deepEqual(h.last('play')?.args, { engine: 'device', fromChar: 0 });
  h.player.dispose();
});

test('D17: losing the network mid-passage pauses cleanly and resumes on reconnect — never switching voices', async () => {
  bindNativePlayerHooks(naturalHooks);
  let online = true;
  // Eight parts: the lookahead (five ahead) has parts 1-5 ready, so the gap the
  // session reports is for part 7, which genuinely needs the network now.
  const h = harness({
    online: () => online,
    narrate: async (body) => {
      if (!online) throw Object.assign(new Error('offline'), { code: 'offline' });
      return { durationMs: 6000, chunkCount: 8, verses: [{ n: 1, startMs: 0 }], audioUrl: `/v1/audio/${String(body.chunk)}.mp3` };
    },
  });
  h.player.play(PASSAGES.slice(0, 1));
  await settle(); await settle(); await settle();
  assert.equal(h.player.get().engine, 'natural');
  assert.deepEqual(h.last('play')?.args, { engine: 'natural', partIndex: 0, partPosMs: 0 });
  // The session ran past its staged parts while the network dropped.
  online = false;
  h.calls.length = 0;
  h.emit({ type: 'gap', engine: 'natural', partIndex: 7 });
  await settle(); await settle();
  const paused = h.player.get();
  assert.equal(paused.playing, false);
  assert.equal(paused.engine, 'natural', 'the voice did not switch');
  assert.match(paused.note, /back online/);
  assert.equal(h.methods().includes('pause'), true);
  // Back online: the same part is fetched and handed over.
  online = true;
  h.calls.length = 0;
  h.backOnline();
  await settle(); await settle(); await settle();
  assert.equal(h.player.get().playing, true);
  assert.equal(h.player.get().note, '');
  assert.deepEqual(h.last('play')?.args, { engine: 'natural', partIndex: 7, partPosMs: 0 });
  h.player.dispose();
});

test('helpers: blobToBase64 and the fallback reasons', async () => {
  assert.equal(await blobToBase64(new Blob([new Uint8Array([0, 1, 2])])), 'AAEC');
  assert.match(whyNot({ code: 'offline' }), /offline/);
  assert.match(whyNot({ status: 429 }), /used up/);
  assert.match(whyNot(new Error('x')), /could not be reached/);
});
