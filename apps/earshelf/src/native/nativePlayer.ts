import { addPluginListener, plugin, type NativePluginProxy } from './capacitor.ts';
import { PlaybackQueue, SleepTimer, utteranceSeconds, type SleepSetting } from '../../../../packages/audio-player/src/queue.ts';
import type { AudioChunk } from '../../../../packages/audio-player/src/tts.ts';
import type { PlayerState, TrackMeta } from '../../../../packages/audio-player/src/controller.ts';
import type { Utterance } from '../../../../packages/core/src/model.ts';
import { coverFor, coverSeed } from '../components/coverPalette.ts';

/**
 * The native side of the unified media session (spike work item 3).
 *
 * NativePlayerController implements the SAME app-level player API the screens already
 * use (the PlayerController surface in @wells/audio-player): hooks.ts picks this
 * controller inside the Finishora shell and keeps the browser controller on the plain
 * web build. Queue math (paragraphs, sections, seeking, time estimates) stays in the
 * web layer (PlaybackQueue); the Android MediaSessionService owns the actual audio,
 * the lock-screen card, the media notification and audio focus. Zero npm dependencies:
 * the bridge is `window.Capacitor`, which only exists inside the shell.
 *
 * Bridge contract: android/.../audio/FinishoraAudioPlugin.java (methods) and
 * audio/PlaybackService.java ("playbackEvent" events). Design notes and known
 * simplifications: docs/android-spike/MEDIA3-DESIGN.md.
 */

const PLUGIN_NAME = 'FinishoraAudio';

/** Same limits as the web player (MIN_RATE / MAX_RATE in the audio-player package). */
const MIN_RATE = 0.5;
const MAX_RATE = 3;

/** Events the MediaSessionService pushes to the WebView over "playbackEvent". */
export interface NativePlaybackEvent {
  // queueNext / queuePrevious: the lock-screen card's next/previous-book
  // buttons. The session always advertises both (so the card lays out
  // previous–pause–next); what they mean — next book in the listening
  // queue, or the next/previous section when no queue book applies — is
  // decided here in the web layer, which owns the queue.
  type: 'utterance' | 'position' | 'gap' | 'ended' | 'state' | 'error' | 'queueNext' | 'queuePrevious';
  index: number;
  positionMs: number;
  message: string | null;
}

/** Minimal transport so tests can fake the plugin proxy. */
export interface NativeAudioTransport {
  call(method: string, args: Record<string, unknown>): Promise<unknown>;
}

export interface NativePlayerDeps {
  native(): boolean;
  audio(): NativeAudioTransport | null;
  listen(listener: (event: NativePlaybackEvent) => void): () => void;
  /** Subscribe to connectivity returning (D17 resume); returns unsubscribe. */
  onOnline?(listener: () => void): () => void;
  /** Test hook: the web layer throttles "still reading" progress reports; 0 makes them immediate. */
  progressDelayMs?: number;
}

const realDeps: NativePlayerDeps = {
  // The plugin is only registered by MainActivity inside the shell, so its presence
  // on window.Capacitor IS the "this is the Android build" check.
  native: () => plugin(PLUGIN_NAME) !== null,
  audio: () => {
    const p: NativePluginProxy | null = plugin(PLUGIN_NAME);
    if (!p) return null;
    return {
      call(method: string, args: Record<string, unknown> = {}): Promise<unknown> {
        const fn = (p as unknown as Record<string, unknown>)[method];
        if (typeof fn !== 'function') {
          return Promise.reject(new Error(`The Finishora audio session does not implement ${method}.`));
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
};

let deps: NativePlayerDeps = realDeps;

/** Test-only injection (node:test shares module state in one file). */
export function __configurePlayerForTests(next: NativePlayerDeps | null): void {
  deps = next ?? realDeps;
}

/**
 * The player selector: true only inside the Finishora shell with the audio plugin
 * registered. The plain web build (and a shell missing the plugin) keeps the browser
 * player, exactly like nativeAuth's no-op rule.
 */
export function nativeAudioAvailable(): boolean {
  return deps.native() && deps.audio() !== null;
}

/** The utterance fields the native QueueModel reads (FinishoraAudioPlugin.loadDocument). */
export interface NativeUtteranceWire {
  spoken: string;
  pauseAfterMs: number;
  blockId: string;
  sectionId: string;
  kind: string;
}

function toWireUtterance(u: Utterance): NativeUtteranceWire {
  return {
    spoken: u.spoken,
    pauseAfterMs: u.pauseAfterMs,
    blockId: u.blockId,
    sectionId: u.sectionId,
    kind: u.kind,
  };
}

/**
 * Estimated device-voice duration for the lock-screen seekbar. TTS has no
 * timeline, so the card shows a stable estimate instead of no bar at all:
 * words at 160 wpm scaled by rate, plus each utterance's pause — the same
 * model as utteranceSeconds in the audio-player package, with a 250 ms
 * floor per utterance so cumulative starts always move forward. The native
 * QueueModel recomputes the identical model per utterance (for seek
 * mapping and rate changes); this total is what loadDocument hands over.
 */
export function estimatedSpeechMs(items: Utterance[], rate = 1): number {
  const safeRate = Math.min(MAX_RATE, Math.max(MIN_RATE, rate || 1));
  return Math.round(items.reduce(
    (sum, u) => sum + Math.max(250, utteranceSeconds(u, safeRate) * 1000), 0));
}

/** The chunk shape the plugin stages into the cache (FinishoraAudioPlugin.setChunks). */
export interface NativeChunkWire {
  url?: string | null;
  dataB64?: string | null;
  items: Array<{ index: number; startMs: number }>;
  durationMs: number;
}

function toWireChunk(c: AudioChunk): NativeChunkWire {
  // AudioChunk comes from packages/audio-player (tts.ts); map defensively so a shape
  // drift can never crash the native staging path.
  const o = c as unknown as Record<string, unknown>;
  const rawItems = Array.isArray(o.items) ? (o.items as Array<Record<string, unknown>>) : [];
  return {
    url: typeof o.url === 'string' ? o.url : null,
    dataB64: typeof o.dataB64 === 'string' ? o.dataB64 : null,
    items: rawItems.map((it) => ({ index: Number(it.index ?? 0), startMs: Number(it.startMs ?? 0) })),
    durationMs: typeof o.durationMs === 'number' ? o.durationMs : 0,
  };
}

interface StagedChunk {
  first: number;
  last: number;
  durationMs: number;
  items: Array<{ index: number; startMs: number }>;
}

export class NativePlayerController {
  private queue = new PlaybackQueue([]);
  private meta: TrackMeta | null = null;
  private staged: StagedChunk[] = [];
  private listeners = new Set<() => void>();
  private sleepTimer = new SleepTimer(() => this.pause());
  private lastSection = '';
  private progressTimer: ReturnType<typeof setTimeout> | null = null;
  private positionMs = 0;
  private progressDelayMs: number;
  private snap: PlayerState;

  onProgress: (documentId: string, index: number, completed: boolean) => void = () => {};
  /**
   * Lock-screen previous/next-book buttons. queue.ts registers the listening
   * -queue handler (advance skipped / go back one book); without a handler
   * the buttons fall back to previous/next section inside this document.
   */
  onQueueNavigation: ((direction: 'next' | 'previous', documentId: string) => void) | null = null;
  /**
   * Lets the app fetch server audio before playback starts. D17 (offline
   * contract): cached chunks keep playing; at the first missing chunk
   * playback pauses cleanly at that index and resumes when connectivity
   * returns. It never silently switches to the device voice mid-document —
   * the device voice is only used when the listener chose it (beforePlay
   * then resolves with no chunks staged).
   */
  beforePlay: ((index: number) => Promise<void>) | null = null;
  /** True while paused at a missing chunk, waiting for connectivity (D17). */
  private pendingResume = false;

  constructor() {
    this.progressDelayMs = deps.progressDelayMs ?? 1500;
    this.snap = this.build({ status: 'idle', rate: 1, volume: 1, voiceId: null, error: null });
    deps.listen((ev) => this.onEvent(ev));
    deps.onOnline?.(() => {
      if (this.pendingResume && this.snap.status === 'paused') void this.play();
    });
  }

  // ---- the PlayerController surface (same signatures the screens already call) ----

  /** Fractional place in the document, for the reader's highlight animation. */
  getPosition = (): number => (this.queue.length ? this.queue.index + (this.snap.status === 'playing' ? this.fraction() : 0) : 0);
  /** The native session exposes no loudness signal, so the waveform stays flat on Android (documented simplification). */
  getLevel = (): number => 0;
  getItems = (): Utterance[] => this.queue.items;

  /** Called from a tap, before anything is awaited: warms the session service and audio focus. */
  prime() {
    this.fire('activate');
  }

  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  getSnapshot = () => this.snap;

  /** Replaces the set of ready audio chunks for the loaded document. */
  setChunks(chunks: AudioChunk[]) {
    this.staged = chunks.map((c) => this.stage(c));
    this.fire('setChunks', { chunks: chunks.map(toWireChunk) });
  }

  load(meta: TrackMeta, items: Utterance[], startIndex = 0) {
    this.meta = meta;
    this.staged = [];
    this.positionMs = 0;
    this.queue = new PlaybackQueue(items, startIndex);
    this.lastSection = items[startIndex]?.sectionId ?? '';
    this.set({ status: 'paused', error: null });
    // The service clears its own queue and chunks inside loadDocument, so one call suffices.
    // Cover + estimated duration ride along so the lock-screen card shows the
    // same typographic cover as the shelf (redrawn natively as the media
    // artwork, which also tints the card) and a stable seekbar from the
    // first paint, before any speech has elapsed.
    const cover = coverFor(meta.documentId);
    this.fire('loadDocument', {
      documentId: meta.documentId,
      title: meta.title,
      author: meta.author ?? '',
      startIndex: this.queue.index,
      coverBg: cover.bg,
      coverInk: cover.ink,
      coverArt: cover.art,
      coverSeed: coverSeed(meta.documentId),
      estimatedDurationMs: estimatedSpeechMs(items, this.snap.rate),
      utterances: items.map(toWireUtterance),
    });
  }

  async play() {
    if (!this.queue.length) return;
    this.pendingResume = false;
    if (this.beforePlay) {
      this.set({ status: 'loading', error: null });
      try { await this.beforePlay(this.queue.index); }
      catch (e) {
        // D17: pause cleanly at the first missing chunk; resume on reconnect.
        // No device-voice fallback: the voice must not change mid-document.
        if (this.snap.status !== 'loading') return; // listener moved on meanwhile
        this.pendingResume = true;
        this.scheduleProgress(true);
        this.set({
          status: 'paused',
          error: `${e instanceof Error ? e.message : 'Natural voice is unavailable.'} Paused here — playback will resume when you're back online.`,
        });
        return;
      }
      if (this.snap.status !== 'loading') return; // the listener paused or moved on while audio was loading
    }
    this.set({ status: 'playing', error: null });
    try { await this.call('play', { from: this.queue.index }); }
    catch { this.set({ status: 'error', error: 'Playback could not start in the native session.' }); }
  }

  pause() {
    this.pendingResume = false; // an explicit pause cancels the D17 auto-resume
    this.scheduleProgress(true);
    this.fire('pause');
    if (this.snap.status === 'playing' || this.snap.status === 'loading') this.set({ status: 'paused' });
  }
  toggle() { if (this.snap.status === 'playing' || this.snap.status === 'loading') this.pause(); else void this.play(); }

  private moveTo(index: number) {
    this.queue.setIndex(index);
    this.set({});
    // While playing the session owns the position, so hand it the new index; while
    // paused the web-side queue is the source of truth and play({from}) re-syncs it.
    if (this.snap.status === 'playing') this.fire('skipTo', { index });
    else this.scheduleProgress(true);
  }
  next() { this.moveTo(this.queue.paragraph(1)); }
  previous() { this.moveTo(this.queue.paragraph(-1)); }
  nextSection() { this.moveTo(this.queue.section(1)); }
  previousSection() { this.moveTo(this.queue.section(-1)); }
  back(seconds = 15) { this.moveTo(this.queue.seekSeconds(-seconds, this.snap.rate)); }
  forward(seconds = 30) { this.moveTo(this.queue.seekSeconds(seconds, this.snap.rate)); }
  replaySentence() { this.moveTo(this.queue.index); }
  replayParagraph() { this.moveTo(this.queue.paragraph(0)); }
  skipHeading() { this.moveTo(this.queue.skipHeading()); }
  seekTo(index: number) { this.moveTo(index); }

  setRate(r: number) {
    const rate = Math.min(MAX_RATE, Math.max(MIN_RATE, Math.round(r * 100) / 100));
    this.fire('setRate', { rate });
    this.set({ rate });
  }
  /** The device volume buttons are the control; the session plays at device volume, so only the snapshot changes. */
  setVolume(v: number) { this.set({ volume: Math.min(1, Math.max(0, v)) }); }
  setVoice(id: string | null) { this.fire('setVoice', { voice: id }); this.set({ voiceId: id }); }
  setSleep(s: SleepSetting | null) { if (s) this.sleepTimer.start(s); else this.sleepTimer.cancel(); this.set({}); }
  sleepRemainingMs() { return this.sleepTimer.remainingMs(); }

  // ---- internals ----------------------------------------------------------------

  private stage(c: AudioChunk): StagedChunk {
    const wire = toWireChunk(c);
    const items = wire.items.slice().sort((a, b) => a.index - b.index);
    const first = items.length ? items[0].index : -1;
    const last = items.length ? items[items.length - 1].index : -1;
    return { first, last, durationMs: wire.durationMs, items };
  }

  private chunkCovering(index: number): StagedChunk | null {
    for (const c of this.staged) {
      if (c.first >= 0 && index >= c.first && index <= c.last) return c;
    }
    return null;
  }

  /** Mirrors the service's pick: a chunk covering the index means the audio path. */
  private engineKindFor(index: number): 'speech' | 'audio' {
    return this.chunkCovering(index) ? 'audio' : 'speech';
  }

  /** Mirrors PlaybackService.startMsFor: where the utterance starts inside its chunk. */
  private static startMsFor(items: Array<{ index: number; startMs: number }>, index: number): number {
    let best = 0;
    for (const it of items) {
      if (it.index <= index) best = it.startMs;
      else break;
    }
    return best;
  }

  private fraction(): number {
    const u = this.queue.current;
    if (!u || this.positionMs <= 0) return 0;
    const covering = this.chunkCovering(this.queue.index);
    if (covering) {
      // AUDIO path: the service reports the position inside the chunk, so use the
      // chunk's own utterance timestamps as the boundaries.
      const start = NativePlayerController.startMsFor(covering.items, this.queue.index);
      let end = 0;
      for (const it of covering.items) {
        if (it.index > this.queue.index) { end = it.startMs; break; }
      }
      if (end <= start) {
        end = covering.durationMs > start
          ? covering.durationMs
          : start + Math.max(1000, utteranceSeconds(u, this.snap.rate) * 1000);
      }
      const span = end - start;
      return span > 0 ? Math.max(0, Math.min(0.95, (this.positionMs - start) / span)) : 0;
    }
    // SPEECH path: the service reports elapsed milliseconds inside the utterance; the
    // duration estimate is the same word-count model the queue uses.
    const estMs = Math.max(300, utteranceSeconds(u, this.snap.rate) * 1000);
    return Math.max(0, Math.min(0.95, this.positionMs / estMs));
  }

  private onEvent(ev: NativePlaybackEvent) {
    if (ev.type === 'utterance') {
      const wasActive = this.snap.status === 'playing' || this.snap.status === 'loading';
      this.queue.setIndex(ev.index);
      const sid = this.queue.current?.sectionId ?? '';
      if (this.lastSection && sid !== this.lastSection) this.sleepTimer.sectionChanged();
      this.lastSection = sid;
      this.positionMs = ev.positionMs;
      const sleptOff = wasActive && this.snap.status === 'paused'; // the sleep timer fired at the section boundary
      if (sleptOff || wasActive) this.set({});
      else this.set({ status: 'playing', error: null }); // e.g. resumed from the lock-screen card
      this.scheduleProgress(false);
    } else if (ev.type === 'position') {
      this.positionMs = ev.positionMs;
    } else if (ev.type === 'gap') {
      // A chunk ended before the next covered chunk (cached audio is exhausted):
      // fetch through beforePlay and resume from the gap index. Offline, play()
      // pauses cleanly here and resumes on reconnect (D17) — no voice switch.
      this.queue.setIndex(ev.index);
      void this.play();
    } else if (ev.type === 'ended') {
      if (this.progressTimer) { clearTimeout(this.progressTimer); this.progressTimer = null; } // a pending "still reading" report must not arrive after "finished"
      this.set({ status: 'idle' });
      if (this.meta) this.onProgress(this.meta.documentId, this.queue.index, true);
    } else if (ev.type === 'state') {
      if (ev.message === 'paused') this.set({ status: 'paused' });
      else if (ev.message === 'playing') {
        if (this.snap.status !== 'playing' && this.snap.status !== 'loading') this.set({ status: 'playing', error: null });
      } else if (ev.message === 'stopped') this.set({ status: 'idle' });
      else if (ev.message === 'loaded') this.set({ status: 'paused', error: null });
    } else if (ev.type === 'queueNext' || ev.type === 'queuePrevious') {
      const direction = ev.type === 'queueNext' ? 'next' : 'previous';
      if (this.onQueueNavigation && this.meta) this.onQueueNavigation(direction, this.meta.documentId);
      else if (direction === 'next') this.nextSection();
      else this.previousSection();
    } else if (ev.type === 'error') {
      this.set({ status: 'error', error: ev.message ?? 'Playback failed.' });
    }
  }

  private build(p: Pick<PlayerState, 'status' | 'rate' | 'volume' | 'voiceId' | 'error'>): PlayerState {
    const u = this.queue.current ?? null;
    return {
      documentId: this.meta?.documentId ?? null,
      index: this.queue.index,
      length: this.queue.length,
      utterance: u,
      title: this.meta?.title ?? '',
      sectionTitle: u && this.meta ? this.meta.sectionTitles[u.sectionId] ?? '' : '',
      engine: this.engineKindFor(this.queue.index),
      sleep: this.sleepTimer.setting,
      remainingSeconds: this.queue.remainingSeconds(p.rate),
      totalSeconds: this.queue.totalSeconds(p.rate),
      ...p,
    };
  }
  private set(p: Partial<Pick<PlayerState, 'status' | 'rate' | 'volume' | 'voiceId' | 'error'>>) {
    // Carry over only the settings a caller can change; everything else (document,
    // index, length, utterance, time left) is read fresh from the queue, exactly like
    // the web controller does.
    const { status, rate, volume, voiceId, error } = { ...this.snap, ...p };
    this.snap = this.build({ status, rate, volume, voiceId, error });
    this.listeners.forEach((l) => l());
  }

  private scheduleProgress(now: boolean) {
    if (!this.meta) return;
    const send = () => { if (this.meta) this.onProgress(this.meta.documentId, this.queue.index, false); };
    if (now) {
      if (this.progressTimer) { clearTimeout(this.progressTimer); this.progressTimer = null; }
      send();
      return;
    }
    if (this.progressTimer) return;
    this.progressTimer = setTimeout(() => { this.progressTimer = null; send(); }, this.progressDelayMs);
  }

  private call(method: string, args: Record<string, unknown> = {}): Promise<unknown> {
    const api = deps.audio();
    if (!api) return Promise.reject(new Error('The Finishora audio session is not available in this build.'));
    return api.call(method, args);
  }

  /** Fire-and-forget command: the session may be gone or busy; the snapshot must never break. */
  private fire(method: string, args: Record<string, unknown> = {}) {
    this.call(method, args).catch(() => { /* session unavailable: nothing the UI can do */ });
  }
}
