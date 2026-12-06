import test from 'node:test';
import assert from 'node:assert/strict';
import type { Utterance } from '../../core/src/model.ts';

// The controller only needs these browser objects to exist; nothing is spoken in the test.
const g = globalThis as Record<string, unknown>;
g.speechSynthesis = { speaking: false, paused: false, cancel() {}, speak() {}, pause() {}, resume() {}, getVoices: () => [], addEventListener() {}, removeEventListener() {} };
g.SpeechSynthesisUtterance = class { text: string; constructor(t: string) { this.text = t; } };

const items: Utterance[] = Array.from({ length: 6 }, (_, i) => {
  const text = `Sentence number ${i} is here for the test of the player.`;
  return { id: `u${i}`, blockId: `b${i}`, sectionId: i < 3 ? 's1' : 's2', kind: 'paragraph', text, spoken: text, pauseAfterMs: 300 };
});

test('loading a document updates the snapshot with its id, length and place', async () => {
  const { PlayerController } = await import('./controller.ts');
  const p = new PlayerController();
  assert.equal(p.getSnapshot().documentId, null);
  p.load({ documentId: 'doc-1', title: 'Field notes', author: undefined, sectionTitles: { s1: 'One', s2: 'Two' } }, items, 4);
  const s = p.getSnapshot();
  assert.equal(s.documentId, 'doc-1'); assert.equal(s.length, 6); assert.equal(s.index, 4);
  assert.equal(s.title, 'Field notes'); assert.equal(s.sectionTitle, 'Two'); assert.equal(s.status, 'paused');
  assert.ok(s.totalSeconds > 0 && s.remainingSeconds > 0 && s.remainingSeconds < s.totalSeconds, 'time left is less than the whole');
});

test('seeking moves the snapshot, and a settings change keeps the place', async () => {
  const { PlayerController } = await import('./controller.ts');
  const p = new PlayerController();
  p.load({ documentId: 'doc-2', title: 'T', author: undefined, sectionTitles: {} }, items, 0);
  p.seekTo(3);
  assert.equal(p.getSnapshot().index, 3);
  p.setRate(1.5);
  const s = p.getSnapshot();
  assert.equal(s.rate, 1.5); assert.equal(s.index, 3); assert.equal(s.documentId, 'doc-2');
});

import { AudioChunkEngine } from './engines.ts';

/** A stand-in for an <audio> element that behaves like a real one in the way that matters: loading a new source puts the speed back to 1x. */
function fakeAudio() {
  const handlers: Record<string, Array<() => void>> = {};
  const el: Record<string, unknown> = {
    playbackRate: 1, defaultPlaybackRate: 1, currentTime: 0, paused: true, preload: '', preservesPitch: false, volume: 1, src: '',
    addEventListener(n: string, f: () => void, o?: { once?: boolean }) { (handlers[n] ??= []).push(o?.once ? () => { handlers[n] = handlers[n].filter((x) => x !== wrapped); f(); } : f); const wrapped = handlers[n][handlers[n].length - 1]; },
    load() { el.playbackRate = el.defaultPlaybackRate; setTimeout(() => (handlers.loadedmetadata ?? []).slice().forEach((h) => h()), 0); },
    play() { el.paused = false; return Promise.resolve(); }, pause() { el.paused = true; },
  };
  return { el: el as unknown as HTMLAudioElement, raw: el, fire: (n: string) => (handlers[n] ?? []).slice().forEach((h) => h()) };
}

test('the chosen speed survives the start of every new audio part (it used to fall back to 1x)', async () => {
  const f = fakeAudio();
  const eng = new AudioChunkEngine(f.el);
  const items = [0, 1, 2, 3].map((i) => ({ blockId: `b${i}`, sectionId: 's', text: 't', spoken: 't', pauseAfterMs: 0, role: 'narrator' })) as never;
  eng.load(items);
  eng.setChunks([
    { url: 'a.mp3', items: [{ index: 0, startMs: 0 }, { index: 1, startMs: 1000 }], durationMs: 2000 },
    { url: 'b.mp3', items: [{ index: 2, startMs: 0 }, { index: 3, startMs: 1000 }], durationMs: 2000 },
  ]);
  eng.setRate(2);
  eng.play(0);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(f.raw.playbackRate, 2, 'first part plays at 2x');
  f.fire('ended'); // the next part begins
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(f.raw.src, 'b.mp3');
  assert.equal(f.raw.playbackRate, 2, 'second part still plays at 2x');
});
