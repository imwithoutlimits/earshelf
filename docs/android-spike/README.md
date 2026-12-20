# Android spike — Finishora Capacitor 9 feasibility (branch overview)

Status: a private, draft-PR-only spike on `spike/android-finishora-cap9` (base `main` `ba5454c`).
**Device gate: PENDING. No GO claim** — see `GO-NO-GO.md`.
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

## 2. What is actually on the branch

An earlier upload landed docs describing a complete implementation while much
of the code was missing (duplicate `MainActivity.java`+`.kt` referencing
non-existent plugins, no PlaybackService, no `nativeAuth.ts`/`capacitor.ts`,
CI triggered on the wrong branch, signing env never reaching Gradle). The
fix pass on this branch supplies the missing pieces for real:

| Area | Files |
| --- | --- |
| Shell | `apps/earshelf/android/` — ONE Java `MainActivity`, temp ID `app.wellsapps.finishora.spike`, AGP 9.4.1 / Gradle 9.8.2 wrapper pin / JDK 21 / SDK 37 / min 26, R8 release |
| Media session | `audio/PlaybackService.java` (Media3 1.8.0) + `FinishoraAudioPlugin` + `NativeSpeech` + `QueueModel` (+ JVM tests); FGS starts only on playback commands; silence-mirror failure falls back to a persistent foreground notification |
| Platform kit | `nativekit/FinishoraNativePlugin` + `SecureStore` (Keystore AES-GCM): secure store, share intake, en-NG speech probe. No generic open-URL method (D19) |
| Web bridge | `src/native/{capacitor,nativeAuth,nativePlayer,consumptionOnly,shareToImport,install,Diagnostics}` (+ node:test suites); token in memory + secure store, never localStorage in the shell |
| Billing | Consumption-only in the shell (D19): no checkout/portal/steering reachable |
| Offline | D17: cached chunks continue, pause cleanly at first missing chunk, resume on reconnect; no device-voice switch |
| CI | `.github/workflows/android-spike.yml` on `spike/android-finishora-cap9` + PRs, Node 24, merged-manifest permission audit, signed-or-honestly-unsigned R8 AAB evidence |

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

Those gaps, and the further missing-file gaps found by comparing the tree
(not the commit messages) against the docs, are closed by the fix pass above
and covered by the native node:test suites, QueueModel JVM tests, and the
device-test plan (D1-D24, still to be run on real devices).

## 3. Reading order

1. `GO-NO-GO.md` — the evidence rule, the gates, what GO/NO-GO mean.
2. `AUTH-MAP.md` — the auth mapping, the expected `https://localhost` failure, the
   one-line post-go change, AUTH-P0..P3, the SP-AUTH-4 fix (token never in localStorage or backups), the billing decision.
3. `MEDIA3-DESIGN.md` — the unified session architecture, the JS↔native protocol, and
   the known simplifications listed consciously.
4. `PERMISSIONS.md` — the six permissions and their single owners; what is deliberately
   absent; SP-AUTH-4 / SP-STO-2 backup exclusions (auth material never backed up).
5. `DEVICE-TEST-PLAN.md` — the D1-D24 checklist executed against the CI signed AAB.

## 4. Reproducing the CI run

Required repository secrets for SIGNED evidence (without them the workflow still
builds an UNSIGNED R8 bundle as compile evidence only, uploads artifacts, then
fails its final gate naming the missing secrets — an unsigned bundle never counts
as device-gate evidence, see `GO-NO-GO.md` §0):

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
- `apps/earshelf/android/` is committed as spike source. The wrapper jar is binary
  and cannot be committed through the GitHub integration, so CI generates the
  wrapper in-runner from the pinned Gradle 9.8.2 distribution
  (`gradle-wrapper.properties`) and then builds ONLY through `./gradlew`;
  `cap sync` in CI refreshes the generated files inside the runner only.
- The production Worker, `packages/*` shared sources and every allowlist are untouched.
