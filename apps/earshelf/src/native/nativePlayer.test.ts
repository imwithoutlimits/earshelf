import test from 'node:test';
import assert from 'node:assert/strict';

import {
  NativePlayerController,
  estimatedSpeechMs,
  __configurePlayerForTests,
  nativeAudioAvailable,
  type NativePlaybackEvent,
  type NativePlayerDeps,
} from './nativePlayer.ts';
import type { Utterance } from '../../../../packages/core/src/model.ts';
import type { TrackMeta } from '../../../../packages/audio-player/src/controller.ts';
import { coverFor, coverSeed } from '../components/coverPalette.ts';

let seq = 0;
function u(sectionId: string, blockId: string, kind: Utterance['kind'], spoken: string, pauseAfterMs = 300): Utterance {
  seq += 1;
  return { id: `u${seq}`, blockId, sectionId, kind, text: spoken, spoken, pauseAfterMs };
}

const META: TrackMeta = { documentId: 'doc-1', title: 'Spike Book', author: 'Ada', sectionTitles: { s1: 'One', s2: 'Two' } };

interface Harness {
  controller: NativePlayerController;
  calls: Array<{ method: string; args: Record<string, unknown> }>;
  emit(event: NativePlaybackEvent): void;
  progressCalls: Array<{ documentId: string; index: number; completed: boolean }>;
  flush(): Promise<void>;
}

function harness(overrides: Partial<NativePlayerDeps> = {}): Harness {
  const calls: Array<{ method: string; args: Record<string, unknown> }> = [];
  const listeners = new Set<(event: NativePlaybackEvent) => void>();
  const progressCalls: Array<{ documentId: string; index: number; completed: boolean }> = [];
  const deps: NativePlayerDeps = {
    native: () => true,
    audio: () => ({
      call: (method, args = {}) => { calls.push({ method, args }); return Promise.resolve({}); },
    }),
    listen: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    progressDelayMs: 0,
    ...overrides,
  };
  __configurePlayerForTests(deps);
  const controller = new NativePlayerController();
  controller.onProgress = (documentId, index, completed) => { progressCalls.push({ documentId, index, completed }); };
  return {
    controller,
    calls,
    emit: (event) => { listeners.forEach((l) => l(event)); },
    progressCalls,
    flush: () => new Promise<void>((resolve) => setTimeout(resolve, 0)),
  };
}

test.afterEach(() => { __configurePlayerForTests(null); });

test('the selector keeps the plain web build on the browser player', () => {
  __configurePlayerForTests({ native: () => false, audio: () => null, listen: () => () => { } });
  assert.equal(nativeAudioAvailable(), false);
});

test('the selector needs both the shell and the registered audio plugin', () => {
  __configurePlayerForTests({ native: () => true, audio: () => null, listen: () => () => { } });
  assert.equal(nativeAudioAvailable(), false);
  __configurePlayerForTests({ native: () => true, audio: () => ({ call: async () => ({}) }), listen: () => () => { } });
  assert.equal(nativeAudioAvailable(), true);
});

test('prime warms the session service from the tap handler', () => {
  const h = harness();
  h.controller.prime();
  assert.ok(h.calls.some((c) => c.method === 'activate'));
});

test('load maps the utterance wire fields and shows the document paused at its saved place', () => {
  const h = harness();
  h.controller.load(
    META,
    [u('s1', 'b1', 'heading', 'Chapter One', 900), u('s1', 'b2', 'paragraph', 'First words.'), u('s2', 'b3', 'paragraph', 'Next section.')],
    2,
  );
  const load = h.calls.find((c) => c.method === 'loadDocument');
  assert.ok(load);
  assert.equal(load.args.documentId, 'doc-1');
  assert.equal(load.args.title, 'Spike Book');
  assert.equal(load.args.author, 'Ada');
  const wire = load.args.utterances as Array<Record<string, unknown>>;
  assert.equal(wire[2].spoken, 'Next section.');
  assert.equal(wire[2].sectionId, 's2');
  assert.equal(wire[0].kind, 'heading');
  assert.equal(wire[0].pauseAfterMs, 900);
  assert.equal(h.controller.getSnapshot().status, 'paused');
  assert.equal(h.controller.getSnapshot().index, 2);
  assert.equal(h.controller.getSnapshot().documentId, 'doc-1');
  assert.equal(h.controller.getSnapshot().sectionTitle, 'Two');
});

test('play fetches chunks first, then starts the session from the current index', async () => {
  const h = harness();
  h.controller.load(META, [u('s1', 'b1', 'paragraph', 'Hello.'), u('s1', 'b2', 'paragraph', 'More.')], 0);
  let fetched = -1;
  h.controller.beforePlay = async (index) => { fetched = index; };
  await h.controller.play();
  assert.equal(fetched, 0);
  const play = h.calls.find((c) => c.method === 'play');
  assert.ok(play);
  assert.equal(play.args.from, 0);
  assert.equal(h.controller.getSnapshot().status, 'playing');
});

test('D17: a beforePlay failure pauses cleanly at the missing chunk, no device-voice switch', async () => {
  const h = harness();
  h.controller.load(META, [u('s1', 'b1', 'paragraph', 'Hello.')], 0);
  h.controller.beforePlay = async () => { throw new Error('chunk fetch failed'); };
  await h.controller.play();
  assert.equal(h.controller.getSnapshot().status, 'paused');
  assert.ok((h.controller.getSnapshot().error ?? '').includes('resume when'));
  assert.ok(!(h.controller.getSnapshot().error ?? '').includes('device voice'));
  assert.ok(!h.calls.some((c) => c.method === 'play'), 'session must not start speaking');
});

test('D17: playback resumes automatically when connectivity returns', async () => {
  let online: (() => void) | null = null;
  const h = harness({ onOnline: (listener) => { online = listener; return () => {}; } });
  h.controller.load(META, [u('s1', 'b1', 'paragraph', 'Hello.')], 0);
  let fail = true;
  h.controller.beforePlay = async () => { if (fail) throw new Error('offline'); };
  await h.controller.play();
  assert.equal(h.controller.getSnapshot().status, 'paused');
  fail = false;
  online!();
  await h.flush(); await h.flush();
  assert.equal(h.controller.getSnapshot().status, 'playing');
  assert.ok(h.calls.some((c) => c.method === 'play'));
});

test('D17: an explicit pause cancels the auto-resume', async () => {
  let online: (() => void) | null = null;
  const h = harness({ onOnline: (listener) => { online = listener; return () => {}; } });
  h.controller.load(META, [u('s1', 'b1', 'paragraph', 'Hello.')], 0);
  h.controller.beforePlay = async () => { throw new Error('offline'); };
  await h.controller.play();
  h.controller.pause();
  online!();
  await h.flush();
  assert.equal(h.controller.getSnapshot().status, 'paused');
});

test('utterance events report still-reading progress (throttle disabled in tests)', async () => {
  const h = harness();
  h.controller.load(META, [u('s1', 'b1', 'paragraph', 'One.'), u('s1', 'b2', 'paragraph', 'Two.')], 0);
  h.emit({ type: 'state', index: 0, positionMs: 0, message: 'playing' });
  h.emit({ type: 'utterance', index: 1, positionMs: 0, message: null });
  await h.flush();
  assert.equal(h.controller.getSnapshot().status, 'playing');
  assert.equal(h.controller.getSnapshot().index, 1);
  assert.deepEqual(h.progressCalls, [{ documentId: 'doc-1', index: 1, completed: false }]);
});

test('an end-of-section sleep timer pauses at the section boundary the session reports', () => {
  const h = harness();
  h.controller.load(META, [u('s1', 'b1', 'paragraph', 'One.'), u('s2', 'b2', 'paragraph', 'Two.')], 0);
  h.controller.setSleep({ kind: 'end-of-section' });
  h.emit({ type: 'state', index: 0, positionMs: 0, message: 'playing' });
  assert.equal(h.controller.getSnapshot().status, 'playing');
  h.emit({ type: 'utterance', index: 1, positionMs: 0, message: null }); // crosses into section s2
  assert.equal(h.controller.getSnapshot().status, 'paused');
  assert.equal(h.controller.getSnapshot().index, 1);
});

test('ended reports completed progress once and idles', async () => {
  const h = harness();
  h.controller.load(META, [u('s1', 'b1', 'paragraph', 'One.')], 0);
  h.emit({ type: 'state', index: 0, positionMs: 0, message: 'playing' });
  h.emit({ type: 'utterance', index: 0, positionMs: 0, message: null });
  await h.flush(); // let the still-reading report fire first
  h.emit({ type: 'ended', index: 0, positionMs: 0, message: null });
  assert.equal(h.controller.getSnapshot().status, 'idle');
  assert.deepEqual(
    h.progressCalls.filter((p) => p.completed),
    [{ documentId: 'doc-1', index: 0, completed: true }],
  );
});

test('gap events fetch the missing chunk through beforePlay and resume the session', async () => {
  const h = harness();
  h.controller.load(META, [u('s1', 'b1', 'paragraph', 'One.'), u('s1', 'b2', 'paragraph', 'Two.')], 0);
  const fetched: number[] = [];
  h.controller.beforePlay = async (index) => { fetched.push(index); };
  h.emit({ type: 'gap', index: 1, positionMs: 0, message: null });
  await h.flush();
  await h.flush();
  assert.deepEqual(fetched, [1]);
  const play = h.calls.find((c) => c.method === 'play');
  assert.ok(play);
  assert.equal(play.args.from, 1);
});

test('error events surface the message without crashing the snapshot', () => {
  const h = harness();
  h.controller.load(META, [u('s1', 'b1', 'paragraph', 'One.')], 0);
  h.emit({ type: 'error', index: 0, positionMs: 0, message: 'decoder failed' });
  assert.equal(h.controller.getSnapshot().status, 'error');
  assert.equal(h.controller.getSnapshot().error, 'decoder failed');
});

test('navigation uses the same queue math and hands skipTo to the session while playing', () => {
  const h = harness();
  const items = [
    u('s1', 'b1', 'paragraph', 'alpha one two three four five six.'),
    u('s1', 'b1', 'paragraph', 'alpha seven eight nine ten.'),
    u('s1', 'b2', 'paragraph', 'beta one.'),
  ];
  h.controller.load(META, items, 0);
  h.controller.next(); // paused: pure queue math, no native call
  assert.equal(h.controller.getSnapshot().index, 2); // paragraph b1 spans two utterances
  assert.ok(!h.calls.some((c) => c.method === 'skipTo'));

  h.emit({ type: 'state', index: 2, positionMs: 0, message: 'playing' });
  h.controller.forward(30); // seekSeconds walks by the queue's own duration estimates
  const skips = h.calls.filter((c) => c.method === 'skipTo');
  assert.equal(skips.length, 1);
  assert.equal(skips[0].args.index, 2);
  assert.equal(h.controller.getSnapshot().status, 'playing');
});

test('rate clamps to the same limits as the web player and forwards to the session', () => {
  const h = harness();
  h.controller.load(META, [u('s1', 'b1', 'paragraph', 'One.')], 0);
  h.controller.setRate(9);
  assert.equal(h.controller.getSnapshot().rate, 3);
  const rate = h.calls.find((c) => c.method === 'setRate');
  assert.ok(rate);
  assert.equal(rate.args.rate, 3);
});

test('volume stays a device-side control (no bridge call), voice forwards', () => {
  const h = harness();
  h.controller.load(META, [u('s1', 'b1', 'paragraph', 'One.')], 0);
  h.controller.setVolume(0.5);
  assert.equal(h.controller.getSnapshot().volume, 0.5);
  assert.ok(!h.calls.some((c) => c.method === 'setVolume'));
  h.controller.setVoice('calm');
  const voice = h.calls.find((c) => c.method === 'setVoice');
  assert.ok(voice);
  assert.equal(voice.args.voice, 'calm');
});

test('a missing shell never breaks the snapshot and play() errors clearly', async () => {
  const h = harness({ native: () => true, audio: () => null });
  h.controller.load(META, [u('s1', 'b1', 'paragraph', 'One.')], 0);
  assert.equal(h.controller.getSnapshot().status, 'paused'); // fire-and-forget loadDocument rejected silently
  await h.flush();
  assert.equal(h.controller.getSnapshot().status, 'paused');
  await h.controller.play();
  assert.equal(h.controller.getSnapshot().status, 'error');
  assert.ok((h.controller.getSnapshot().error ?? '').length > 0);
});

test('load hands the lock-screen card the shelf cover and a stable estimated duration', () => {
  const h = harness();
  // 160 words = 60 s at 1x, plus the 300 ms pause; the heading is floored.
  const long = Array.from({ length: 160 }, () => 'word').join(' ');
  h.controller.load(META, [u('s1', 'b1', 'heading', 'Chapter One', 900), u('s1', 'b2', 'paragraph', long, 300)], 1);
  const load = h.calls.find((c) => c.method === 'loadDocument');
  assert.ok(load);
  const cover = coverFor('doc-1');
  assert.equal(load.args.coverBg, cover.bg);
  assert.equal(load.args.coverInk, cover.ink);
  assert.equal(load.args.coverArt, cover.art);
  assert.equal(load.args.coverSeed, coverSeed('doc-1'));
  assert.equal(load.args.startIndex, 1);
  // heading: 2 words = 750 ms + 900 pause; paragraph: 60_000 + 300.
  assert.equal(load.args.estimatedDurationMs, 1650 + 60_300);
});

test('estimatedSpeechMs scales words by rate, keeps pauses, floors tiny utterances', () => {
  const items = [u('s1', 'b1', 'paragraph', Array.from({ length: 80 }, () => 'w').join(' '), 500), u('s1', 'b2', 'paragraph', '', 0)];
  assert.equal(estimatedSpeechMs(items, 1), 30_500 + 250);
  assert.equal(estimatedSpeechMs(items, 2), 15_500 + 250);
  assert.equal(estimatedSpeechMs([], 1), 0);
});

test('lock-screen next/previous buttons reach the queue handler with the document id', () => {
  const h = harness();
  h.controller.load(META, [u('s1', 'b1', 'paragraph', 'One.')], 0);
  const seen: string[] = [];
  h.controller.onQueueNavigation = (direction, documentId) => { seen.push(`${direction}:${documentId}`); };
  h.emit({ type: 'queueNext', index: 0, positionMs: 0, message: null });
  h.emit({ type: 'queuePrevious', index: 0, positionMs: 0, message: null });
  assert.deepEqual(seen, ['next:doc-1', 'previous:doc-1']);
});

test('without a queue handler, next/previous fall back to section navigation', () => {
  const h = harness();
  h.controller.load(META, [u('s1', 'b1', 'paragraph', 'One.'), u('s2', 'b2', 'paragraph', 'Two.')], 0);
  h.emit({ type: 'queueNext', index: 0, positionMs: 0, message: null });
  assert.equal(h.controller.getSnapshot().index, 1);
  h.emit({ type: 'queuePrevious', index: 1, positionMs: 0, message: null });
  assert.equal(h.controller.getSnapshot().index, 0);
});
