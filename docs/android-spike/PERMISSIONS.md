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
| `RECORD_AUDIO` | SpeechRecognizer probe (en-NG) ONLY | Runtime dialog, requested from the native diagnostics panel and nowhere else | Never used by any listening feature. The probe reports recognizer availability, TTS engines and voices; see `nativekit/FinishoraNativePlugin.java` (`speechProbe`, `requestMicPermission`). |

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
- **Play Billing (`com.android.vending.BILLING`)** — purchases stay web-only (Creem
  consumables). See `docs/android-spike/AUTH-MAP.md` §6.

## 3. Backup, device transfer and the token (SP-AUTH-4 / SP-STO-2)

- `android:allowBackup="true"` with `@xml/backup_rules` (Android 8-11) and
  `@xml/data_extraction_rules` (Android 12+). Both rule files exclude the Keystore-backed
  secure store (`files/secure-store.json`) and the share-intake copies
  (`files/spike-shares/`) from cloud backup and device transfer.
- On Android 12+ the WebView local storage, session storage and cookies are excluded
  from backup by `data_extraction_rules.xml`.
- On Android 8-11 `full-backup-content` cannot address `app_webview/Default/Local
  Storage`, so the localStorage bearer token IS included in cloud backups there. This
  is recorded at the source, not hidden: SP-AUTH-4 in `AUTH-MAP.md` §5, with the
  post-go P0 fix (stop writing the localStorage bearer token on Android; the Keystore
  mirror becomes the durable copy — the AES key never leaves AndroidKeyStore, so a
  restored ciphertext is useless).

## 4. App Links (not a permission, but adjacent)

The launcher activity declares `android:autoVerify="true"` App Links for
`https://earshelf.lehemnetwork.org/auth` and `/app` (OAuth and magic-link returns from
Custom Tabs). Actual verification is POST-GO work: `/.well-known/assetlinks.json` must
be served carrying the REAL Play upload key fingerprint. The spike keystore is
throwaway by design, so auto-verify will NOT pass during the spike — expected evidence,
captured on the device-test checklist. See `AUTH-MAP.md` §2 and §4 (AUTH-P1/P2).

## 5. Post-go permission work (NOT spike work)

- Nothing. The six permissions above are already the production set for the mapped
  features. The only related post-go items are non-permission work: the assetlinks.json
  publication (AUTH-P1/P2) and the SP-AUTH-4 localStorage removal.
