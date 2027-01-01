import { useSyncExternalStore } from 'react';
import { NARRATION_TRANSLATIONS, charAt, snapToWordStart, verseOffsets } from '@wells/scripture';
import { logListen } from './activity';
import { api, currentSession } from './api';
import { db, getSetting, setSetting } from './db';
import { isConnectionError, narrationCache, partKey, withTimeLimit, type SavedPart } from './narrationCache';
import { getTranslation, loadPassage, setProgress } from './data';
import { canStream, openStream, type Stream } from './stream';
import { passageGapMs } from './playbackTiming';
import { NativePlayer, bindNativePlayerHooks, nativeAudioAvailable } from './native/nativePlayer';

export interface QItem { key: string; title: string; text: string; wellId?: string; wellName?: string; index?: number }
export interface PlayerState {
  queue: QItem[]; index: number; playing: boolean; waiting: boolean; /** goes up by one each time a passage ends */ ended: number; elapsed: number; total: number; progress: number; charPos: number; rate: number;
  silence: boolean; repeat: 'off' | 'one' | 'all'; shuffle: boolean; sleepAt: number | null; voiceless: boolean;
  /** Which voice is reading right now. */
  engine: 'device' | 'natural';
  /** The natural voice is being made. */
  loading: boolean;
  /** Why the natural voice is not being used (signed out, daily time used up...). Empty when all is well. */
  note: string;
}
const wpm = (rate: number) => 2.5 * rate; // words per second at normal speed, a gentle pace for Scripture
const words = (t: string) => Math.max(1, t.trim().split(/\s+/).length);

// ---- the person's voice choices, for everything: passages, wells, the player ----
export interface VoicePrefs { mode: 'natural' | 'device'; style: 'single' | 'dramatized'; voice: string; /** Saved independently for each provider. */ voiceByEngine: Record<string, string>; /** Which voice engine: '' is Kokoro, the standard one. */ engine: string }
let prefs: VoicePrefs = { mode: 'natural', style: 'single', voice: '', voiceByEngine: {}, engine: '' };
const prefSubs = new Set<() => void>();
export const voicePrefs = (): VoicePrefs => prefs;
export const usePrefs = (): VoicePrefs => useSyncExternalStore((f) => { prefSubs.add(f); return () => { prefSubs.delete(f); }; }, voicePrefs);
/** Kept in memory so a tap can start the voice at once: browsers only allow sound to start inside the tap itself. */
export async function loadVoicePrefs(): Promise<void> {
  const [mode, style, voice, rate, engine, savedVoices] = await Promise.all([
    getSetting<string>('voiceMode', 'natural'), getSetting<string>('voiceStyle', 'single'),
    getSetting<string>('voice', ''), getSetting<number>('rate', 0.9),
    getSetting<string>('voiceEngine', ''), getSetting<Record<string, string>>('voiceByEngine', {}),
  ]);
  const selectedEngine = typeof engine === 'string' ? engine : '';
  const voiceByEngine = savedVoices && typeof savedVoices === 'object' ? { ...savedVoices } : {};
  if (typeof voice === 'string' && voice && !voiceByEngine[selectedEngine || 'kokoro']) voiceByEngine[selectedEngine || 'kokoro'] = voice;
  prefs = {
    mode: mode === 'device' ? 'device' : 'natural',
    style: style === 'dramatized' ? 'dramatized' : 'single',
    voice: voiceByEngine[selectedEngine || 'kokoro'] ?? (typeof voice === 'string' ? voice : ''),
    voiceByEngine,
    engine: selectedEngine,
  };
  if (typeof rate === 'number' && rate >= MIN_RATE && rate <= MAX_RATE) player.initRate(rate);
  prefSubs.forEach((f) => f());
}
export async function saveVoicePrefs(p: Partial<VoicePrefs>): Promise<void> {
  const next = { ...prefs, ...p, voiceByEngine: { ...prefs.voiceByEngine, ...(p.voiceByEngine ?? {}) } };
  kokoroOnly = false; // a new choice gets a fresh try
  const targetEngine = p.engine !== undefined ? (p.engine || 'kokoro') : (next.engine || 'kokoro');
  if (p.voice !== undefined) next.voiceByEngine[targetEngine] = p.voice;
  else if (p.engine !== undefined) next.voice = next.voiceByEngine[targetEngine] ?? '';
  prefs = next;
  prefSubs.forEach((f) => f());
  await Promise.all([
    setSetting('voiceMode', prefs.mode), setSetting('voiceStyle', prefs.style),
    setSetting('voice', prefs.voice), setSetting('voiceEngine', prefs.engine),
    setSetting('voiceByEngine', prefs.voiceByEngine),
  ]);
}

/** Set when the chosen voice fails, so the rest of this visit reads with Kokoro instead of the phone. */
let kokoroOnly = false;

// ---- one audio element for every natural-voice part ----
// A phone only lets a page start sound from an element a tap has already unlocked. A new element for each part would work with the screen on
// and then fail at the end of the first part with the screen off, so one element is reused and its source is swapped.
let el: HTMLAudioElement | null = null;
export const sharedAudio = (): HTMLAudioElement => (el ??= new Audio());
const SILENCE = (() => {
  try {
    const n = 1600, b = new Uint8Array(44 + n * 2), v = new DataView(b.buffer);
    const s = (o: number, t: string) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
    s(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); s(8, 'WAVE'); s(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, 8000, true); v.setUint32(28, 16000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); s(36, 'data'); v.setUint32(40, n * 2, true);
    return `data:audio/wav;base64,${btoa(String.fromCharCode(...b))}`;
  } catch { return ''; }
})();
let unlocked = false;
/** Called inside the tap: plays a moment of silence so the element may play the real audio after the network has answered. */
export function unlockAudio() {
  if (unlocked || !SILENCE) return;
  const a = sharedAudio();
  try { a.src = SILENCE; void a.play().then(() => { unlocked = true; if (a.src === SILENCE) a.pause(); }).catch(() => {}); } catch { /* no audio here */ }
}

interface NPart { chunkIndex: number; chunkCount: number; durationMs: number; versePauseMs?: number; url?: string; audioUrl?: string; recorded?: boolean; source?: 'recorded' | 'live_tts'; requestMs?: number; downloadMs?: number; verses: Array<{ n: number; startMs: number }> }
interface Nat { my: number; key: string; trId: string; style: 'single' | 'dramatized'; voice: string; engine: string; text: string; verses: Array<{ n: number; text: string }>; offsets: Map<number, { start: number; len: number }> | null; parts: Map<number, Promise<NPart>>; known: number[]; count: number; i: number; part: NPart | null; blobUrls?: string[] }

/**
 * Passages that are ready or being made, so the next passage of a well is waiting before the last one ends.
 * A few are kept (each part is under a megabyte), newest last; the oldest are dropped.
 */
const prepared = new Map<string, Promise<Nat>>();
const PREPARED_MAX = 8;
/** How many parts are fetched ahead of the one playing, running on into the next passages. */
const BUFFER_PARTS = 5;
const NARRATE_LIMIT_MS = 45_000, DOWNLOAD_LIMIT_MS = 120_000;
const saved = narrationCache(db.audio);

/** A short sentence for each reason the natural voice could not be used. The reading carries on in the phone's own voice. */
function whyNot(e: unknown): string {
  const code = (e as { code?: string })?.code, status = (e as { status?: number })?.status;
  if (code === 'offline') return 'You are offline and this passage\u2019s audio is not saved yet, so this phone\u2019s voice is reading.';
  if (code === 'signed_out') return 'Sign in to use the natural voice. Reading with this phone’s voice for now.';
  if (code === 'limit_reached' || status === 429) return 'Today’s free natural voice time is used up, so this phone’s voice is reading. It resets tomorrow, and Plus has much more.';
  if (code === 'not_narratable') return 'Natural voices read the World English Bible, King James Version and American Standard Version. Reading with this phone’s voice.';
  if (status === 503) return 'The natural voice is not available right now. Reading with this phone’s voice.';
  return 'The natural voice could not be reached. Reading with this phone’s voice.';
}
const fail = (code: string, message = code) => Object.assign(new Error(message), { code });

/** The slowest and fastest listening speed. A chosen speed is kept exactly (it used to be limited to 1.3x). */
export const MIN_RATE = 0.5, MAX_RATE = 2;
export const SPEEDS = [0.8, 0.9, 1, 1.25, 1.5, 1.75, 2];


class Player {
  s: PlayerState = { queue: [], index: 0, playing: false, waiting: false, ended: 0, elapsed: 0, total: 0, progress: 0, charPos: 0, rate: 0.9, silence: false, repeat: 'off', shuffle: false, sleepAt: null, voiceless: false, engine: 'device', loading: false, note: '' };
  private subs = new Set<() => void>(); private timer: ReturnType<typeof setInterval> | null = null; private gap: ReturnType<typeof setTimeout> | null = null;
  private upNext: { it: QItem; n: Nat; part: NPart; voice: string } | null = null;
  private resumeAt: { key: string; trId: string; i: number; t: number } | null = null;
  private voiceKey() { return `${kokoroOnly}|${prefs.engine}|${prefs.voice}|${prefs.style}`; }
  private stream: Stream | null = null;
  /** Where the current part starts inside whatever is playing. Zero unless parts are joined in one stream. */
  private get base() { return this.stream?.starts[this.nat?.i ?? 0] ?? 0; }
  /** In a joined stream, notices that the voice has moved into the next part. */
  private async follow() {
    const s = this.stream, n = this.nat;
    if (!s || !n || !el) return;
    const next = s.starts[n.i + 1];
    if (next === undefined || el.currentTime < next) return;
    const i = n.i + 1, part = await this.fetchPart(n, i);
    if (this.stream !== s || n.i !== i - 1) return;
    n.i = i; n.part = part; n.known[i] = part.durationMs;
    this.lookahead(this.token);
  }
  private buffering = false; private bufferAgain = false; private pendingSec = 0; private startChar = 0; private token = 0; private sinceFlush = 0; private lastBoundary = 0; private nat: Nat | null = null; private resumeAdvance = false; private lastTick = 0;
  subscribe = (f: () => void) => { this.subs.add(f); return () => { this.subs.delete(f); }; };
  get = () => this.s;
  private set(p: Partial<PlayerState>) { this.s = { ...this.s, ...p }; this.subs.forEach((f) => f()); }
  get item(): QItem | undefined { return this.s.queue[this.s.index]; }
  initRate(r: number) { if (!this.s.playing) this.set({ rate: r }); }

  /** Where the voice is in the text, as a number you can read every frame. The wave moves with it. */
  getCharPos = (): number => {
    if (this.s.engine === 'natural' && this.nat?.part && el && !el.paused) return this.natPos()?.charFloat ?? this.s.charPos;
    return this.s.charPos;
  };
  /** 0 to 1 "how much sound right now". It follows the words: browsers do not let a page read the real audio of a voice. */
  getLevel = (): number => {
    if (!this.s.playing || this.s.waiting || this.s.loading) return 0;
    if (this.s.engine === 'natural') { if (!el || el.paused) return 0; const t = el.currentTime * 3.4; const r = (((Math.sin(Math.floor(t) * 12.9898) * 43758.5453) % 1) + 1) % 1; return 0.3 + 0.7 * (0.35 + 0.65 * r) * (0.55 + 0.45 * Math.sin((t % 1) * Math.PI)); }
    return 0.3 + 0.7 * Math.exp(-(performance.now() - this.lastBoundary) / 140);
  };

  play(queue: QItem[], index = 0) { this.stopAll(); this.set({ queue, index, elapsed: 0, charPos: 0, progress: 0, note: '' }); this.start(0); }

  /** Extend a live queue after its first passage has started immediately from the user's tap. */
  append(queue: QItem[], expectedFirstKey?: string) {
    if (!queue.length || (expectedFirstKey && this.s.queue[0]?.key !== expectedFirstKey)) return;
    // The same passage may intentionally belong to two different Wells in one listening session.
    const identity = (item: QItem) => `${item.wellId ?? ''}|${item.key}`;
    const known = new Set(this.s.queue.map(identity));
    const additions = queue.filter((item) => !known.has(identity(item)));
    if (!additions.length) return;
    const finished = !this.s.playing && !this.s.waiting && !this.resumeAdvance &&
      this.s.progress >= 1 && this.s.index >= this.s.queue.length - 1;
    const nextIndex = this.s.queue.length;
    this.set({ queue: [...this.s.queue, ...additions] });
    // A passage can finish while the rest of a Well is still loading. Start the first newly arrived passage rather than leaving playback stopped.
    if (finished) {
      this.set({ index: nextIndex, elapsed: 0, progress: 0, charPos: 0 });
      this.start(0);
    } else if (this.s.playing && this.s.engine === 'natural') this.lookahead(this.token);
  }

  /** Adds a whole Well to the end of the current listening session. */
  enqueue(queue: QItem[]) {
    if (!queue.length) return;
    if (!this.s.queue.length) { this.play(queue); return; }
    this.append(queue);
  }

  /** Reorder complete Well groups without interrupting the passage currently being read. */
  moveWellGroup(sourceId: string, targetId: string) {
    if (!sourceId || !targetId || sourceId === targetId) return;
    const groupId = (item: QItem) => item.wellId ? `well:${item.wellId}` : `passage:${item.key}`;
    // Keep the current Well anchored once playback has begun. Before playback,
    // every Well can move, including the first one in the playlist.
    const keepCurrent = this.s.playing || this.s.waiting || this.s.loading || this.s.elapsed > 0 || this.s.progress > 0;
    const past = keepCurrent ? this.s.queue.slice(0, this.s.index) : [];
    const upcoming = keepCurrent ? this.s.queue.slice(this.s.index) : this.s.queue;
    const groups = new Map<string, QItem[]>();
    const order: string[] = [];
    for (const item of upcoming) {
      const id = groupId(item);
      if (!groups.has(id)) { groups.set(id, []); order.push(id); }
      groups.get(id)!.push(item);
    }
    const activeId = keepCurrent && upcoming[0] ? groupId(upcoming[0]) : '';
    if (sourceId === activeId) return;
    const from = order.indexOf(sourceId), to = order.indexOf(targetId);
    if (from < 0 || to < 0 || from === to) return;
    const [moving] = order.splice(from, 1);
    // Drop on the active Well means "put immediately after now playing".
    // For every other target, use its original index so dragging down as well
    // as up produces the expected next-to-play order.
    const insertAt = targetId === activeId ? 1 : to;
    order.splice(insertAt, 0, moving);
    const queue = [...past, ...order.flatMap((id) => groups.get(id) ?? [])];
    this.set({ queue, index: past.length, shuffle: false });
    if (this.s.playing && this.s.engine === 'natural') this.lookahead(this.token);
  }

  /** Remove an upcoming Well from the listening queue. The active Well stays anchored so playback is never interrupted. */
  removeWellGroup(removeId: string) {
    if (!removeId) return;
    const groupId = (item: QItem) => item.wellId ? `well:${item.wellId}` : `passage:${item.key}`;
    const activeId = this.s.queue[this.s.index] ? groupId(this.s.queue[this.s.index]) : '';
    if (removeId === activeId) return;
    const past = this.s.queue.slice(0, this.s.index);
    const upcoming = this.s.queue.slice(this.s.index);
    const kept = upcoming.filter((item) => groupId(item) !== removeId);
    if (kept.length === upcoming.length) return;
    this.set({ queue: [...past, ...kept], index: past.length });
    if (this.s.playing && this.s.engine === 'natural') this.lookahead(this.token);
  }

  // ---- starting a passage: the natural voice when chosen and possible, otherwise the phone's own ----
  private start(fromChar: number) {
    const it = this.item; if (!it) return; const my = ++this.token; this.startChar = fromChar; this.resumeAdvance = false;
    const total = words(it.text) / wpm(this.s.rate); const frac = fromChar / Math.max(1, it.text.length);
    const natural = prefs.mode === 'natural';
    this.set({ playing: true, waiting: false, total, elapsed: total * frac, charPos: fromChar, progress: frac, engine: natural ? 'natural' : 'device', loading: natural, note: natural ? this.s.note : '' });
    if (!natural) { this.startDevice(it, fromChar, my); return; }
    unlockAudio(); // inside the tap
    void this.startNatural(it, my, fromChar).catch((e) => {
      if (my !== this.token) return;
      if (this.held(e)) return;
      if (this.tryKokoro(e, fromChar)) return;
      el?.pause(); this.nat = null; this.stream?.close(); this.stream = null;
      this.set({ engine: 'device', loading: false, note: whyNot(e) });
      this.startDevice(it, 0, my);
    });
  }
  /** The phone refused to start sound (usually with the screen off): keep the voice and place, and wait for a tap. */
  private held(e: unknown): boolean {
    const name = (e as { name?: string })?.name;
    if (name !== 'NotAllowedError' && name !== 'AbortError') return false;
    if (this.timer) clearInterval(this.timer);
    this.set({ playing: false, loading: false, waiting: false, note: 'Tap play to continue.' });
    return true;
  }
  private tryKokoro(e: unknown, fromChar: number): boolean {
    const code = (e as { code?: string })?.code;
    // A lost connection says nothing about the chosen voice, whose saved parts must keep playing.
    if (kokoroOnly || !prefs.engine || isConnectionError(e) || code === 'signed_out' || code === 'not_narratable' || code === 'audio') return false;
    kokoroOnly = true; prepared.clear(); el?.pause(); this.nat = null; this.stream?.close(); this.stream = null;
    this.start(fromChar);
    return true;
  }
  private startDevice(it: QItem, fromChar: number, my: number) {
    void api.apiPost('/v1/tapestry/playback-diagnostics', { source: 'device_voice', reason: 'device_fallback' }).catch(() => {});
    const synth = typeof speechSynthesis !== 'undefined' ? speechSynthesis : null;
    if (synth && typeof SpeechSynthesisUtterance !== 'undefined') {
      synth.cancel(); const u = new SpeechSynthesisUtterance(it.text.slice(fromChar)); u.rate = this.s.rate; u.lang = 'en-US';
      const v = synth.getVoices().find((x) => /en[-_]US/i.test(x.lang) && /natural|google|samantha|aria|jenny/i.test(x.name)) ?? synth.getVoices().find((x) => /^en/i.test(x.lang)); if (v) u.voice = v;
      u.onboundary = (e) => { if (my === this.token) { const c = fromChar + e.charIndex; this.lastBoundary = performance.now(); this.set({ charPos: c, progress: c / it.text.length }); } };
      u.onend = () => { if (my === this.token) this.finished(); }; u.onerror = () => { if (my === this.token) this.set({ voiceless: true }); };
      synth.speak(u); this.set({ voiceless: false });
    } else this.set({ voiceless: true });
    this.tick(my);
  }

  // ---- the natural voice ----
  /** Where each verse sits in the text (so the highlight follows the voice word by word) and a place to keep the audio parts as they arrive. */
  /** The passage in the translation chosen now. A queued passage keeps the words it was added with, so they are refreshed here. */
  private async current(it: QItem): Promise<{ it: QItem; trId: string }> {
    const trId = await getTranslation();
    const ps = await loadPassage(it.key, trId).catch(() => null);
    if (!ps || ps.text === it.text) return { it, trId };
    const next = { ...it, title: ps.title, text: ps.text };
    this.set({ queue: this.s.queue.map((x) => (x === it ? next : x)) });
    return { it: next, trId };
  }
  private prepare(it: QItem, trId: string): Promise<Nat> {
    const key = `${trId}|${it.key}|${prefs.style}|${kokoroOnly ? '' : prefs.engine}|${kokoroOnly ? '' : prefs.voice}|${it.text.length}`;
    let p = prepared.get(key);
    if (!p) {
      p = this.build(it, trId);
      prepared.set(key, p);
      p.catch(() => prepared.delete(key));
      while (prepared.size > PREPARED_MAX) { const old = prepared.keys().next().value as string; void prepared.get(old)?.then((n) => n.blobUrls?.forEach((u) => URL.revokeObjectURL(u))).catch(() => {}); prepared.delete(old); }
    }
    return p;
  }
  private async build(it: QItem, trId: string): Promise<Nat> {
        if (!NARRATION_TRANSLATIONS.includes(trId)) throw fail('not_narratable');
        // loadPassage checks IndexedDB first; this repeat lookup normally stays local and supplies verse-to-text offsets.
        const ps = await loadPassage(it.key, trId).catch(() => null);
        const hasLocalText = !!ps && ps.text === it.text;
        const offsets = hasLocalText ? verseOffsets(ps!.verses) : null;
        const verses = hasLocalText ? ps!.verses.map((v) => ({ n: v.n, text: v.text })) : [];
        return { my: 0, key: it.key, trId, style: prefs.engine && !kokoroOnly ? 'single' : prefs.style, voice: kokoroOnly ? '' : prefs.voice, engine: kokoroOnly ? '' : prefs.engine, text: it.text, verses, offsets, parts: new Map(), known: [], count: 1, i: 0, part: null } as Nat;
  }
  private async startNatural(queued: QItem, my: number, fromChar = 0) {
    // No sign-in check here: saved audio must start with no network. fetchRow() checks before asking the server.
    const { it, trId } = await this.current(queued);
    const n = await this.prepare(it, trId);
    if (my !== this.token) return;
    n.my = my; n.i = 0; n.part = null; this.nat = n;
    const r = fromChar > 0 && this.resumeAt?.key === it.key && this.resumeAt.trId === trId ? this.resumeAt : null;
    this.resumeAt = null;
    await this.playPart(r?.i ?? 0, my, r?.t);
  }
  /** A part from this device, or from the server and then kept on this device. */
  private async fetchRow(n: Nat, i: number): Promise<{ row: Omit<SavedPart, 'savedAt' | 'bytes'>; requestMs: number; downloadMs: number }> {
    const local = await saved.get(partKey(n, i));
    if (local) return { row: local, requestMs: 0, downloadMs: 0 };
    if (typeof navigator !== 'undefined' && !navigator.onLine) throw fail('offline');
    if (!api.apiUrl || !(await withTimeLimit(() => currentSession(), 15_000)).session) throw fail('signed_out');
    const ask = (mode: string) => withTimeLimit((signal) => api.apiPost<NPart>('/v1/tapestry/narrate', { ref: n.key, translation: n.trId, chunk: i, mode, voice: n.voice || undefined, provider: n.engine || undefined, verses: n.verses.length ? n.verses : undefined }, { signal }), NARRATE_LIMIT_MS);
    const requestedAt = performance.now();
    const part = await ask(n.style).catch((e) => { if (n.style === 'dramatized' && (e as { code?: string }).code === 'upgrade_required') { n.style = 'single'; return ask('single'); } throw e; });
    const startedAt = performance.now();
    const blob = await withTimeLimit(async (signal) => {
      if (part.audioUrl) return api.apiDownload(part.audioUrl, { signal });
      if (!part.url) throw fail('audio', 'The audio file could not be prepared.');
      const r = await fetch(part.url, { signal }); if (!r.ok) throw new Error('Audio download failed.'); return r.blob();
    }, DOWNLOAD_LIMIT_MS);
    const row = { key: partKey(n, i), blob, durationMs: part.durationMs, chunkCount: part.chunkCount, verses: part.verses, recorded: !!part.recorded || part.source === 'recorded', kept: false };
    await saved.put(row); // a full phone only means it is fetched again next time
    return { row, requestMs: Math.round(startedAt - requestedAt), downloadMs: Math.round(performance.now() - startedAt) };
  }
  private fetchPart(n: Nat, i: number): Promise<NPart> {
    let p = n.parts.get(i);
    if (!p) {
      p = this.fetchRow(n, i).then(({ row, requestMs, downloadMs }) => {
        const url = URL.createObjectURL(row.blob); (n.blobUrls ??= []).push(url);
        return { chunkIndex: i, chunkCount: row.chunkCount, durationMs: row.durationMs, verses: row.verses, recorded: row.recorded, url, requestMs, downloadMs };
      });
      n.parts.set(i, p); p.catch(() => { n.parts.delete(i); });
    }
    return p;
  }
  /** Saves the audio of these passages, in the chosen voice, to play with no network. */
  async saveOffline(items: QItem[], onProgress: (done: number, total: number) => void): Promise<void> {
    void navigator.storage?.persist?.().catch(() => {}); // ask the phone not to clear it when space runs low
    for (let k = 0; k < items.length; k++) {
      onProgress(k, items.length);
      const now = await this.current(items[k]);
      const n = await this.build(now.it, now.trId);
      for (let i = 0, count = 1; i < count; i++) {
        const { row } = await this.fetchRow(n, i);
        count = row.chunkCount;
        if (!(await saved.keep(partKey(n, i)))) throw fail('storage', 'There is not enough space on this phone to save the audio.');
      }
    }
    onProgress(items.length, items.length);
  }
  /**
   * Keeps several parts ready ahead of the listener: the rest of this passage first, then the next ones. One request at a time, so the
   * server is never asked for a lot at once. Everything fetched is kept on the device.
   */
  private lookahead(my: number) {
    if (this.buffering) { this.bufferAgain = true; return; }
    this.buffering = true;
    void this.fill(my).catch(() => { /* the real start will report any problem */ }).finally(() => {
      this.buffering = false;
      if (this.bufferAgain) { this.bufferAgain = false; if (this.s.playing) this.lookahead(this.token); }
    });
  }
  private async fill(my: number) {
    const stale = () => my !== this.token || !this.s.playing;
    const { queue, index, repeat, shuffle } = this.s, n = this.nat;
    let ready = 0;
    if (n) for (let i = n.i + 1; i < n.count && ready < BUFFER_PARTS; i++, ready++) { if (stale()) return; await this.fetchPart(n, i); }
    if (shuffle || repeat === 'one') return;
    for (let d = 1; d < queue.length && ready < BUFFER_PARTS; d++) {
      const it = index + d < queue.length ? queue[index + d] : repeat === 'all' ? queue[(index + d) % queue.length] : undefined;
      if (!it || stale()) break;
      const now = await this.current(it);
      const next = await this.prepare(now.it, now.trId);
      for (let i = 0, count = 1; i < count && ready < BUFFER_PARTS; i++, ready++) { if (stale()) return; const part = await this.fetchPart(next, i); count = part.chunkCount;
        // Held ready so the next passage can start the instant this one ends.
        if (d === 1 && i === 0) this.upNext = { it: now.it, n: next, part, voice: this.voiceKey() };
      }
    }
    await saved.trim();
  }
  private async playPart(i: number, my: number, at = 0) {
    const n = this.nat; if (!n) return;
    this.set({ loading: true });
    const part = await this.fetchPart(n, i);
    if (my !== this.token || this.nat !== n) return;
    await this.begin(n, i, part, my, at);
  }
  /** Everything up to play() runs at once, so it can be called straight from the previous audio's end. */
  private async begin(n: Nat, i: number, part: NPart, my: number, at = 0) {
    if (!part.url) throw fail('audio', 'The audio file could not be prepared.');
    n.i = i; n.part = part; n.count = part.chunkCount; n.known[i] = part.durationMs;
    const a = sharedAudio(); a.onended = null; a.onerror = null;
    const audioStartAt = performance.now();
    // A browser puts the speed back to its default every time a new source loads, so the chosen speed is written as the default too,
    // and again once the part is ready. Without this a speed above 1x fell back to 1x at the start of each part.
    const rate = this.s.rate;
    this.stream?.close(); this.stream = null;
    if (canStream() && i + 1 < n.count) {
      this.stream = openStream(i, n.count, async (k) => (await this.fetchPart(n, k)).url!, (e) => {
        // A later part failed: let the listener hear what is already loaded before dealing with it.
        if (a.currentTime > 0 && !a.paused) a.onended = () => this.natFailed(e, my); else this.natFailed(e, my);
      });
    }
    a.defaultPlaybackRate = rate; a.src = this.stream?.url ?? part.url; a.playbackRate = rate;
    a.addEventListener('loadedmetadata', () => { a.playbackRate = this.s.rate; if (at > 0) a.currentTime = at; }, { once: true });
    (a as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch = true;
    const joined = !!this.stream;
    a.onended = () => { if (my !== this.token) return; if (!joined && i + 1 < n.count) void this.playPart(i + 1, my).catch((e) => this.natFailed(e, my)); else this.finished(); };
    a.onerror = () => this.natFailed(fail('audio'), my);
    await a.play();
    if (my !== this.token) return;
    this.set({ playing: true, loading: false, engine: 'natural', note: '' });
    void api.apiPost('/v1/tapestry/playback-diagnostics', { source: part.recorded || part.source === 'recorded' ? 'recorded' : 'live_tts', requestMs: part.requestMs, downloadMs: part.downloadMs, startMs: Math.round(performance.now() - audioStartAt) }).catch(() => {});
    this.tickNatural(my);
    this.lookahead(my); // get what follows ready while this part plays
  }
  private natFailed(e: unknown, my: number) {
    if (my !== this.token) return;
    const it = this.item; if (!it) return;
    const at = this.nat?.part ? this.natPos()?.charPos ?? 0 : 0;
    if (this.held(e)) return;
    if (this.tryKokoro(e, at)) return;
    el?.pause(); this.nat = null; this.stream?.close(); this.stream = null;
    this.set({ engine: 'device', loading: false, note: whyNot(e) });
    this.startDevice(it, at, my);
  }
  /** Where the natural voice is: seconds, and the place in the text. Verses give exact times; inside a verse the place is spread over its words. */
  private natPos(): { elapsed: number; total: number; charPos: number; charFloat: number } | null {
    const n = this.nat; if (!n?.part || !el) return null;
    void this.follow().catch(() => {});
    const t = Math.max(0, el.currentTime - this.base) * 1000;
    let before = 0, sum = 0, cnt = 0;
    n.known.forEach((d, i) => { if (d > 0) { sum += d; cnt++; if (i < n.i) before += d; } });
    const total = sum + (n.count - cnt) * (cnt ? sum / cnt : 0);
    const charFloat = charAt(t, n.part, n.offsets, n.text.length, (before + t) / Math.max(1, total));
    const c = snapToWordStart(n.text, charFloat);
    return { elapsed: (before + t) / 1000, total: total / 1000, charPos: c, charFloat };
  }
  private tickNatural(my: number) {
    if (this.timer) clearInterval(this.timer);
    this.lastTick = performance.now();
    this.timer = setInterval(() => {
      if (my !== this.token || !this.s.playing) return;
      const now = performance.now(), dt = (now - this.lastTick) / 1000; this.lastTick = now;
      if (!el || el.paused || this.s.loading) return;
      this.pendingSec += dt; this.sinceFlush += dt;
      const p = this.natPos(); if (p) this.set({ elapsed: p.elapsed, total: p.total, charPos: p.charPos, progress: Math.min(1, p.charPos / Math.max(1, this.nat?.text.length ?? 1)) });
      this.checkSleep(); if (this.sinceFlush >= 30) this.flushListen();
    }, 120);
  }

  private tick(my: number) {
    if (this.timer) clearInterval(this.timer);
    this.timer = setInterval(() => {
      if (my !== this.token || !this.s.playing) return;
      this.pendingSec += 0.25; this.sinceFlush += 0.25;
      const e = this.s.elapsed + 0.25; const p = this.s.voiceless ? Math.min(1, e / this.s.total) : this.s.progress;
      this.set({ elapsed: e, progress: p, charPos: this.s.voiceless ? Math.round(p * (this.item?.text.length ?? 0)) : this.s.charPos });
      if (this.s.voiceless && p >= 1) this.finished();
      this.checkSleep(); if (this.sinceFlush >= 30) this.flushListen();
    }, 250);
  }
  private checkSleep() { if (this.s.sleepAt && Date.now() >= this.s.sleepAt) this.pause(true); }
  private flushListen() { const s = Math.floor(this.pendingSec); if (s >= 1) { void logListen(s, this.item?.wellName); this.pendingSec -= s; } this.sinceFlush = 0; }
  private finished() {
    if (this.timer) clearInterval(this.timer); this.flushListen(); const it = this.item;
    if (it?.wellId && it.index !== undefined) void setProgress(it.wellId, it.index + 1);
    const nx = this.upNext; this.upNext = null;
    const { queue, index, repeat, shuffle, silence, sleepAt } = this.s;
    if (this.s.engine === 'natural' && !silence && !shuffle && repeat !== 'one' && !(sleepAt && Date.now() >= sleepAt) && nx && nx.it === queue[index + 1] && nx.voice === this.voiceKey() && nx.part.url) {
      const my = ++this.token; nx.n.my = my; this.nat = nx.n; this.startChar = 0; this.resumeAdvance = false;
      this.set({ index: index + 1, ended: this.s.ended + 1, elapsed: 0, progress: 0, charPos: 0, waiting: false });
      void this.begin(nx.n, 0, nx.part, my)
        .then(async () => { if ((await getTranslation()) !== nx.n.trId && my === this.token) this.start(0); })
        .catch((e) => this.natFailed(e, my));
      return;
    }
    this.nat = null; this.stream?.close(); this.stream = null;
    if (!silence) { this.set({ ended: this.s.ended + 1 }); this.advance(1, true); return; }
    el?.pause();
    const gapMs = passageGapMs(this.s.silence); // a brief breath, not a long loading-like pause
    this.set({ waiting: true, loading: false, ended: this.s.ended + 1 }); // (this used to sit inside the comment above, so the quiet was never marked)
    this.gap = setTimeout(() => this.advance(1, true), gapMs);
  }
  private advance(dir: 1 | -1, auto = false) {
    const { queue, index, repeat, shuffle } = this.s; let next = index + dir;
    if (auto && repeat === 'one') next = index; else if (shuffle && auto) next = Math.floor(Math.random() * queue.length);
    if (next >= queue.length) { if (repeat === 'all') next = 0; else { this.set({ playing: false, waiting: false, loading: false, progress: 1 }); return; } }
    if (next < 0) next = 0;
    this.set({ index: next, elapsed: 0 }); this.start(0);
  }
  private stopAll() { this.token++; if (this.timer) clearInterval(this.timer); if (this.gap) clearTimeout(this.gap); if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel(); el?.pause(); this.nat = null; this.stream?.close(); this.stream = null; this.flushListen(); }

  /** Pause keeps the place. The natural voice is paused where it is; the phone's own voice is stopped and restarted from the same word. */
  pause(force = false) {
    if (!this.s.playing && !force) return;
    const natural = this.s.engine === 'natural' && !!this.nat?.part;
    if (this.timer) clearInterval(this.timer); if (this.gap) clearTimeout(this.gap);
    this.resumeAdvance = this.s.waiting;
    if (natural && this.nat && el) this.resumeAt = { key: this.item?.key ?? '', trId: this.nat.trId, i: this.nat.i, t: Math.max(0, el.currentTime - this.base) };
    if (natural) el?.pause(); else { this.token++; if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel(); }
    this.flushListen(); this.set({ playing: false, waiting: false, loading: false, sleepAt: force ? null : this.s.sleepAt }); this.startChar = this.s.charPos;
  }
  /** After the quiet beat was held (paused while waiting), carries on to the next passage. Does nothing if there is nothing waiting. */
  continueAfterBeat() { if (this.resumeAdvance) { this.resumeAdvance = false; this.advance(1); } }
  toggle() {
    if (this.s.playing) { this.pause(); return; }
    if (!this.item) return;
    if (this.resumeAdvance) { this.resumeAdvance = false; this.advance(1); return; }
    if (this.s.engine === 'natural' && this.nat?.part && el && el.src && el.paused) {
      const n = this.nat, a = el;
      void getTranslation().then((trId) => {
        if (trId !== n.trId) { this.start(0); return; } // a new translation was chosen while paused
        return a.play().then(() => { this.set({ playing: true, note: '' }); this.tickNatural(n.my); });
      }).catch(() => this.start(this.startChar));
      return;
    }
    this.start(this.s.progress >= 1 ? 0 : this.startChar);
  }
  next() { this.stopAll(); this.advance(1); } prev() { this.stopAll(); if (this.s.elapsed > 3) this.start(0); else this.advance(-1); }

  /** Seek by seconds inside the current passage. */
  skip(sec: number) {
    const it = this.item; if (!it) return;
    if (this.s.engine === 'natural' && this.nat?.part && el) {
      const n = this.nat, t = el.currentTime - this.base + sec;
      if (t < 0 && n.i > 0) { const my = ++this.token; void this.playPart(n.i - 1, my).catch((e) => this.natFailed(e, my)); return; }
      el.currentTime = this.base + Math.max(0, Math.min(Number.isFinite(el.duration) ? el.duration - this.base : t, t)); // past the end moves on to the next part
      const p = this.natPos(); if (p) this.set({ elapsed: p.elapsed, charPos: p.charPos, progress: p.charPos / Math.max(1, it.text.length) });
      return;
    }
    this.token++; if (this.gap) clearTimeout(this.gap); const frac = Math.max(0, Math.min(0.98, (this.s.elapsed + sec) / Math.max(1, this.s.total))); let c = Math.round(frac * it.text.length); while (c > 0 && it.text[c - 1] !== ' ') c--; this.start(c);
  }
  replaySentence() {
    const it = this.item; if (!it) return;
    if (this.s.engine === 'natural' && this.nat?.part && el) {
      const vs = this.nat.part.verses, t = (el.currentTime - this.base) * 1000; let k = 0; for (let i = 0; i < vs.length; i++) if (vs[i].startMs <= t) k = i;
      if (t - vs[k].startMs < 1500 && k > 0) k -= 1;
      el.currentTime = this.base + vs[k].startMs / 1000; return;
    }
    const upto = it.text.slice(0, this.s.charPos); const c = Math.max(0, Math.max(upto.lastIndexOf('. ', upto.length - 3), upto.lastIndexOf('? '), upto.lastIndexOf('! ')) + 2); this.token++; this.start(c);
  }
  setRate(r: number) {
    r = Math.min(MAX_RATE, Math.max(MIN_RATE, Math.round(r * 100) / 100));
    this.set({ rate: r }); void setSetting('rate', r);
    if (el) el.defaultPlaybackRate = r;
    if (this.s.engine === 'natural' && el && this.nat?.part) { el.playbackRate = r; return; } // the voice changes speed at once, without restarting
    if (this.s.playing) { this.token++; this.start(this.s.charPos); }
  }
  /** A number of minutes, or null to switch it off. */
  setSleep(min: number | null) { this.set({ sleepAt: min ? Date.now() + min * 60_000 : null }); }
  setMode(p: Partial<Pick<PlayerState, 'silence' | 'repeat' | 'shuffle'>>) { this.set(p); }
  stop() { this.stopAll(); this.set({ queue: [], index: 0, playing: false, waiting: false, loading: false, progress: 0, elapsed: 0, note: '' }); }
}
/**
 * The shared player: the SAME app-level API either way (docs/android-spike-wellgems/MEDIA3-DESIGN.md).
 * Inside the WellGems Android shell playback runs through the native Media3 session service
 * (window.Capacitor.Plugins.WellGemsAudio); the plain web build keeps the browser engines.
 * Selection is zero-dependency: it only reads window.Capacitor, which the shell injects
 * into the WebView. The native controller reads the voice choices and speed
 * limits through these hooks rather than importing this module back.
 */
bindNativePlayerHooks({ voicePrefs, MIN_RATE, MAX_RATE });
function createPlayer(): Player | NativePlayer {
  return nativeAudioAvailable() ? new NativePlayer() : new Player();
}
export const player = createPlayer();
/** The player surface every screen uses, whichever engine is running it. */
export type WellGemsPlayer = typeof player;
export const usePlayer = () => useSyncExternalStore(player.subscribe, player.get);
void loadVoicePrefs().catch(() => {});
