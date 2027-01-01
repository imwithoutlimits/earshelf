import { addPluginListener, plugin, type NativePluginProxy } from './capacitor.ts';
import { charAt, snapToWordStart, verseOffsets, NARRATION_TRANSLATIONS } from '@wells/scripture';
import type { PlayerState, QItem, VoicePrefs } from '../audio.ts';
import { passageGapMs } from '../playbackTiming.ts';
import { isConnectionError, narrationCache, partKey, withTimeLimit, type SavedPart } from '../narrationCache.ts';

/**
 * The native side of the unified media session (WellGems Android spike).
 *
 * NativePlayer implements the SAME public player API the screens already use
 * (the Player surface in apps/tapestry/src/audio.ts): audio.ts picks this
 * controller inside the WellGems shell and keeps the browser player on the
 * plain web build. Queue logic (wells, repeat, shuffle, the quiet beat between
 * passages, the sleep timer) and the narration pipeline (the same Worker call,
 * the same auth, the same IndexedDB cache as the web player) stay in the web
 * layer; the Android MediaSessionService owns the actual audio, the lock-screen
 * card, the media notification and audio focus. Zero npm dependencies: the
 * bridge is `window.Capacitor`, which only exists inside the shell.
 *
 * Bridge contract: android/.../audio/WellGemsAudioPlugin.java (methods) and
 * audio/PlaybackService.java ("playbackEvent" events). Design notes and known
 * simplifications: docs/android-spike-wellgems/MEDIA3-DESIGN.md.
 */

const PLUGIN_NAME = 'WellGemsAudio';
const wpm = (rate: number) => 2.5 * rate; // words per second at normal speed, the web player's gentle pace
const words = (t: string) => Math.max(1, t.trim().split(/\s+/).length);
const NARRATE_LIMIT_MS = 45_000, DOWNLOAD_LIMIT_MS = 120_000;
/** How many parts are fetched ahead of the one playing, so the session can join them without a seam. */
const BUFFER_PARTS = 5;

/**
 * What the controller needs from audio.ts: the person's voice choices and the
 * speed limits. audio.ts binds them right after import. This file must not
 * import audio.ts at runtime — audio.ts imports this file for the player
 * selector, and the node:test suite imports it without a browser.
 */
export interface NativePlayerHooks { voicePrefs(): VoicePrefs; MIN_RATE: number; MAX_RATE: number }
const defaultHooks: NativePlayerHooks = {
  voicePrefs: () => ({ mode: 'device', style: 'single', voice: '', voiceByEngine: {}, engine: '' }),
  MIN_RATE: 0.5,
  MAX_RATE: 2,
};
let hooks: NativePlayerHooks = defaultHooks;
export function bindNativePlayerHooks(next: NativePlayerHooks): void { hooks = next; }

/** Events the MediaSessionService pushes to the WebView over "playbackEvent". */
export interface NativePlaybackEvent {
  type: 'state' | 'position' | 'boundary' | 'gap' | 'ended' | 'error' | 'queueNext' | 'queuePrevious';
  state?: 'loaded' | 'playing' | 'paused' | 'stopped';
  engine?: 'natural' | 'device' | '';
  partIndex?: number;
  /** Natural voice: ms into the part. Device voice: estimated ms into the passage. */
  positionMs?: number;
  durationMs?: number;
  elapsedMs?: number;
  totalMs?: number;
  /** Device voice: the character the voice has reached. */
  charPos?: number;
  message?: string;
}

export interface NPart { chunkIndex: number; chunkCount: number; durationMs: number; verses: Array<{ n: number; startMs: number }>; recorded: boolean; requestMs: number; downloadMs: number; blob: Blob }
/** What /v1/tapestry/narrate returns: timing plus where the audio is. */
export interface NarrateResponse { durationMs: number; chunkCount: number; verses: Array<{ n: number; startMs: number }>; recorded?: boolean; source?: string; url?: string; audioUrl?: string }
export interface Nat {
  my: number; key: string; trId: string; style: 'single' | 'dramatized'; voice: string; engine: string; text: string;
  verses: Array<{ n: number; text: string }>; offsets: Map<number, { start: number; len: number }> | null;
  parts: Map<number, Promise<NPart>>; resolved: Map<number, NPart>; known: number[]; count: number; i: number; part: NPart | null;
}

export interface NativeAudioTransport {
  call(method: string, args: Record<string, unknown>): Promise<unknown>;
}

/** Everything the controller touches outside itself; tests inject fakes. */
export interface NativePlayerDeps {
  native(): boolean;
  audio(): NativeAudioTransport | null;
  listen(listener: (event: NativePlaybackEvent) => void): () => void;
  /** Subscribe to connectivity returning (D17 resume); returns unsubscribe. */
  onOnline?(listener: () => void): () => void;
  now(): number;
  narrate(args: Record<string, unknown>, signal: AbortSignal): Promise<NarrateResponse>;
  /** Authenticated download through the API client (what the web player does for part.audioUrl). */
  download(path: string, signal: AbortSignal): Promise<Blob>;
  /** Plain fetch of an absolute audio URL (what the web player does for part.url). */
  fetch(url: string, signal: AbortSignal): Promise<Blob>;
  session(): Promise<{ session: unknown } | null>;
  online(): boolean;
  withTimeLimit<T>(run: (signal: AbortSignal) => Promise<T>, ms: number): Promise<T>;
  cacheGet(key: string): Promise<SavedPart | null>;
  cachePut(row: Omit<SavedPart, 'savedAt' | 'bytes'>): Promise<boolean>;
  cacheKeep(key: string): Promise<boolean>;
  translation(): Promise<string>;
  passage(key: string, trId: string): Promise<{ text: string; title?: string; verses: Array<{ n: number; text: string }> } | null>;
  setProgress(wellId: string, index: number): void;
  logListen(seconds: number, wellName?: string): void;
  saveRate(rate: number): Promise<void>;
  diagnostics(source: string, extra: Record<string, unknown>): void;
}

// The app modules below are loaded lazily, inside the dep functions: this file
// must evaluate light (audio.ts imports it for the player selector, and the
// node:test suite imports it without a browser), and nothing here runs until a
// passage actually plays inside the shell.
const apiModule = () => import('../api.ts');
const dbModule = () => import('../db.ts');
const dataModule = () => import('../data.ts');
const activityModule = () => import('../activity.ts');
async function cacheTable() { const { db } = await dbModule(); return narrationCache(db.audio); }

const realDeps: NativePlayerDeps = {
  native: () => plugin(PLUGIN_NAME) !== null,
  audio: () => {
    const p: NativePluginProxy | null = plugin(PLUGIN_NAME);
    if (!p) return null;
    return {
      call(method: string, args: Record<string, unknown> = {}): Promise<unknown> {
        const fn = (p as unknown as Record<string, unknown>)[method];
        if (typeof fn !== 'function') {
          return Promise.reject(new Error(`The WellGems audio session does not implement ${method}.`));
        }
        return (fn as (a: Record<string, unknown>) => Promise<unknown>)(args);
      },
    };
  },
  listen: (listener) => addPluginListener(PLUGIN_NAME, 'playbackEvent', listener as (data: unknown) => void),
  onOnline: (listener) => {
    if (typeof window === 'undefined') return () => {};
    window.addEventListener('online', listener);
    return () => window.removeEventListener('online', listener);
  },
  now: () => Date.now(),
  narrate: async (body, signal) => (await apiModule()).api.apiPost<NarrateResponse>('/v1/tapestry/narrate', body, { signal }),
  download: async (path, signal) => (await apiModule()).api.apiDownload(path, { signal }),
  fetch: async (url, signal) => { const r = await fetch(url, { signal }); if (!r.ok) throw new Error('Audio download failed.'); return r.blob(); },
  session: () => withTimeLimit(async () => (await apiModule()).currentSession(), 15_000),
  online: () => typeof navigator === 'undefined' || navigator.onLine,
  withTimeLimit,
  cacheGet: async (key) => (await cacheTable()).get(key),
  cachePut: (row) => cacheTable().then((c) => c.put(row)),
  cacheKeep: async (key) => (await cacheTable()).keep(key),
  translation: async () => (await dataModule()).getTranslation(),
  passage: async (key, trId) => (await dataModule()).loadPassage(key, trId),
  setProgress: (wellId, index) => { void dataModule().then((m) => m.setProgress(wellId, index)); },
  logListen: (seconds, wellName) => { void activityModule().then((m) => m.logListen(seconds, wellName)); },
  saveRate: async (rate) => { await (await dbModule()).setSetting('rate', rate); },
  diagnostics: async (source, extra) => { void (await apiModule()).api.apiPost('/v1/tapestry/playback-diagnostics', { source, ...extra }).catch(() => {}); },
};

let deps: NativePlayerDeps = realDeps;

/** Test-only injection (node:test shares module state in one file). */
export function __configurePlayerForTests(next: Partial<NativePlayerDeps> | null): void {
  deps = next ? { ...realDeps, ...next } : realDeps;
}

/**
 * The player selector: true only inside the WellGems shell with the audio plugin
 * registered. The plain web build (and a shell missing the plugin) keeps the
 * browser player, exactly like nativeAuth's no-op rule.
 */
export function nativeAudioAvailable(): boolean {
  return deps.native() && deps.audio() !== null;
}

/** A short sentence for each reason the natural voice could not be used (the web player's copy). */
export function whyNot(e: unknown): string {
  const code = (e as { code?: string })?.code, status = (e as { status?: number })?.status;
  if (code === 'offline') return 'You are offline and this passage\u2019s audio is not saved yet, so this phone\u2019s voice is reading.';
  if (code === 'signed_out') return 'Sign in to use the natural voice. Reading with this phone’s voice for now.';
  if (code === 'limit_reached' || status === 429) return 'Today’s free natural voice time is used up, so this phone’s voice is reading. It resets tomorrow, and Plus has much more.';
  if (code === 'not_narratable') return 'Natural voices read the World English Bible, King James Version and American Standard Version. Reading with this phone’s voice.';
  if (status === 503) return 'The natural voice is not available right now. Reading with this phone’s voice.';
  return 'The natural voice could not be reached. Reading with this phone’s voice.';
}
const fail = (code: string, message = code) => Object.assign(new Error(message), { code });

/** Base64 of a Blob, in chunks so a large part never overflows the call stack. */
export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export class NativePlayer {
  s: PlayerState = { queue: [], index: 0, playing: false, waiting: false, ended: 0, elapsed: 0, total: 0, progress: 0, charPos: 0, rate: 0.9, silence: false, repeat: 'off', shuffle: false, sleepAt: null, voiceless: false, engine: 'device', loading: false, note: '' };
  private subs = new Set<() => void>();
  private token = 0;
  private startChar = 0;
  private nat: Nat | null = null;
  /** The passage (key|translation) the native session has loaded; it is told again only when this changes. */
  private loadedKey = '';
  /** Natural voice: ms into the current part, from the latest position event. */
  private partPosMs = 0;
  private charFloat = 0;
  private lastBoundary = -1e9;
  private pendingSec = 0;
  private sinceFlush = 0;
  private voicelessTimer: ReturnType<typeof setInterval> | null = null;
  private gap: ReturnType<typeof setTimeout> | null = null;
  private resumeAdvance = false;
  private resumeAt: { key: string; trId: string; i: number; t: number } | null = null;
  private waitingForNetwork = false;
  private kokoroOnly = false;
  private unsubscribe: () => void;
  private unsubscribeOnline: (() => void) | null = null;

  constructor() {
    this.unsubscribe = deps.listen((e) => this.onEvent(e));
    this.unsubscribeOnline = deps.onOnline?.(() => { if (this.waitingForNetwork) void this.resumeAfterNetwork(); }) ?? null;
  }

  /** Test hygiene: release the event listeners. */
  dispose() { this.unsubscribe(); this.unsubscribeOnline?.(); this.stopVoicelessTick(); if (this.gap) clearTimeout(this.gap); }

  subscribe = (f: () => void) => { this.subs.add(f); return () => { this.subs.delete(f); }; };
  get = () => this.s;
  private set(p: Partial<PlayerState>) { this.s = { ...this.s, ...p }; this.subs.forEach((f) => f()); }
  get item(): QItem | undefined { return this.s.queue[this.s.index]; }
  initRate(r: number) { if (!this.s.playing) this.set({ rate: r }); }

  /** Where the voice is in the text, as a number you can read every frame. */
  getCharPos = (): number => {
    if (this.s.engine === 'natural' && this.nat?.part && this.s.playing) return this.charFloat || this.s.charPos;
    return this.s.charPos;
  };
  /** 0 to 1 "how much sound right now". Native exposes no energy stream, so this follows the words like the web player's estimate. */
  getLevel = (): number => {
    if (!this.s.playing || this.s.waiting || this.s.loading) return 0;
    if (this.s.engine === 'natural') { const t = this.s.elapsed * 3.4; const r = (((Math.sin(Math.floor(t) * 12.9898) * 43758.5453) % 1) + 1) % 1; return 0.3 + 0.7 * (0.35 + 0.65 * r) * (0.55 + 0.45 * Math.sin((t % 1) * Math.PI)); }
    return 0.3 + 0.7 * Math.exp(-(deps.now() - this.lastBoundary) / 140);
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
    } else if (this.s.playing && this.s.engine === 'natural') void this.lookahead(this.token).catch(() => {});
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
  }

  // ---- starting a passage: the natural voice when chosen and possible, otherwise the phone's own ----
  private start(fromChar: number) {
    const it = this.item; if (!it) return; const my = ++this.token; this.startChar = fromChar; this.resumeAdvance = false; this.waitingForNetwork = false;
    const total = words(it.text) / wpm(this.s.rate); const frac = fromChar / Math.max(1, it.text.length);
    const natural = hooks.voicePrefs().mode === 'natural';
    this.stopVoicelessTick();
    this.set({ playing: true, waiting: false, total, elapsed: total * frac, charPos: fromChar, progress: frac, engine: natural ? 'natural' : 'device', loading: natural, note: natural ? this.s.note : '' });
    if (!natural) { this.startDevice(it, fromChar, my); return; }
    void this.startNatural(it, my, fromChar).catch((e) => {
      if (my !== this.token) return;
      this.natFailed(e, fromChar, false);
    });
  }
  /** Tell the native session which passage is playing (card title, device-voice text); only when it changes. */
  private async loadPassage(a: NativeAudioTransport, it: QItem, trId: string): Promise<void> {
    const k = `${trId}|${it.key}`;
    if (this.loadedKey === k) return;
    this.loadedKey = k;
    await a.call('loadPassage', { key: it.key, title: it.title, wellName: it.wellName ?? '', text: it.text });
  }
  private async startDevice(it: QItem, fromChar: number, my: number) {
    const a = deps.audio(); if (!a) return;
    deps.diagnostics('device_voice', { reason: 'device_fallback' });
    try {
      await this.loadPassage(a, it, await deps.translation());
      if (my !== this.token) return;
      await a.call('setRate', { rate: this.s.rate });
      if (my !== this.token) return;
      await a.call('play', { engine: 'device', fromChar });
      if (my !== this.token) return;
      this.set({ voiceless: false, loading: false });
    } catch { if (my === this.token) this.startVoicelessTick(my); }
  }

  // ---- the natural voice: fetched and cached on the web side, played by the native session ----
  private async current(it: QItem): Promise<{ it: QItem; trId: string }> {
    const trId = await deps.translation();
    const ps = await deps.passage(it.key, trId).catch(() => null);
    if (!ps || ps.text === it.text) return { it, trId };
    const next = { ...it, title: ps.title ?? it.title, text: ps.text };
    this.set({ queue: this.s.queue.map((x) => (x === it ? next : x)) });
    return { it: next, trId };
  }
  private async build(it: QItem, trId: string): Promise<Nat> {
    if (!NARRATION_TRANSLATIONS.includes(trId)) throw fail('not_narratable');
    // loadPassage checks IndexedDB first; this repeat lookup normally stays local and supplies verse-to-text offsets.
    const ps = await deps.passage(it.key, trId).catch(() => null);
    const hasLocalText = !!ps && ps.text === it.text;
    const offsets = hasLocalText ? verseOffsets(ps!.verses) : null;
    const verses = hasLocalText ? ps!.verses.map((v) => ({ n: v.n, text: v.text })) : [];
    const p = hooks.voicePrefs();
    return { my: 0, key: it.key, trId, style: p.engine && !this.kokoroOnly ? 'single' : p.style, voice: this.kokoroOnly ? '' : p.voice, engine: this.kokoroOnly ? '' : p.engine, text: it.text, verses, offsets, parts: new Map(), resolved: new Map(), known: [], count: 1, i: 0, part: null };
  }
  private async startNatural(queued: QItem, my: number, fromChar = 0) {
    // No sign-in check here: saved audio must start with no network. fetchRow() checks before asking the server.
    const { it, trId } = await this.current(queued);
    const n = await this.build(it, trId);
    if (my !== this.token) return;
    n.my = my; n.i = 0; n.part = null; this.nat = n;
    const r = fromChar > 0 && this.resumeAt?.key === it.key && this.resumeAt.trId === trId ? this.resumeAt : null;
    this.resumeAt = null;
    await this.playPart(r?.i ?? 0, my, r?.t ?? 0);
  }
  /** A part from this device, or from the server and then kept on this device. */
  private async fetchRow(n: Nat, i: number): Promise<{ row: Omit<SavedPart, 'savedAt' | 'bytes'>; requestMs: number; downloadMs: number }> {
    const d = deps;
    const local = await d.cacheGet(partKey(n, i));
    if (local) return { row: local, requestMs: 0, downloadMs: 0 };
    if (!d.online()) throw fail('offline');
    if (!(await d.session())?.session) throw fail('signed_out');
    const ask = (mode: string) => d.withTimeLimit((signal) => d.narrate({ ref: n.key, translation: n.trId, chunk: i, mode, voice: n.voice || undefined, provider: n.engine || undefined, verses: n.verses.length ? n.verses : undefined }, signal), NARRATE_LIMIT_MS);
    const requestedAt = d.now();
    const part = await ask(n.style).catch((e) => { if (n.style === 'dramatized' && (e as { code?: string }).code === 'upgrade_required') { n.style = 'single'; return ask('single'); } throw e; });
    const startedAt = d.now();
    const blob = await d.withTimeLimit(async (signal) => {
      if (part.audioUrl) return d.download(part.audioUrl, signal);
      if (!part.url) throw fail('audio', 'The audio file could not be prepared.');
      return d.fetch(part.url, signal);
    }, DOWNLOAD_LIMIT_MS);
    const row = { key: partKey(n, i), blob, durationMs: part.durationMs, chunkCount: part.chunkCount, verses: part.verses, recorded: !!part.recorded || part.source === 'recorded', kept: false };
    await d.cachePut(row); // a full phone only means it is fetched again next time
    return { row, requestMs: Math.round(startedAt - requestedAt), downloadMs: Math.round(d.now() - startedAt) };
  }
  private fetchPart(n: Nat, i: number): Promise<NPart> {
    let p = n.parts.get(i);
    if (!p) {
      p = this.fetchRow(n, i).then(({ row, requestMs, downloadMs }) => {
        const part = { chunkIndex: i, chunkCount: row.chunkCount, durationMs: row.durationMs, verses: row.verses, recorded: row.recorded, requestMs, downloadMs, blob: row.blob };
        n.resolved.set(i, part);
        return part;
      });
      n.parts.set(i, p); p.catch(() => { n.parts.delete(i); });
    }
    return p;
  }
  /** Saves the audio of these passages, in the chosen voice, to play with no network. */
  async saveOffline(items: QItem[], onProgress: (done: number, total: number) => void): Promise<void> {
    for (let k = 0; k < items.length; k++) {
      onProgress(k, items.length);
      const now = await this.current(items[k]);
      const n = await this.build(now.it, now.trId);
      for (let i = 0, count = 1; i < count; i++) {
        const { row } = await this.fetchRow(n, i);
        count = row.chunkCount;
        if (!(await deps.cacheKeep(partKey(n, i)))) throw fail('storage', 'There is not enough space on this phone to save the audio.');
      }
    }
    onProgress(items.length, items.length);
  }
  /**
   * Keeps several parts ready ahead of the listener and hands them to the native
   * session as they arrive, so it can join them without a seam. One request at a
   * time, so the server is never asked for a lot at once. Everything fetched is kept on this device.
   */
  private async lookahead(my: number) {
    const stale = () => my !== this.token || !this.s.playing;
    const n = this.nat, a = deps.audio();
    if (!n || !a) return;
    let ready = 0;
    for (let i = n.i + 1; i < n.count && ready < BUFFER_PARTS; i++, ready++) {
      if (stale()) return;
      const part = await this.fetchPart(n, i).catch(() => null);
      if (!part || stale()) return;
      n.known[i] = part.durationMs;
      await this.stage(a, i, part);
    }
  }
  private async stage(a: NativeAudioTransport, i: number, part: NPart): Promise<void> {
    await a.call('setPart', { index: i, part: { dataB64: await blobToBase64(part.blob), durationMs: part.durationMs, verses: part.verses } });
  }
  private async playPart(i: number, my: number, at = 0) {
    const n = this.nat; if (!n) return;
    const a = deps.audio(); if (!a) return;
    this.set({ loading: true });
    const part = await this.fetchPart(n, i);
    if (my !== this.token || this.nat !== n) return;
    await this.begin(n, i, part, my, at);
  }
  /** Everything up to play() runs at once, so it can be called straight from the previous part's end. */
  private async begin(n: Nat, i: number, part: NPart, my: number, at = 0) {
    const a = deps.audio(); if (!a) return;
    n.i = i; n.part = part; n.count = part.chunkCount; n.known[i] = part.durationMs;
    this.partPosMs = at;
    await this.loadPassage(a, this.item ?? { key: n.key, title: n.key, text: n.text }, n.trId);
    if (my !== this.token || this.nat !== n) return;
    await this.stage(a, i, part);
    if (my !== this.token || this.nat !== n) return;
    await a.call('play', { engine: 'natural', partIndex: i, partPosMs: at });
    if (my !== this.token) return;
    this.set({ playing: true, loading: false, engine: 'natural', note: '' });
    deps.diagnostics(part.recorded ? 'recorded' : 'live_tts', { requestMs: part.requestMs, downloadMs: part.downloadMs, startMs: 0 });
    void this.lookahead(my).catch(() => { /* the real start will report any problem */ });
  }
  /** Mid-passage, a lost connection must not switch voices (D17): pause cleanly and resume when the network returns. */
  private natFailed(e: unknown, at: number, midPassage: boolean, resumePart?: number) {
    if (this.tryKokoro(e, at)) return;
    const it = this.item; if (!it) return;
    if (midPassage && isConnectionError(e)) { this.pauseForNetwork(resumePart); return; }
    this.nat = null;
    this.set({ engine: 'device', loading: false, note: whyNot(e) });
    this.startDevice(it, at, this.token);
  }
  private tryKokoro(e: unknown, fromChar: number): boolean {
    const code = (e as { code?: string })?.code;
    // A lost connection says nothing about the chosen voice, whose saved parts must keep playing.
    if (this.kokoroOnly || !hooks.voicePrefs().engine || isConnectionError(e) || code === 'signed_out' || code === 'not_narratable' || code === 'audio') return false;
    this.kokoroOnly = true;
    this.start(fromChar);
    return true;
  }
  /** Pause for a lost connection, remembering the part the session needs next (the gap it reported), or the current one. */
  private pauseForNetwork(resumePart?: number) {
    const a = deps.audio();
    const i = resumePart ?? this.nat?.i ?? 0;
    this.resumeAt = { key: this.item?.key ?? '', trId: this.nat?.trId ?? '', i, t: resumePart === undefined ? this.partPosMs : 0 };
    this.token++;
    void a?.call('pause', {});
    this.waitingForNetwork = true;
    this.set({ playing: false, waiting: false, loading: false, note: 'Paused — the rest of this passage\u2019s audio is not saved yet. It will resume when you are back online.' });
  }
  private async resumeAfterNetwork() {
    if (!this.waitingForNetwork) return;
    this.waitingForNetwork = false;
    const my = ++this.token;
    this.set({ playing: true, loading: true, note: '' });
    const r = this.resumeAt; this.resumeAt = null;
    try { await this.playPart(r?.i ?? 0, my, r?.t ?? 0); }
    catch (e) { if (my === this.token) this.natFailed(e, this.s.charPos, true); }
  }

  // ---- events from the native session ----
  private onEvent(e: NativePlaybackEvent) {
    switch (e.type) {
      case 'position': if (this.s.playing) this.onPosition(e); break;
      case 'boundary': {
        this.lastBoundary = deps.now();
        const c = e.charPos ?? this.s.charPos;
        this.set({ charPos: c, progress: c / Math.max(1, this.item?.text.length ?? 1) });
        break;
      }
      case 'gap': {
        // The session ran out of staged parts: fetch the next one and hand it over.
        const my = this.token, next = e.partIndex ?? 0;
        this.set({ loading: true });
        void this.playPart(next, my).catch((err) => { if (my === this.token) this.natFailed(err, this.s.charPos, true, next); });
        break;
      }
      case 'ended': if (this.s.playing) this.finished(); break;
      case 'queueNext': if (!this.waitingForNetwork) this.next(); break;
      case 'queuePrevious': if (!this.waitingForNetwork) this.prev(); break;
      case 'state': {
        // Presses on the card (and audio-focus loss) reach the session first;
        // mirror the same bookkeeping an in-app pause/resume does.
        if (e.state === 'paused') { if (this.s.playing) this.pausedRemotely(e); }
        else if (e.state === 'playing' && !this.s.playing) this.set({ playing: true, waiting: false, loading: false, note: '' });
        break;
      }
      case 'error': {
        if (!this.s.playing) break;
        if (e.engine === 'device') { this.set({ voiceless: true }); this.startVoicelessTick(this.token); }
        else this.natFailed(fail('audio', e.message ?? 'audio'), this.s.charPos, true);
        break;
      }
    }
  }
  private pausedRemotely(e: NativePlaybackEvent) {
    const natural = this.s.engine === 'natural' && !!this.nat?.part;
    if (this.gap) clearTimeout(this.gap);
    this.resumeAdvance = this.s.waiting;
    if (natural && this.nat) this.resumeAt = { key: this.item?.key ?? '', trId: this.nat.trId, i: this.nat.i, t: this.partPosMs };
    if (typeof e.charPos === 'number' && e.charPos >= 0) this.set({ charPos: e.charPos, progress: e.charPos / Math.max(1, this.item?.text.length ?? 1) });
    this.token++;
    this.stopVoicelessTick();
    this.flushListen(); this.set({ playing: false, waiting: false, loading: false }); this.startChar = this.s.charPos;
  }
  private onPosition(e: NativePlaybackEvent) {
    const n = this.nat;
    if (e.engine === 'natural' && n?.part) {
      const i = e.partIndex ?? n.i;
      const part = n.resolved.get(i) ?? n.part;
      const t = Math.max(0, e.positionMs ?? 0);
      this.partPosMs = t; n.i = i;
      let sum = 0, cnt = 0;
      n.known.forEach((d) => { if (d > 0) { sum += d; cnt++; } });
      const computed = (sum + (n.count - cnt) * (cnt ? sum / cnt : 0)) / 1000;
      const total = (e.totalMs ?? 0) > 0 ? (e.totalMs ?? 0) / 1000 : computed;
      const elapsed = (e.elapsedMs ?? t) / 1000;
      this.charFloat = charAt(t, part, n.offsets, n.text.length, elapsed / Math.max(1, total));
      const c = snapToWordStart(n.text, this.charFloat);
      this.set({ elapsed, total, charPos: c, progress: Math.min(1, c / Math.max(1, n.text.length)) });
    } else if (e.engine === 'device') {
      const elapsed = (e.positionMs ?? 0) / 1000;
      const total = (e.durationMs ?? 0) > 0 ? (e.durationMs ?? 0) / 1000 : this.s.total;
      this.set({ elapsed, total });
    }
    this.tickListen(0.25);
  }
  /** No device voice at all: keep time like the web player so the passage still comes to its end. */
  private startVoicelessTick(my: number) {
    this.stopVoicelessTick();
    const it = this.item; if (!it) return;
    const total = words(it.text) / wpm(this.s.rate);
    this.set({ total, elapsed: total * (this.s.charPos / Math.max(1, it.text.length)), voiceless: true });
    this.voicelessTimer = setInterval(() => {
      if (my !== this.token || !this.s.playing) return;
      const e2 = this.s.elapsed + 0.25; const p = Math.min(1, e2 / this.s.total);
      this.set({ elapsed: e2, progress: p, charPos: Math.round(p * it.text.length) });
      this.tickListen(0.25);
      if (p >= 1) this.finished();
    }, 250);
  }
  private stopVoicelessTick() { if (this.voicelessTimer) clearInterval(this.voicelessTimer); this.voicelessTimer = null; }
  private checkSleep() { if (this.s.sleepAt && deps.now() >= this.s.sleepAt) this.pause(true); }
  private tickListen(dt: number) {
    this.pendingSec += dt; this.sinceFlush += dt; this.checkSleep(); if (this.sinceFlush >= 30) this.flushListen();
  }
  private flushListen() { const s = Math.floor(this.pendingSec); if (s >= 1) { deps.logListen(s, this.item?.wellName); this.pendingSec -= s; } this.sinceFlush = 0; }

  private finished() {
    this.stopVoicelessTick(); this.flushListen(); const it = this.item;
    if (it?.wellId && it.index !== undefined) deps.setProgress(it.wellId, it.index + 1);
    this.nat = null;
    const { silence } = this.s;
    if (!silence) { this.set({ ended: this.s.ended + 1 }); this.advance(1, true); return; }
    const gapMs = passageGapMs(this.s.silence); // a brief breath, not a long loading-like pause
    this.set({ playing: false, waiting: true, loading: false, ended: this.s.ended + 1 });
    this.gap = setTimeout(() => { this.gap = null; if (this.s.waiting) this.advance(1, true); }, gapMs);
  }
  private advance(dir: 1 | -1, auto = false) {
    const { queue, index, repeat, shuffle } = this.s; let next = index + dir;
    if (auto && repeat === 'one') next = index; else if (shuffle && auto) next = Math.floor(Math.random() * queue.length);
    if (next >= queue.length) { if (repeat === 'all') next = 0; else { this.set({ playing: false, waiting: false, loading: false, progress: 1 }); return; } }
    if (next < 0) next = 0;
    this.set({ index: next, elapsed: 0 }); this.start(0);
  }
  private stopAll() {
    this.token++; this.stopVoicelessTick(); if (this.gap) clearTimeout(this.gap); this.gap = null; this.waitingForNetwork = false;
    void deps.audio()?.call('stop', {});
    this.nat = null; this.flushListen();
  }

  /** Pause keeps the place. The natural voice is paused where it is; the phone's own voice is stopped and restarted from the same word. */
  pause(force = false) {
    if (!this.s.playing && !force) return;
    const natural = this.s.engine === 'natural' && !!this.nat?.part;
    if (this.gap) clearTimeout(this.gap);
    this.resumeAdvance = this.s.waiting;
    if (natural && this.nat) this.resumeAt = { key: this.item?.key ?? '', trId: this.nat.trId, i: this.nat.i, t: this.partPosMs };
    this.token++;
    void deps.audio()?.call('pause', {});
    this.stopVoicelessTick();
    this.flushListen(); this.set({ playing: false, waiting: false, loading: false, sleepAt: force ? null : this.s.sleepAt }); this.startChar = this.s.charPos;
  }
  /** After the quiet beat was held (paused while waiting), carries on to the next passage. Does nothing if there is nothing waiting. */
  continueAfterBeat() { if (this.resumeAdvance) { this.resumeAdvance = false; this.advance(1); } }
  toggle() {
    if (this.s.playing) { this.pause(); return; }
    if (!this.item) return;
    if (this.waitingForNetwork) { void this.resumeAfterNetwork(); return; }
    if (this.resumeAdvance) { this.resumeAdvance = false; this.advance(1); return; }
    const a = deps.audio(), n = this.nat;
    if (this.s.engine === 'natural' && n?.part && this.resumeAt && a) {
      const at = this.resumeAt;
      void deps.translation().then(async (trId) => {
        if (trId !== n.trId) { this.start(0); return; } // a new translation was chosen while paused
        const my = ++this.token;
        this.resumeAt = null;
        this.set({ playing: true, loading: true });
        try { await this.playPart(at.i, my, at.t); }
        catch (e) { if (my === this.token) this.natFailed(e, this.s.charPos, true); }
      }).catch(() => this.start(this.startChar));
      return;
    }
    this.start(this.s.progress >= 1 ? 0 : this.startChar);
  }
  next() { this.stopAll(); this.advance(1); } prev() { this.stopAll(); if (this.s.elapsed > 3) this.start(0); else this.advance(-1); }

  /** Seek by seconds inside the current passage. */
  skip(sec: number) {
    const it = this.item; if (!it) return;
    const a = deps.audio(), n = this.nat;
    if (this.s.engine === 'natural' && n?.part && a) {
      const t = this.partPosMs / 1000 + sec;
      if (t < 0 && n.i > 0) { const my = ++this.token; void this.playPart(n.i - 1, my).catch((e) => this.natFailed(e, this.s.charPos, true)); return; }
      const dur = n.part.durationMs / 1000;
      this.partPosMs = Math.max(0, (dur > 0 ? Math.min(dur - 0.05, t) : t)) * 1000;
      void a.call('seekPart', { partIndex: n.i, partPosMs: this.partPosMs });
      return;
    }
    this.token++; if (this.gap) clearTimeout(this.gap); const frac = Math.max(0, Math.min(0.98, (this.s.elapsed + sec) / Math.max(1, this.s.total))); let c = Math.round(frac * it.text.length); while (c > 0 && it.text[c - 1] !== ' ') c--; this.start(c);
  }
  replaySentence() {
    const it = this.item; if (!it) return;
    const a = deps.audio(), n = this.nat;
    if (this.s.engine === 'natural' && n?.part && a) {
      const vs = n.part.verses, t = this.partPosMs; let k = 0; for (let i = 0; i < vs.length; i++) if (vs[i].startMs <= t) k = i;
      if (t - vs[k].startMs < 1500 && k > 0) k -= 1;
      this.partPosMs = vs[k].startMs;
      void a.call('seekPart', { partIndex: n.i, partPosMs: vs[k].startMs });
      return;
    }
    const upto = it.text.slice(0, this.s.charPos); const c = Math.max(0, Math.max(upto.lastIndexOf('. ', upto.length - 3), upto.lastIndexOf('? '), upto.lastIndexOf('! ')) + 2); this.token++; this.start(c);
  }
  setRate(r: number) {
    r = Math.min(hooks.MAX_RATE, Math.round(Math.max(hooks.MIN_RATE, r) * 100) / 100);
    this.set({ rate: r }); void deps.saveRate(r);
    void deps.audio()?.call('setRate', { rate: r });
    // The natural voice changes speed at once inside the session; the device voice reads from this word at the new speed.
    if (this.s.engine !== 'natural' && this.s.playing) { this.token++; this.start(this.s.charPos); }
  }
  /** A number of minutes, or null to switch it off. */
  setSleep(min: number | null) { this.set({ sleepAt: min ? deps.now() + min * 60_000 : null }); }
  setMode(p: Partial<Pick<PlayerState, 'silence' | 'repeat' | 'shuffle'>>) { this.set(p); }
  stop() { this.stopAll(); this.set({ queue: [], index: 0, playing: false, waiting: false, loading: false, progress: 0, elapsed: 0, note: '' }); }
}
