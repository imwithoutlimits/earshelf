# MEDIA3-DESIGN — the unified media session (WellGems Capacitor 9 spike)

Status: feasibility-spike evidence for the draft PR. This document describes the
audio architecture as it IS on the branch, the event protocol, and every known
simplification the go/no-go review should read consciously. Nothing here changes
the web build or the server.

## 0. The problem this design answers

WellGems has two voices: server-rendered natural-voice parts (fetched from
`/v1/tapestry/narrate`, cached in IndexedDB) and the device's own
TextToSpeech. On the web both run inside the page (`apps/tapestry/src/audio.ts`)
and the browser owns the lock-screen card through `navigator.mediaSession` — kept
alive by a very quiet hum (`@wells/audio-player/src/lockscreen.ts`) because the
page goes silent between parts and between passages. In an Android WebView,
background playback and a system media card are NOT free: the tab can be frozen,
and the browser MediaSession API is not wired to the OS session. The spike's
answer is ONE native Media3 MediaSessionService that owns both voice paths, so
there is exactly one lock-screen card, one notification and one audio-focus
owner — and no hum is needed, because the session itself keeps the card.

## 1. Architecture on the branch

```
WebView (apps/tapestry web build)
  audio.ts  createPlayer()  ── selects ──▶ NativePlayerController (src/native/nativePlayer.ts)
  web build: Player (browser engines, unchanged)          shell: WellGemsAudio plugin calls
        │                                                            │ (window.Capacitor)
        │                                                            ▼
        │                                            audio/WellGemsAudioPlugin.java
        │                                                            │ submit()
        │                                                            ▼
        │                                            audio/PlaybackService.java
        │                                  (MediaSessionService, media3 1.8.0)
        │                                       │                   │
        │                             AUDIO: ExoPlayer playlist   SPEECH: NativeSpeech
        │                             (staged natural parts)       (Android TextToSpeech)
        ▼                                       │                   │
  playbackEvent ("position"/"boundary"/"gap"/"ended"/"state"/"error"/"queueNext"/"queuePrevious") ──▶ back to the WebView
```

- **One service, one session.** `PlaybackService extends MediaSessionService`
  builds one `MediaSession` around one `ExoPlayer`. Declared in
  `AndroidManifest.xml` with `android:exported="true"` (the standard Media3
  declaration, so system controllers can bind) and
  `android:foregroundServiceType="mediaPlayback"`.
- **One passage at a time.** The web layer owns the passage QUEUE — Wells,
  repeat, shuffle, the quiet beat (`passageGapMs`), the sleep timer — and hands
  the session the current passage (`loadPassage`). When the session reports
  `ended`, the web layer decides what plays next, exactly as it does on the web.
- **Commands travel one way** (JS → plugin → service) via
  `PlaybackService.submit(context, command, startForeground)`. ONLY `play` may
  start the foreground service. Configuration commands (`activate`,
  `loadPassage`, `setParts`, `setPart`, `setRate`, `seekPart`, `seekChar`) never
  start it; if the service does not exist yet they queue in order and apply when
  a later play creates it. `activate()` is a deliberate no-op warm-up
  acknowledgement that only asks for the notification permission.
- **Events travel the other way.** The plugin installs a single `EventSink` in
  `load()`; the service emits on the main thread and the WebView receives them
  as `playbackEvent` events (see §3).

## 2. The two voice paths inside one session

### AUDIO path — natural-voice parts through an ExoPlayer playlist

- Parts are fetched, cached and looked up by the **web layer** exactly as on the
  web (`fetchRow`: IndexedDB first, then the same Worker call with the same
  auth, then cached again). Each fetched `Blob` is base64-encoded and staged
  natively with `setPart {index, part:{dataB64, durationMs, verses}}`;
  `WellGemsAudioPlugin` writes it into `cacheDir/spike-audio/part-<uuid>` off the
  main thread.
- `play {engine:'natural', partIndex, partPosMs}` makes the service build a
  Media3 **playlist** of every contiguous staged part from `partIndex` on and
  play it from `partPosMs`. Parts the web layer stages while the playlist is
  running (`lookahead`, five ahead) are **appended** to it, so consecutive parts
  join without a seam — the native answer to the web player's MediaSource stream.
- When the playlist ends with no further staged part, the service emits `gap
  {partIndex}` and waits; the web layer fetches (or finds cached) that part,
  stages it and calls `play` again. No player-side guessing.

### SPEECH path — Android TextToSpeech with a silence mirror

- `NativeSpeech` reads the passage (from the requested word) as ONE utterance
  and reports word ranges through `onRangeStart` (API 26+, the spike's minSdk),
  which the service turns into `boundary {charPos}` events — a real word
  position, better than the web's `onboundary`. Pause stops the utterance and
  remembers the word; resume reads on from it, like the web player.
- There is no real Media3 timeline for TTS, so the service mirrors onto an
  in-memory one-second silent WAV looped through the session player
  (`playWhenReady = TTS speaking`). Nothing is staged, so mirror staging cannot
  fail; if the mirror player still errors, speech continues and the service posts
  its own persistent foreground notification (same id/channel Media3 uses) plus
  manual audio focus.
- That mirror is what keeps ONE lock-screen card, ONE notification and ONE
  audio-focus owner across both paths. Presses on the card (and audio-focus
  loss, headphone unplug) arrive as `playWhenReady` changes; programmatic mirror
  changes are suppressed for 300 ms (`mirrorSuppressedUntil`) so the mirror
  never talks back to itself.

## 3. The JS↔native protocol

Commands (`WellGemsAudioPlugin`, plugin name `WellGemsAudio`):

| Method | Args | Effect |
| --- | --- | --- |
| `activate` | — | Notification permission request only; never starts the foreground service. |
| `loadPassage` | `key, title, wellName, text` | Stop current state; the passage the card describes and the device voice reads. |
| `setParts` | `parts[{url?, dataB64?, durationMs, verses[{n,startMs}]}]` | Replace the staged parts (staged off-thread). |
| `setPart` | `index, part{…}` | Add/replace one part; appended to a running playlist when contiguous. |
| `play` | `engine, partIndex?, partPosMs?, fromChar?` | Natural: play that staged part (a missing one is reported as `gap`). Device: read from `fromChar`. The one command that may start the foreground service. |
| `pause` / `stop` | — | Pause everything / full reset. |
| `seekPart` | `partIndex, partPosMs` | Seek inside the natural voice (in the running playlist, or by rebuilding it). |
| `seekChar` | `charPos` | Device voice: there is no TTS timeline, so this re-reads from that word. |
| `setRate` | `rate` | Applies to ExoPlayer immediately; re-reads the current word on the device voice; rescales the estimated timeline. |
| `describeVoices` / `getState` | — | Diagnostics: device voices + the selected one; service running flag. |

Events (`playbackEvent`): `{type, state?, engine?, partIndex?, positionMs?, durationMs?, elapsedMs?, totalMs?, charPos?, message?}`
(`-1` / absent means "not applicable"):

| type | Meaning | JS reaction (`NativePlayer.onEvent`) |
| --- | --- | --- |
| `position` | Where the voice is: natural = part-relative ms plus elapsed/total; device = estimated ms into the passage | Natural: `charAt(t, part, offsets, …)` from `@wells/scripture` gives the highlighted word (same model as the web player). Updates `elapsed/total/charPos/progress`; ticks listening time and the sleep timer. |
| `boundary` | Device voice reached character `charPos` | Move the highlight (`charPos`, `progress`). |
| `gap` | The natural-voice playlist ended before the next staged part | Fetch (or read from cache) that part, stage it, `play` again. If it cannot be fetched: **D17** — a lost connection mid-passage pauses cleanly and resumes on `online`; any other failure falls back to the device voice with the web player's own `whyNot` note (Kokoro retry first, as on the web). |
| `ended` | The passage finished | The web layer's `finished()`: well progress, the quiet beat when "silence between passages" is on, repeat/shuffle, then the next passage — or stop at the end of the queue. |
| `state` | `loaded` / `playing` / `paused` / `stopped` | A `paused` from the card/focus runs the same bookkeeping as an in-app pause (remember the word / part); `playing` from the card resumes. |
| `error` | Player or TTS failure | Device: mark `voiceless` and keep time so the passage still ends; natural: the D17 rule above. |
| `queueNext` / `queuePrevious` | Lock-screen next/previous-passage buttons | `next()` / `prev()` — the same as the in-app buttons (previous restarts the passage after 3 s, otherwise goes back one). |

## 4. What the web layer keeps owning

The web layer keeps everything that is not sound: the passage queue and Well
grouping (`append`, `enqueue`, `moveWellGroup`, `removeWellGroup`), repeat /
shuffle / the quiet beat, the sleep timer, listening-time logging (`logListen`),
well progress (`setProgress`), voice preferences and rate persistence, the
narration cache and `saveOffline`. Every screen keeps using the same `player`
surface (`audio.ts` picks `NativePlayer` inside the shell), so no screen changed
for the player itself.

## 5. Known simplifications (read before the go/no-go review)

1. **No loudness signal** — `getLevel()` is an estimate that follows the words
   (the web player's own rule), not a real energy stream.
2. **Device-voice seekbar is an estimate** — TTS exposes no timeline; the card
   shows words at 2.5 × rate per second (the web player's own model), anchored at
   the last word the engine reported and held monotonic. Scrubbing re-reads from
   the word at that estimate.
3. **The silence mirror is a one-second loop**. If the mirror player errors on a
   device, the voice still plays and the fallback foreground notification keeps
   the card up (manual focus, no mirror).
4. **Parts cross the bridge as base64** — a part is under a megabyte, so this is
   spike fidelity; a large-part path (a file URL the WebView writes to) is a
   post-go item if it proves slow on low-end phones.
5. **Sleep timer and quiet beat live in the web layer** — they pause through the
   normal `pause` command; the session card reflects it. The quiet beat keeps the
   card because the service stays alive with the passage loaded (paused state).
6. **Service start is playback-only** — `activate`/`loadPassage`/`setPart`/`setRate`
   never start the foreground service (they queue). The device-test plan checks no
   notification appears before the first play.
7. **One passage in the session** — the cross-passage queue stays in the web
   layer; the card's previous/next buttons reach it via `queueNext`/`queuePrevious`.
8. **The ambient soundscape stays in the WebView** (`ambient.ts`, Web Audio).
   Only the voice is native; whether the soundscape is audible with the screen
   off while the foreground service holds the process is a device-test question
   (D15), not something this design guarantees.
9. **Lock-screen artwork** is the real brand mark read from the bundled web
   build (`assets/public/icons/wellsgem-icon-512.png`), with the launcher icon a
   vector placeholder (the repository is text-only).

## 6. Where things live

| Piece | File |
| --- | --- |
| Session service, mirror, ticker | `apps/tapestry/android/app/src/main/java/app/wellsapps/wellgems/spike/audio/PlaybackService.java` |
| JS bridge | `.../audio/WellGemsAudioPlugin.java` |
| Device voice | `.../audio/NativeSpeech.java` |
| Passage timeline model + JUnit tests | `.../audio/PassageModel.java`, `apps/tapestry/android/app/src/test/.../PassageModelTest.java` |
| Manifest declaration | `apps/tapestry/android/app/src/main/AndroidManifest.xml` |
| Plugin registration | `.../spike/MainActivity.java` |
| JS controller + selector | `apps/tapestry/src/native/nativePlayer.ts` (+ `nativePlayer.test.ts`) |
| Player selection | `apps/tapestry/src/audio.ts` (`createPlayer`) |
| Unit tests | `npm test` (node:test, `nativePlayer.test.ts`, `nativeAuth.test.ts`, `consumptionOnly.test.ts`) and `:app:testReleaseUnitTest` (PassageModel) in CI |
