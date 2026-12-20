# Android spike — Finishora Capacitor 9 feasibility (branch overview)

Status: a private, draft-PR-only spike on `feat/android-finishora-capacitor9-spike`.
**Nothing here merges to main, deploys, or ships.** The deliverable is the go/no-go
evidence: a CI-built, R8-signed release AAB plus the device-test results and decision
framework in this folder.

## 0. What the spike answers

Can earshelf ship inside an Android Capacitor 9 shell — same web code, same Worker,
same auth model — with background audio, a real lock-screen card, share-based file
intake, and a mapping (not a rewrite) of Better Auth, WITHOUT touching production
config or the zero-npm-dependency web build?

## 1. The hard rules (unchanged through every commit)

- **Draft PR only.** No merge, no production deployment, no Play Store publishing.
- **Do not touch**: Wellsgem (`apps/tapestry`), shared layers (except the two minimal,
  declared touches inside work item 4's scope), FCM, Play Billing, OTA updates, store
  assets, legacy cleanup, production Worker allowlists.
- **Zero npm dependencies in the repo manifests**: `@capacitor/cli` and
  `@capacitor/android` exist only inside the CI job, installed with `--no-save`, with a
  byte-for-byte guard on `package.json` / `package-lock.json` (`.github/workflows/android-spike.yml`).
- **Only valid success evidence**: the CI-produced, R8-minified, release-signed AAB
  (see `GO-NO-GO.md` §0). The signing key is a throwaway PKCS12 keystore — never
  committed, never a Play upload key.

## 2. Commit map (what landed, in order)

| # | Commit | Content |
| --- | --- | --- |
| 1 | Shell scaffold | Capacitor 9 Android project for earshelf: AGP 9.4.1 / Gradle 9.0.0 / compileSdk+targetSdk 37 / minSdk 26 / JDK 21, applicationId `app.wellsapps.finishora.spike` (temporary), `capacitor.config.ts` (webDir `dist`, https scheme), the SPIKE_* signing contract in `app/build.gradle`, local plugin kit scaffold. |
| 2 | On-device storage | Dexie stays where it is; Keystore-backed secure store (`files/secure-store.json`, AES key never leaves AndroidKeyStore), `backup_rules.xml` + `data_extraction_rules.xml` (SP-STO-2), share-intake copies under `files/spike-shares/`. |
| 3 | Unified media session | `audio/PlaybackService.java` (Media3 1.8.0 MediaSessionService) + `FinishoraAudioPlugin` + `FinishoraPlayer` + `NativeSpeech` + `QueueModel` (+ JUnit tests). ONE session, two voice paths — see `MEDIA3-DESIGN.md`. |
| 4 | Better Auth mapping + billing | `nativeAuth.ts` bearer mirror (Keystore-backed, no new token architecture), Custom-Tab checkout/portal (consumable-only, web payments, no Play Billing), `AUTH-MAP.md` (flows, the deliberate origin block, THE one-line post-go change, AUTH-P0..P3, SP-AUTH-4), `install.ts` boot wiring in `main.tsx`, backup-rule alignment with the real storage layout. |
| 5 | CI evidence pipeline | `.github/workflows/android-spike.yml` (the AAB pipeline + guard + fail-fast secrets + artifacts) and the LICENSES.md Android-spike section (repo rule 10). |
| 6 | Player wiring completion | `src/native/nativePlayer.ts` (+ node:test coverage): the JS side of the session with the SAME app-level player API; `hooks.ts` player selection; the manifest `<service>` declaration for PlaybackService; `MainActivity` registration of `FinishoraAudioPlugin`; `api.ts` bearer mirroring on `rawApiFetch`/`apiDownload` + mirror clear in `signOutUser`. |
| 7 | Documentation set | This README + `PERMISSIONS.md` + `MEDIA3-DESIGN.md` + `DEVICE-TEST-PLAN.md` + `GO-NO-GO.md`. |

### The gap-and-fix history (read this before reviewing)

The pre-PR audit compared each commit's MESSAGE with the branch's actual CONTENT and
found two gaps, both closed by work item 6:

1. **Commit 3's message described the Media3 service as wired, but the manifest had
   only a placeholder** — no `<service>` declaration. On a device, the first play
   command would crash (`ForegroundServiceDidNotStartInTimeException` family) because
   the service was never declared. Work item 6 adds the declaration
   (`exported="false"`, `foregroundServiceType="mediaPlayback"`) and registers
   `FinishoraAudioPlugin` in `MainActivity` (without it every
   `window.Capacitor.Plugins.FinishoraAudio` call rejects with "not implemented" —
   `FinishoraAudioPlugin.java`'s own doc comment already promised `nativePlayer.ts`
   as its caller).
2. **Commit 4's message claimed `api.ts` bearer mirroring, but the file never called
   it** — `nativeAuth.ts` exported the mirror API and `main.tsx` booted it, while
   `rawApiFetch`/`apiDownload` fetched the token without copying it and `signOutUser`
   never cleared the store. Work item 6 lands the actual calls (mirror after each
   authenticated fetch, clear before forceSignOut).

Both fixes are covered by `nativePlayer.test.ts` / the existing `nativeAuth.test.ts`
semantics tests and by the device-test plan (D12, D8, D9). The docs describe the branch
as it is now, not as the earlier commit messages told it.

## 3. Reading order

1. `GO-NO-GO.md` — the evidence rule, the gates, what GO/NO-GO mean.
2. `AUTH-MAP.md` — the auth mapping, the expected `https://localhost` failure, the
   one-line post-go change, AUTH-P0..P3, SP-AUTH-4, the billing decision.
3. `MEDIA3-DESIGN.md` — the unified session architecture, the JS↔native protocol, and
   the known simplifications listed consciously.
4. `PERMISSIONS.md` — the six permissions and their single owners; what is deliberately
   absent; SP-AUTH-4 / SP-STO-2 backup reality.
5. `DEVICE-TEST-PLAN.md` — the D1-D23 checklist executed against the CI AAB.

## 4. Reproducing the CI run

Required repository secrets (the workflow fails fast naming any that are missing):

- `SPIKE_KEYSTORE_BASE64` — base64 of the throwaway PKCS12 keystore
- `SPIKE_STORE_PASSWORD`, `SPIKE_KEY_ALIAS`, `SPIKE_KEY_PASSWORD`

Generate the throwaway keystore (one-liner also in the workflow header):

```
keytool -genkeypair -v -keystore spike-release.keystore -alias spike \
  -keyalg RSA -keysize 2048 -validity 10000 -storetype PKCS12 \
  -dname "CN=Finishora Spike, OU=Android, O=WellsApps, C=US" \
  -storepass "$SPIKE_STORE_PASSWORD" -keypass "$SPIKE_KEY_PASSWORD"
base64 -w0 spike-release.keystore   # -> SPIKE_KEYSTORE_BASE64
```

Then run the `android-spike` workflow (push to the branch, PR event touching
`apps/earshelf/**`, or manual `workflow_dispatch`). Artifacts:
`android-spike-release-aab`, `android-spike-r8-mapping`, `android-spike-evidence`
(+ `android-spike-test-reports` on failure). The device-test plan explains how to
install the AAB with bundletool using the same throwaway keystore.

## 5. Repo hygiene notes

- The plain web build is untouched: `npm run build`, `npm test` (the node:test suite
  picks up `apps/earshelf/src/native/*.test.ts`), and `npm run typecheck` all behave
  exactly as before on a machine with no Android tooling.
- `apps/earshelf/android/` is committed as spike source (no Gradle wrapper — CI uses
  `gradle/actions/setup-gradle` with Gradle 9.0.0; `cap sync` in CI refreshes the
  generated files inside the runner only).
- The production Worker, `packages/*` shared sources and every allowlist are untouched.
