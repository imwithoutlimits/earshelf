# PERMISSIONS — what the shell asks for, and why (Finishora Capacitor 9 spike)

Status: feasibility-spike evidence for the private draft PR. This file is the human
companion to `apps/earshelf/android/app/src/main/AndroidManifest.xml` — the manifest
comment says "keep this file in sync with docs/android-spike/PERMISSIONS.md", so any
permission change must land in both. Nothing here changes production: the Worker, the
shared packages and the production allowlists are touched by nothing in the spike.

## 0. The rule

Every permission in the manifest has exactly ONE owning feature. If a change needs a
permission whose owner is not a spike work item, the change waits for post-go.

## 1. Declared permissions

| Permission | Owning feature | When the user sees it | Notes and links |
| --- | --- | --- | --- |
| `INTERNET` | WebView + Capacitor runtime | Never (normal permission) | Reaches the earshelf-api Worker, the TTS chunk CDN and the auth endpoints. The shell adds no new endpoint; it speaks to exactly what the web app already speaks to. |
| `POST_NOTIFICATIONS` | Media3 media notification (PlaybackService) | Runtime dialog at the FIRST play command, never at install | Android 13+ requirement for the media notification card. Without it the lock-screen controls still work through the system media output switcher; only the notification card is missing. See `audio/PlaybackService.java`. |
| `WAKE_LOCK` | PlaybackService | Never (normal permission) | Keeps the CPU awake during long device-TextToSpeech stretches with the screen off — the 30+ minute listening test. |
| `FOREGROUND_SERVICE` | PlaybackService | Never (normal permission) | Required for any foreground service (Android 9+). |
| `FOREGROUND_SERVICE_MEDIA_PLAYBACK` | PlaybackService, `foregroundServiceType="mediaPlayback"` | Never (normal permission) | Android 14+ typed-foreground requirement. The service is declared unexported in the manifest (spike work item 6). |
| `RECORD_AUDIO` | SpeechRecognizer probe (en-NG) ONLY | Runtime dialog, requested from the native diagnostics panel and nowhere else | Never used by any listening feature. The probe reports recognizer availability and en-NG support; see `nativekit/FinishoraNativePlugin.java` (`speechProbe`, `requestMicPermission`). |
| `ACCESS_NETWORK_STATE` | Media3 ExoPlayer (merged from media3-common/exoplayer, not declared by us) | Never (normal permission) | ExoPlayer network-state checks for chunk streaming. Allowlisted in the CI merged-manifest audit (`scripts/check-android-permissions.mjs`), which fails on any other merged permission. |
| `app.wellsapps.finishora.spike.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION` | AndroidX Core (merged, signature-level) | Never | Guards dynamically registered receivers; not user-facing. Allowlisted in the same audit. |

## 2. Deliberately absent permissions (and why)

- **Every storage permission** — file intake uses `ACTION_SEND` (share menu),
  `ACTION_OPEN_DOCUMENT` (native picker) and the WebView file chooser. Every received
  URI is copied into the app's private storage immediately, so no persisted URI grant
  (`takePersistableUriPermission`) is ever needed. Nothing reads shared storage
  directly. See `AndroidManifest.xml` (SEND/SEND_MULTIPLE mime types) and
  `apps/earshelf/src/native/shareToImport.ts`.
- **Location, contacts, camera** — no feature owns them; the spike does not add any.
- **FCM / push notifications** — excluded by the spike scope; `apps/earshelf/src/push.ts`
  stays web-only. The shell does not declare any push permission.
- **Play Billing (`com.android.vending.BILLING`)** — the shell is
  consumption-only (D19): no checkout, portal, or steering is reachable.
  See `docs/android-spike/AUTH-MAP.md` §6.

## 3. Backup, device transfer and the token (SP-AUTH-4 / SP-STO-2)

- In the shell the bearer token never reaches localStorage at all: writes are
  diverted to memory + the Keystore-backed secure store
  (`files/secure-store.json`), reads are served from memory
  (`src/native/nativeAuth.ts`, AUTH-MAP §2).
- `android:allowBackup="true"` with `@xml/backup_rules` (API 26-30) and
  `@xml/data_extraction_rules` (API 31+, cloud backup AND device transfer).
  Both exclude `secure-store.json`, `spike-shares/`, and the whole
  `app_webview/` tree (localStorage + IndexedDB) on every Android version.
- The AndroidKeyStore key is not backupable, so restored ciphertext is
  useless regardless. A restored/transferred device signs in again; the
  library returns via account sync / export, not device backup.

## 4. App Links (not a permission, but adjacent)

The launcher activity declares `android:autoVerify="true"` App Links for
`https://earshelf.lehemnetwork.org/auth` and `/app` (OAuth and magic-link returns from
Custom Tabs). Actual verification is POST-GO work: `/.well-known/assetlinks.json` must
be served carrying the REAL Play upload key fingerprint. The spike keystore is
throwaway by design, so auto-verify will NOT pass during the spike — expected evidence,
captured on the device-test checklist. See `AUTH-MAP.md` §2 and §4 (AUTH-P1/P2).

## 5. Post-go permission work (NOT spike work)

- Re-audit the merged manifest (CI script) whenever a dependency changes.
  Non-permission post-go work: assetlinks.json publication (AUTH-P1/P2).
