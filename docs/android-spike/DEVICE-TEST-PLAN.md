# DEVICE-TEST-PLAN — Finishora Capacitor 9 spike

Status: the checklist the go/no-go review consumes. Every check is run against the
CI-produced signed release AAB (never a locally built debug APK — the spike's only
valid success evidence is the CI artifact, see `GO-NO-GO.md`). Expected failures are
not failures of the plan: they are spike evidence and are marked as such.

## 0. Prerequisites

- **The AAB**: download `android-spike-release-aab` from the green `android-spike`
  workflow run on `spike/android-finishora-cap9`. Note the run's bundle
  SHA-256 (step summary / `android-spike-evidence` artifact) and put it in the results
  table.
- **Install**: the AAB is signed with the throwaway keystore whose secrets the run
  used. Convert and install with bundletool:
  ```
  java -jar bundletool.jar build-apks \
    --bundle=app-release.aab --output=spike.apks --mode=universal \
    --ks=spike-release.keystore --ks-key-alias="$SPIKE_KEY_ALIAS"
  java -jar bundletool.jar install-apks --apks=spike.apks
  ```
- **Devices**: at minimum one Android 14+ (typed foreground + POST_NOTIFICATIONS path)
  and one Android 8-11 device (backup-exclusion verification, D20). en-NG locale check
  runs on either.
- **Server**: the production Worker is untouched by the spike, so every server-side
  expectation below matches today's web behavior exactly.

## 1. Boot and shell (D1-D3)

| # | Check | Expected |
| --- | --- | --- |
| D1 | Install + first launch | App opens; WebView renders the earshelf UI; no Capacitor errors in `adb logcat`. First launch shows the honest PWA-migration notice (web/PWA library does not auto-migrate; sign in to sync, export/re-import local-only books); dismissing it keeps it dismissed. |
| D2 | Share intake | Share a URL/PDF/EPUB/image into the app → import flow receives it (files are copied into private storage first; no storage permission prompt ever appears). |
| D3 | Native picker | Import from device via the picker → same result; cancel leaves no state. |

## 2. Diagnostics plumbing (D4-D6)

Settings → "Finishora shell diagnostics":

| # | Check | Expected |
| --- | --- | --- |
| D4 | Secure-store roundtrip | Write/read/clear succeeds (Keystore-backed); survives force-stop. |
| D5 | No steering surface | There is no generic open-URL/Custom-Tab path in the shell: no control anywhere opens a checkout, portal, or external purchase page (see D19). |
| D6 | Speech probe | `speechProbe` reports recognizer availability, TTS engine(s), voices; RECORD_AUDIO is requested here and only here — accept once, and the probe returns real data; deny → `micPermission: denied`, no crash, everything else works. |

## 3. Auth mapping (D7-D10) — read with AUTH-MAP.md §2-§5

| # | Check | Expected |
| --- | --- | --- |
| D7 | In-WebView email/password sign-in against production | **EXPECTED FAILURE (evidence, not a bug):** Better Auth rejects the `https://localhost` origin (not in `trustedOrigins`). Capture the exact error text — this is the AUTH-P0 justification. |
| D8 | Secure-store restore (never localStorage) | With a token in the Keystore-backed secure store (seeded via a signed-in session on the device or the diagnostics roundtrip), clear WebView storage → next boot restores the token from the secure store into MEMORY only; the `better-auth-bearer-token` key is absent from localStorage (verify via diagnostics/WebView inspection); API calls work again without re-sign-in (web-only flows). Any token found in localStorage is a FAIL. |
| D9 | Sign-out | Sign-out clears memory, the secure store, and any localStorage residue — the secure-store read confirms empty and the next boot is signed out. |
| D10 | Token rotation (AUTH-P3) | After any token rotation, the next API call mirrors the fresh token; the store holds the rotated value (dedupe by last-seen). |

## 4. Playback — device voice (D11-D14)

| # | Check | Expected |
| --- | --- | --- |
| D11 | Import + open a document, press play (device voice) | Speech starts; the reader highlight tracks sentences; the status bar shows the document. First play on Android 13+ shows the POST_NOTIFICATIONS prompt. |
| D12 | Lock-screen card | Screen off → ONE lock-screen card with title/section, the book's shelf cover as artwork top-left and card colour following it, previous–pause–next (prev/next pick the behind/next book in the listening queue, or section when not playing from the queue), and a stable estimated seekbar in SPEECH mode (scrub lands on the utterance at that estimate; AUDIO shows real chunk position). Play/pause from the card works (SPEECH path: playWhenReady translation). |
| D13 | Background persistence (30+ min) | Long device-voice listen with the screen off does not stop (WAKE_LOCK + foreground service); no crash in logcat. |
| D14 | Audio focus | Incoming call / another app's audio pauses playback; headphones unplug pauses; focus return resumes only by user action. |

## 5. Playback — natural voice (D15-D18)

| # | Check | Expected |
| --- | --- | --- |
| D15 | Server-voice playback | With server voice enabled and a plan that allows it, audio chunks play through the session; the highlight tracks chunk timestamps, not estimates. |
| D16 | Chunk gap resume | While streaming long documents, a chunk boundary with no next chunk yet shows loading, then resumes at the right sentence (the `gap` protocol + `beforePlay` fetch). No skip, no repeat. |
| D17 | Offline natural voice | Kill network mid-listen → already-cached chunks keep playing; at the first missing chunk playback PAUSES CLEANLY at that sentence with a "paused — will resume when you're back online" notice. The voice must NOT switch to the device voice. Restore network → playback resumes automatically from the same sentence. An explicit pause while waiting cancels the auto-resume. |
| D18 | Controls | Rate change applies to the current sentence (device voice) or immediately (audio path); voice change affects the device voice; sleep timer (minutes) pauses on schedule; `end-of-section` pauses at the next section boundary the session reports. |

## 6. Billing (D19)

| # | Check | Expected |
| --- | --- | --- |
| D19 | Consumption-only billing | NO Creem checkout, billing portal, "See plans"/upgrade action, or steering copy is reachable anywhere in the shell (Settings shows plan status only; locked-feature notes have no purchase action). Entitlements earned elsewhere sync down and work. No Play Billing prompt ever appears. |

## 7. Storage, backup, transfer (D20-D21)

| # | Check | Expected |
| --- | --- | --- |
| D20 | Cloud backup rules (Android 8-11 device) | `adb shell bmgr` backup/restore roundtrip: `files/secure-store.json`, `files/spike-shares/`, the secure shared-pref, and the WHOLE `app_webview/` tree (localStorage + IndexedDB) are excluded per `backup_rules.xml`. The bearer token and all sensitive authentication material must NEVER appear in a backup on any Android version — finding one is a FAIL, not evidence. After restore the app boots signed out and signs in again; the library returns via account sync / export. |
| D21 | Device transfer (Android 12+ device) | Cloud backup AND device-to-device transfer exclude the secure store, share-intake copies, the secure shared-pref, and the whole `app_webview/` tree per `data_extraction_rules.xml`. There is NO token restore from backup or transfer: after restore the app boots signed out (the AndroidKeyStore key is not transferable), signs in again, and the library returns via account sync / export. D8's secure-store restore applies only to the same install (e.g. cleared WebView storage, D24 upgrade), never to a restored/transferred device. |

## 8. Release-build sanity (D22-D23)

| # | Check | Expected |
| --- | --- | --- |
| D22 | R8 release build behaves | The AAB is the R8-minified build: exercise import, playback, diagnostics — no ClassNotFoundException / missing-resource crashes. If any appears, cross-check the `android-spike-r8-mapping` artifact for what was stripped (proguard-rules.pro owns the keep rules). |
| D23 | Manifest expectations | `adb shell dumpsys package app.wellsapps.finishora.spike` shows exactly the allowlisted permissions in PERMISSIONS.md (six declared + Media3 ACCESS_NETWORK_STATE + AndroidX signature guard) and the exported mediaPlayback PlaybackService with the Media3 session intent-filter. CI's merged-manifest audit must agree. |

## 9. Upgrade (D24)

| # | Check | Expected |
| --- | --- | --- |
| D24 | Upgrade over existing install | Install spike build N (versionCode 1), sign in (preview path), import a document, start playback state, then install build N+1 (versionCode 2, same throwaway keystore) OVER it with `adb install -r` / bundletool — no uninstall. Expected: library, settings, secure-store token and progress survive; app boots signed-in (memory restore), playback works, no migration crash in logcat. Repeat with a build whose WebView storage was cleared pre-upgrade: still signed-in via secure store (same install — this is not a backup restore; contrast D20/D21). A signature mismatch must fail the install loudly, never silently wipe data. |

Automated coverage alongside D24: QueueModel JVM tests and the native
node:test suites (auth diversion, D17 pause/resume, D19 gate) run in CI;
the on-device upgrade itself is manual evidence until an emulator/device
farm exists.

## 10. Recording results

- One row per check: result (pass/fail/expected-failure), device + Android version,
  build SHA-256, notes/logcat excerpts.
- The go/no-go review reads the results against the gates in `GO-NO-GO.md`; D7 (origin
  rejection) and App-Links auto-verify failure are EXPECTED evidence, all other
  failures are gate inputs. Until this table is filled from real devices, the device
  gate is PENDING and no GO claim may be made.

### Partial smoke evidence — TECNO SPARK 20, 2026-12-20 (throwaway-key APK, smoke only)
- Paste-text device-voice narration continued on lock screen >5 min: PARTIAL PASS (D1/D11 subset; 30-min gate still pending, same-key build required).
- Login failed-to-fetch: EXPECTED (D7 AUTH-P0 origin rejection).
- Book upload via WebView file input: FAIL — page reload, stuck splash, narration continued. Fix: native SAF picker + boot timeouts.
- Lock-screen player/notification pause-stop: FAIL — no card. Fix: mirror MediaItem metadata once, MediaStyle fallback actions, fresh channel, permission at activate.
- Same-key build retest 2026-12-20: book upload PASS (native SAF picker). Link import FAIL signed-out — server article endpoint rejects Capacitor origin (AUTH-P0); fix: native fetchUrl plugin path, no CORS/sign-in.
- Lock-screen progress bar swung back/forth during TTS (silence-mirror loop position). Fix: session player reports indeterminate duration + monotonic elapsed, no seekbar in SPEECH mode. (Superseded by the estimated-seekbar design below — the seekbar returns, stable.)
- Lock-screen card screenshot evidence (TECNO SPARK 20, 2026-12-20): the card
  WORKS — title "Chapter 3", previous + pause controls present. Design
  feedback from the same screenshot: artwork slot top-left was blank, only
  previous + pause showed (no next), and there was no seekbar. Wanted: the
  book's cover artwork top-left, card theme following the book colour /
  in-app branding, pause centred with previous left and next right picking
  the next/behind book in the shelf/queue, and a stable estimated-progress
  seekbar (not removed).
- Lockscreen player design implemented after that screenshot (same spike
  branch, awaiting same-key device retest): web passes the shelf cover
  palette/motif/seed (`coverFor`) + estimated duration on `loadDocument`;
  native redraws the typographic cover as a PNG bitmap (`CoverArt`) into
  `MediaMetadata` artworkData (+ cache-file artworkUri), fallback
  notification largeIcon + `setColor(coverBg)`/colorized. Session player
  advertises previous/next in both modes (previous–pause–next); presses
  emit `queueNext`/`queuePrevious` and the web queue handler advances the
  listening queue as skipped / goes back one book (section navigation when
  the playing document is not the queue's current item; notice + keep
  playing at the queue ends). SPEECH seekbar is a stable estimate (words
  at 160 wpm / rate + pauses, cumulative per utterance), position
  monotonic and capped at the utterance end, scrub maps to the utterance
  at that estimate; AUDIO chunk position/duration/seek unchanged.
  Retest on device: cover top-left matches the shelf cover for the same
  book, card tint follows it, prev/next change book from the lock screen,
  seekbar advances without swinging and scrubbing lands near the spoken
  place. D12/D13 gates remain pending until that retest + 30-min run.
