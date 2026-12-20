# MEDIA3-DESIGN — the unified media session (Finishora Capacitor 9 spike)

Status: feasibility-spike evidence for the private draft PR. This document describes
the audio architecture as it IS on the branch (including what was fixed in spike work
item 6), the event protocol, and every known simplification the go/no-go review should
read consciously. Nothing here changes the web build or the server.

## 0. The problem this design answers

earshelf has two voices: server-rendered audio chunks (natural voice, fetched from the
TTS endpoints) and the device's own TextToSpeech. On the web both run inside the page
and the browser owns the lock-screen card. In an Android WebView, background playback
and a system media card are NOT free: the WebView tab can be frozen, and the browser
MediaSession API is not wired to the OS session by default. The spike's answer is ONE
native Media3 MediaSessionService that owns both voice paths, so there is exactly one
lock-screen card, one notification and one audio-focus owner.

## 1. Architecture on the branch

```
WebView (apps/earshelf web build)
  hooks.ts  createPlayer()  ── selects ──▶ NativePlayerController (src/native/nativePlayer.ts)
  web build: PlayerController (browser engines, unchanged)   shell: FinishoraAudio plugin calls
        │                                                           │ (window.Capacitor)
        │                                                           ▼
        │                                              audio/FinishoraAudioPlugin.java
        │                                                           │ submit()
        │                                                           ▼
        │                                              audio/PlaybackService.java
        │                                   (MediaSessionService, media3 1.8.0)
        │                                        │                   │
        │                              AUDIO: FinishoraPlayer      SPEECH: NativeSpeech
        │                              (media3 ExoPlayer)          (Android TextToSpeech)
        ▼                                           │                   │
  playbackEvent ("utterance"/"position"/"gap"/"ended"/"state"/"error") ──▶ back to the WebView
```

- **One service, one session.** `PlaybackService extends MediaSessionService` builds one
  `MediaSession` around one `FinishoraPlayer` (a thin ExoPlayer wrapper). Declared in
  `AndroidManifest.xml` with `android:exported="false"` and
  `android:foregroundServiceType="mediaPlayback"` — no other app binds to it.
- **Commands travel one way** (JS → plugin → service). Every plugin method hands a
  `Runnable` to `PlaybackService.submit(context, ...)`, which runs the existing service
  on its main thread or starts the service first and queues the command. `activate()`
  (called from `prime()` on a tap) submits an empty command purely to warm the service
  and audio focus before anything is awaited.
- **Events travel the other way.** The plugin installs a single `EventSink` in `load()`;
  the service emits on the main thread and the WebView receives them as
  `playbackEvent` events (see §3).

## 2. The two voice paths inside one session

### AUDIO path — server chunks via ExoPlayer
- Chunks arrive from the web layer as either an `https` CDN URL or an IndexedDB copy
  handed over as base64; `FinishoraAudioPlugin.stageChunks()` writes base64 copies into
  `cacheDir/spike-audio/chunk-<uuid>` off the main thread before the session is updated.
- Each chunk carries `items: [{index, startMs}]` — the utterance indices it covers and
  where each starts inside the audio. A 500 ms ticker maps player position back to the
  utterance index (`utteranceAt`) and emits `utterance` when it crosses a boundary, so
  the reader highlight tracks the real audio.
- When a chunk ends: the next covered chunk plays, or the service emits `gap` and waits
  — the web layer fetches more audio through the SAME `beforePlay` hook the web player
  uses, then calls `play({from: index})` to resume. No player-side guessing.

### SPEECH path — Android TextToSpeech with a silence mirror
- `NativeSpeech` drives the words: speak utterance, wait for `onDone`, apply the
  per-utterance pause scaled by rate, advance. There is no real Media3 timeline for
  TTS, so the service instead generates a zero-volume 8 kHz mono 8-bit WAV (600 s) into
  the cache and loops it through the session player, mirroring TTS state onto it
  (`playWhenReady = TTS speaking`).
- That mirror is what keeps ONE lock-screen card, ONE notification and ONE audio-focus
  owner across both paths — the whole point of the spike.
- Presses on the card/notification (and audio-focus loss, headphone unplug) arrive as
  `playWhenReady` changes; the service translates them onto the TTS path. Programmatic
  mirror changes are suppressed for 300 ms (`mirrorSuppressedUntil`) because media3
  posts player listeners asynchronously — without that window the mirror would talk
  back to itself.
- Switching engines is decided by chunk coverage: `playFrom(index)` plays the chunk
  covering the index, else speaks. The JS side mirrors the same rule
  (`NativePlayerController.engineKindFor`) so the snapshot's `engine` field matches.

## 3. The JS↔native protocol

Commands (`FinishoraAudioPlugin`, plugin name `FinishoraAudio`):

| Method | Args | Effect |
| --- | --- | --- |
| `activate` | — | Start/warm the session service (audio focus ready). |
| `loadDocument` | `documentId, title, author, utterances[{spoken, pauseAfterMs, blockId, sectionId, kind}]` | Stop current state, load the queue, show the paused card. |
| `setChunks` | `chunks[{url?, dataB64?, items[{index,startMs}], durationMs}]` | Stage cache copies off-thread, then hand the list to the session (sorted by first index). |
| `play` | `from?` | `playFrom(from)` — picks audio or speech for that index. |
| `pause` / `stop` | — | Pause everything / full reset (`stopAllInternal`). |
| `setRate` | `rate` | Applies to ExoPlayer immediately; re-speaks the current sentence so the device voice applies it right away, like the web voice. |
| `setVoice` | `voice?` | Selects the installed TTS voice by name. |
| `seekSeconds` / `skipTo` | `seconds` / `index` | Queue math on the native QueueModel; plays if started, otherwise emits `utterance` so the UI follows. |
| `getState` | — | Synchronous snapshot (`status/index/length/playing`) — spare; the JS side is event-driven. |

Events (`playbackEvent`, `{type, index, positionMs, message}`):

| type | Meaning | JS reaction (NativePlayerController) |
| --- | --- | --- |
| `utterance` | The spoken/played position entered utterance `index` | Move the web-side queue index, tick the sleep timer on section change, report progress (1.5 s throttle), keep `playing` — and adopt `playing` if the card resumed while the WebView thought it was paused |
| `position` | Position tick (chunk-relative in AUDIO, utterance-elapsed in SPEECH) | Update the animation fraction |
| `gap` | A chunk ended before the next covered chunk | Run `beforePlay(index)` (fetch), then `play({from: index})` |
| `ended` | Document finished | `idle`, report completed progress once |
| `state` | `loaded` / `playing` / `paused` / `stopped` | Reconcile the snapshot (no fighting: `loaded` lands as `paused`) |
| `error` | Player or TTS failure | Surface `message`, status `error` |

## 4. What the web layer keeps owning

The web layer keeps its existing queue (`PlaybackQueue` from `packages/audio-player`):
paragraph/section navigation, approximate seek, remaining/total time estimates, and the
sleep timer (real `SleepTimer`, so `end-of-section` semantics are identical). The
native `QueueModel` duplicates the index math for the notification timeline; the JS
side is the UI source of truth and `play({from})`/`skipTo({index})` re-sync the session
after any web-side move. `onProgress`, `beforePlay`, artwork and rate/volume semantics
are byte-for-byte the web player's surface, so no screen changed.

## 5. Known simplifications (read before the go/no-go review)

1. **No loudness signal** — `getLevel()` returns 0 in the shell; the waveform animation
   stays flat on Android. The native session exposes no energy stream.
2. **Speech-path position is estimated** — TTS exposes no timeline; the JS fraction
   divides elapsed ms by the queue's word-count estimate. Audio-path position uses the
   chunk's own timestamps and is accurate.
3. **The silence mirror is a generated 600 s loop** — 8 kHz mono 8-bit, ~4.8 MB in
   cache, reused; it exists so the session card is real during TTS. If a device cannot
   stage it, the voice still plays (the card just may not appear).
4. **Sleep timer lives in the web layer** — it pauses through the normal `pause()`
   command; the session card reflects it.
5. **No crossfade / preloading** — chunk gaps wait for the fetch (`gap` protocol);
   a slow network is audible silence between chunks while the status shows loading.
6. **Service start is eager** — every command (including `activate` and pre-play
   `setRate`/`setVoice`) starts the session service via `startForegroundService`. The
   device-test plan checks that Android's start-foreground contract holds on idle start
   on the test devices.
7. **One document at a time** — `loadDocument` resets the session; there is no
   cross-document queue.

## 6. Where things live

| Piece | File |
| --- | --- |
| Session service, mirror, ticker | `apps/earshelf/android/app/src/main/java/app/wellsapps/finishora/spike/audio/PlaybackService.java` |
| JS bridge | `.../audio/FinishoraAudioPlugin.java` |
| ExoPlayer wrapper | `.../audio/FinishoraPlayer.java` |
| TTS engine | `.../audio/NativeSpeech.java` |
| Native queue math + JUnit tests | `.../audio/QueueModel.java` |
| Manifest declaration | `apps/earshelf/android/app/src/main/AndroidManifest.xml` (`<service>`, spike work item 6) |
| Plugin registration | `.../spike/MainActivity.java` (spike work item 6) |
| JS controller + selector | `apps/earshelf/src/native/nativePlayer.ts` (+ `nativePlayer.test.ts`) |
| Player selection | `apps/earshelf/src/hooks.ts` (`createPlayer`) |
| Unit tests | `npm test` (node:test, `nativePlayer.test.ts`) and `:app:testReleaseUnitTest` (QueueModel) in CI |
