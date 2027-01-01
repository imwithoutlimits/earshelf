# DEVICE-TEST-PLAN — WellGems Capacitor 9 spike

Status: the checklist the go/no-go review consumes. Every check is run against
the CI-produced signed release AAB (never a locally built debug APK — the
spike's only valid success evidence is the CI artifact, see `GO-NO-GO.md`).
Expected failures are not failures of the plan: they are spike evidence and are
marked as such. The Finishora plan adapted to WellGems: no import/picker
checks (WellGems imports nothing), no microphone probe, and the listening loops
are WellGems' (Wells, passages, both voices, the quiet beat).

## 0. Prerequisites

- **The AAB**: download `android-spike-wellgems-release-aab` from the green
  `android-spike-wellgems` workflow run on `spike/android-wellgems-cap9`. Note
  the run's bundle SHA-256 (step summary / `-evidence` artifact) and put it in
  the results table.
- **Install**: the AAB is signed with the throwaway keystore whose secrets the
  run used. Convert and install with bundletool:
  ```
  java -jar bundletool.jar build-apks \
    --bundle=app-release.aab --output=spike.apks --mode=universal \
    --ks=spike-release.keystore --ks-key-alias="$SPIKE_KEY_ALIAS"
  java -jar bundletool.jar install-apks --apks=spike.apks
  ```
  (or install the same-key `android-spike-wellgems-release-apk` artifact directly).
- **Devices**: at minimum one Android 14+ (typed foreground +
  POST_NOTIFICATIONS path) and one Android 8-11 device (backup-exclusion
  verification, D18).
- **Server**: the production Worker is untouched by the spike. For the auth
  checks that need a round-trip, deploy the preview Worker first:
  `cd workers/tapestry-api && wrangler deploy --name tapestry-api-spike --var SPIKE_TRUST_LOCALHOST:1`
  (AUTH-MAP §3). Everything server-side otherwise matches today's web behavior.

## 1. Boot and shell (D1-D3)

| # | Check | Expected |
| --- | --- | --- |
| D1 | Install + first launch | App opens; WebView renders the WellGems UI (splash, then onboarding or Home); no Capacitor errors in `adb logcat`. First launch shows the PWA-migration notice (Wells and notes saved only in the web app on this phone don't move over; sign in to sync); dismissing it keeps it dismissed. |
| D2 | Splash never sticks | Cold start, then background → resume, then a force-stop → relaunch: the splash always resolves within a few seconds (an 8 s boot timeout lets the app render with defaults if the first database read hangs). |
| D3 | No service worker, no browser card | `navigator.serviceWorker` registrations are absent in the shell; no browser "hum" audio element exists; nothing shows in the system media switcher before the first play. |

## 2. Diagnostics plumbing (D4-D6)

Profile → "WellGems shell diagnostics":

| # | Check | Expected |
| --- | --- | --- |
| D4 | Secure-store roundtrip | Write/read/clear succeeds (Keystore-backed); survives force-stop. |
| D5 | No steering surface | There is no generic open-URL/Custom-Tab path in the shell: no control anywhere opens a checkout, portal, or external purchase page (see D19). |
| D6 | Device voice + media session | `describeVoices` lists English voices and the selected one (tap again if `tts-not-ready`); "Media session" reports `not started` until the first play, `running` afterwards. "Notification permission" reports the real state. |

## 3. Auth mapping (D7-D10) — read with AUTH-MAP.md §2-§5

| # | Check | Expected |
| --- | --- | --- |
| D7 | In-WebView email/password sign-in against **production** | **EXPECTED FAILURE (evidence, not a bug):** Better Auth rejects the `https://localhost` origin (not in `trustedOrigins`). Capture the exact error text — this is the AUTH-P0 justification. |
| D7b | Sign-in against the preview Worker | The shell talks to `tapestry-api-spike` (deployed with `SPIKE_TRUST_LOCALHOST=1`): email/password sign-in and email one-time codes complete; Wells, notes and thread sync down. |
| D8 | Secure-store restore (never localStorage) | Seeded by a signed-in session on the device (D7b) or the diagnostics roundtrip (D4). Clear ONLY the WebView storage (Android 11+: Settings → Apps → WellGems Spike → Storage → "Manage space" / clear WebView data; older devices: the D22 pre-upgrade clear) — not "Clear data", which wipes the secure store too. Next boot restores the token from the secure store into MEMORY only; the `better-auth-bearer-token` key is absent from localStorage (verify via Chrome remote debugging is disabled on release builds, so rely on the diagnostics secure-store read); API calls work again without re-sign-in. Any token found in localStorage is a FAIL. |
| D9 | Sign-out | Sign-out clears memory, the secure store, and any localStorage residue — the secure-store read confirms empty and the next boot is signed out. |
| D10 | Token rotation (AUTH-P3) | After any token rotation, the next API call mirrors the fresh token; the store holds the rotated value (dedupe by last-seen). |

## 4. Listening — device voice (D11-D14)

| # | Check | Expected |
| --- | --- | --- |
| D11 | Open a passage or Well and press play (device voice) | The passage is read; the word highlight follows the voice (`boundary` events). First play on Android 13+ shows the POST_NOTIFICATIONS prompt — and no notification appears before it. |
| D12 | Lock-screen card | Screen off → ONE lock-screen card: passage title, the Well's name, the WellGems mark as artwork, previous–pause–next, and a stable estimated seekbar that advances word by word and never swings back. Play/pause from the card works; resume reads on from the same word. |
| D13 | Background persistence (30+ min) | Long device-voice listen (a whole Well, "repeat all") with the screen off does not stop (WAKE_LOCK + foreground service); no crash in logcat. |
| D14 | Audio focus | Incoming call / another app's audio pauses reading; headphones unplug pauses; focus return resumes only by user action (from the card). |

## 5. Listening — natural voice (D15-D18)

| # | Check | Expected |
| --- | --- | --- |
| D15 | Natural-voice playback | With the natural voice chosen and a narratable translation (WEB, KJV, ASV…), parts play through the session; consecutive parts join without an audible seam; the word highlight follows the verse timings. Note whether the ambient soundscape (if on) stays audible with the screen off (MEDIA3-DESIGN §5.8). |
| D16 | Part-gap resume | A long passage whose later parts are still being made: at the end of the staged parts the card shows loading, then reading continues at the right verse (`gap` → fetch → `play`). No skip, no repeat. |
| D17 | Offline natural voice | Kill the network mid-passage → already-cached parts keep playing; at the first missing part reading PAUSES CLEANLY with "Paused — … will resume when you're back online". The voice must NOT switch to the device voice. Restore the network → reading resumes automatically from that part. An explicit pause while waiting cancels the auto-resume. (Starting a passage offline with nothing cached still falls back to the device voice with the "offline" note — that is the web behavior.) |
| D18 | Controls | Rate change applies at once (natural) / from the current word (device); the quiet beat ("silence between passages") keeps the card between passages; repeat one / repeat all / shuffle behave as on the web; the sleep timer pauses on schedule; next/previous from the card move through the queue. |

## 6. Billing (D19)

| # | Check | Expected |
| --- | --- | --- |
| D19 | Consumption-only billing | NO Creem checkout, billing portal, "See plans" or upgrade action is reachable anywhere in the shell: Profile's plan sheet shows plan status only; the locked-feature sheets (study guide, original language, related passages), the `UpgradeNote` line, the Together vaults panel and the Dramatized pill have no purchase action. Entitlements earned elsewhere sync down and work. No Play Billing prompt ever appears. |

## 7. Storage, backup, transfer (D20-D21)

| # | Check | Expected |
| --- | --- | --- |
| D20 | Cloud backup rules (Android 8-11 device) | `adb shell bmgr` backup/restore roundtrip: `files/secure-store.json` and the WHOLE `app_webview/` tree (localStorage + IndexedDB) are excluded per `backup_rules.xml`. The bearer token must NEVER appear in a backup — finding one is a FAIL, not evidence. After restore the app boots signed out and signs in again; the library returns via account sync. |
| D21 | Device transfer (Android 12+ device) | Cloud backup AND device-to-device transfer exclude the secure store and the whole `app_webview/` tree per `data_extraction_rules.xml`. There is NO token restore from backup or transfer; after restore the app boots signed out, signs in again, and the library returns via account sync. |

## 8. Release-build sanity (D22-D23)

| # | Check | Expected |
| --- | --- | --- |
| D22 | Upgrade over existing install | Install spike build N (versionCode 1), sign in (preview path), open a Well, start reading, then install build N+1 (versionCode 2, same throwaway keystore) OVER it with `adb install -r` / bundletool — no uninstall. Expected: Wells, settings, the secure-store token and progress survive; the app boots signed-in, reading works, no migration crash in logcat. A signature mismatch must fail the install loudly, never silently wipe data. |
| D23 | R8 release build + manifest | Exercise sign-in, both voices, diagnostics — no `ClassNotFoundException` / missing-resource crashes (cross-check the `-r8-mapping` artifact if one appears). `adb shell dumpsys package app.wellsapps.wellgems.spike` shows exactly the permissions in PERMISSIONS.md (five declared + Media3 ACCESS_NETWORK_STATE + the AndroidX signature guard) and the mediaPlayback PlaybackService with the Media3 session intent-filter. CI's merged-manifest audit must agree. |

Automated coverage alongside the plan: `PassageModelTest` (JVM) and the
`src/native` node:test suites (auth diversion, D17 pause/resume, D19 gate, the
device/natural queue state machine) run in CI; the on-device checks themselves
are manual evidence until an emulator/device farm exists.

## 9. Recording results

- One row per check: result (pass/fail/expected-failure), device + Android
  version, build SHA-256, notes/logcat excerpts.
- The go/no-go review reads the results against the gates in `GO-NO-GO.md`; D7
  (origin rejection) and App-Links auto-verify failure are EXPECTED evidence, all
  other failures are gate inputs. Until this table is filled from real devices,
  the device gate is PENDING and no GO claim may be made.

### Results

_No device run has been recorded for the WellGems spike yet. The table above is
the plan; the Finishora spike's partial TECNO SPARK 20 smoke notes (its own
DEVICE-TEST-PLAN) are the closest evidence and motivated two choices carried
into this branch: the native picker is not needed here (no import), and the
splash boot timeout (D2) is._
