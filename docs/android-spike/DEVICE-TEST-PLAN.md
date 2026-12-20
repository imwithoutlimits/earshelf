# DEVICE-TEST-PLAN — Finishora Capacitor 9 spike

Status: the checklist the go/no-go review consumes. Every check is run against the
CI-produced signed release AAB (never a locally built debug APK — the spike's only
valid success evidence is the CI artifact, see `GO-NO-GO.md`). Expected failures are
not failures of the plan: they are spike evidence and are marked as such.

## 0. Prerequisites

- **The AAB**: download `android-spike-release-aab` from the green `android-spike`
  workflow run on `feat/android-finishora-capacitor9-spike`. Note the run's bundle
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
  and one Android 8-11 device (backup-path differences, SP-AUTH-4). en-NG locale check
  runs on either.
- **Server**: the production Worker is untouched by the spike, so every server-side
  expectation below matches today's web behavior exactly.

## 1. Boot and shell (D1-D3)

| # | Check | Expected |
| --- | --- | --- |
| D1 | Install + first launch | App opens; WebView renders the earshelf UI; no Capacitor errors in `adb logcat`. |
| D2 | Share intake | Share a URL/PDF/EPUB/image into the app → import flow receives it (files are copied into private storage first; no storage permission prompt ever appears). |
| D3 | Native picker | Import from device via the picker → same result; cancel leaves no state. |

## 2. Diagnostics plumbing (D4-D6)

Settings → "Finishora shell diagnostics":

| # | Check | Expected |
| --- | --- | --- |
| D4 | Secure-store roundtrip | Write/read/clear succeeds (Keystore-backed); survives force-stop. |
| D5 | Custom Tabs | A test URL opens in a Custom Tab above the shell; the WebView never navigates away. |
| D6 | Speech probe | `speechProbe` reports recognizer availability, TTS engine(s), voices; RECORD_AUDIO is requested here and only here — accept once, and the probe returns real data; deny → `micPermission: denied`, no crash, everything else works. |

## 3. Auth mapping (D7-D10) — read with AUTH-MAP.md §2-§5

| # | Check | Expected |
| --- | --- | --- |
| D7 | In-WebView email/password sign-in against production | **EXPECTED FAILURE (evidence, not a bug):** Better Auth rejects the `https://localhost` origin (not in `trustedOrigins`). Capture the exact error text — this is the AUTH-P0 justification. |
| D8 | Bearer mirror restore | With a token in the secure store (seeded via a signed-in session on the device or the diagnostics roundtrip), clear WebView storage → next boot restores the localStorage bearer token from the mirror; API calls work again without re-sign-in (web-only flows). |
| D9 | Sign-out | Sign-out (web-only flow that reaches it) clears localStorage AND the mirrored copy — the diagnostics secure-store read confirms empty. |
| D10 | Token rotation (AUTH-P3) | After any token rotation, the next API call mirrors the fresh token; the store holds the rotated value (dedupe by last-seen). |

## 4. Playback — device voice (D11-D14)

| # | Check | Expected |
| --- | --- | --- |
| D11 | Import + open a document, press play (device voice) | Speech starts; the reader highlight tracks sentences; the status bar shows the document. First play on Android 13+ shows the POST_NOTIFICATIONS prompt. |
| D12 | Lock-screen card | Screen off → ONE lock-screen card with title/section; play/pause from the card works (SPEECH path: playWhenReady translation). |
| D13 | Background persistence (30+ min) | Long device-voice listen with the screen off does not stop (WAKE_LOCK + foreground service); no crash in logcat. |
| D14 | Audio focus | Incoming call / another app's audio pauses playback; headphones unplug pauses; focus return resumes only by user action. |

## 5. Playback — natural voice (D15-D18)

| # | Check | Expected |
| --- | --- | --- |
| D15 | Server-voice playback | With server voice enabled and a plan that allows it, audio chunks play through the session; the highlight tracks chunk timestamps, not estimates. |
| D16 | Chunk gap resume | While streaming long documents, a chunk boundary with no next chunk yet shows loading, then resumes at the right sentence (the `gap` protocol + `beforePlay` fetch). No skip, no repeat. |
| D17 | beforePlay failure fallback | Kill network mid-fetch → the notice "Using the device voice for now" appears and the device voice continues. Restore network → next fetch succeeds. |
| D18 | Controls | Rate change applies to the current sentence (device voice) or immediately (audio path); voice change affects the device voice; sleep timer (minutes) pauses on schedule; `end-of-section` pauses at the next section boundary the session reports. |

## 6. Billing (D19)

| # | Check | Expected |
| --- | --- | --- |
| D19 | Checkout / portal inside the shell | Creem checkout and the billing portal open in a Custom Tab; the WebView never navigates away; returning to the app refreshes the plan from the server. Purchases stay web-only (consumable-only decision, AUTH-MAP §6) — no Play Billing prompt ever appears. |

## 7. Storage, backup, transfer (D20-D21)

| # | Check | Expected |
| --- | --- | --- |
| D20 | Cloud backup rules (Android 8-11 device) | `adb shell bmgr` backup/restore roundtrip: `files/secure-store.json` and `files/spike-shares/` are excluded (SP-STO-2); the localStorage bearer token IS included — record it as the SP-AUTH-4 evidence, not as a surprise. |
| D21 | Device transfer (Android 12+ device) | Backup/restore excludes WebView storage + secure store per `data_extraction_rules.xml`; after restore the bearer mirror restores the token (D8 path). |

## 8. Release-build sanity (D22-D23)

| # | Check | Expected |
| --- | --- | --- |
| D22 | R8 release build behaves | The AAB is the R8-minified build: exercise import, playback, diagnostics — no ClassNotFoundException / missing-resource crashes. If any appears, cross-check the `android-spike-r8-mapping` artifact for what was stripped (proguard-rules.pro owns the keep rules). |
| D23 | Manifest expectations | `adb shell dumpsys package app.wellsapps.finishora.spike` shows exactly the six permissions in PERMISSIONS.md and the unexported mediaPlayback PlaybackService. |

## 9. Recording results

- One row per check: result (pass/fail/expected-failure), device + Android version,
  build SHA-256, notes/logcat excerpts.
- The go/no-go review reads the results against the gates in `GO-NO-GO.md`; D7 and the
  D20 localStorage finding are EXPECTED evidence, all other failures are gate inputs.
