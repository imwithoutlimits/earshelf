# Android spike — WellGems Capacitor 9 feasibility (branch overview)

Status: a draft-PR-only spike on `spike/android-wellgems-cap9` (base `main` `3c816dc`).
**Device gate: PENDING. No GO claim** — see `GO-NO-GO.md`.
**Nothing here merges to main, deploys, or ships.** The deliverable is the go/no-go
evidence: a CI-built, R8-signed release AAB plus the device-test results and decision
framework in this folder.

This is the WellGems counterpart of the Finishora spike
(`spike/android-finishora-cap9`, PR #68, never merged). It executes the same
transformation — same shell, same rules, same evidence standard — adapted to what
WellGems is. Where the two spikes differ, this README says so and why.

## 0. What the spike answers

Can WellGems ship inside an Android Capacitor 9 shell — same web code, same Worker,
same auth model — with background listening (both voices), a real lock-screen card,
and a mapping (not a rewrite) of Better Auth, WITHOUT touching production
config, the Finishora app, or the zero-npm-dependency web build?

## 1. The hard rules (the Finishora spike's rules, carried over)

- **Draft PR only.** No merge, no production deployment, no Play Store publishing.
- **Do not touch**: Finishora (`apps/earshelf`), shared layers (except the one minimal,
  declared touch in work item 7 below), FCM, Play Billing, OTA updates, store
  assets, legacy cleanup, production Worker allowlists.
- **Zero npm dependencies in the repo manifests**: `@capacitor/cli` and
  `@capacitor/android` exist only inside the CI job, installed with `--no-save`, with a
  byte-for-byte guard on `package.json` / `package-lock.json`
  (`.github/workflows/android-spike-wellgems.yml`). The one committed `package.json`
  change is the `npm test` glob gaining `apps/tapestry/src/native/*.test.ts`.
- **Only valid success evidence**: the CI-produced, R8-minified, release-signed AAB
  (see `GO-NO-GO.md` §0). The signing key is a throwaway PKCS12 keystore — never
  committed, never a Play upload key.
- **Text-only repository**: nothing binary is committed. The Gradle wrapper is
  generated in CI; the launcher icon is a vector placeholder; the lock-screen
  artwork is read from the web build Capacitor bundles (`assets/public`).

## 2. What is actually on the branch

| Area | Files |
| --- | --- |
| Shell | `apps/tapestry/android/` — ONE Java `MainActivity`, temp ID `app.wellsapps.wellgems.spike`, AGP 9.4.1 / Gradle 9.8.2 wrapper pin / JDK 21 / SDK 37 / min 26, R8 release |
| Media session | `audio/PlaybackService.java` (Media3 1.8.0) + `WellGemsAudioPlugin` + `NativeSpeech` + `PassageModel` (+ JVM tests); FGS starts only on playback commands; silence-mirror failure falls back to a persistent foreground notification |
| Platform kit | `nativekit/WellGemsNativePlugin` + `SecureStore` (Keystore AES-GCM): secure store, notification-permission status. No generic open-URL method (D19) |
| Web bridge | `src/native/{capacitor,nativeAuth,nativePlayer,consumptionOnly,install,Diagnostics}` (+ node:test suites); token in memory + secure store, never localStorage in the shell |
| Billing | Consumption-only in the shell (D19): no checkout/portal/steering reachable |
| Offline | D17: cached parts continue, pause cleanly at the first missing part, resume on reconnect; no voice switch |
| CI | `.github/workflows/android-spike-wellgems.yml` on `spike/android-wellgems-cap9` + PRs, Node 24, merged-manifest permission audit, signed-or-honestly-unsigned R8 AAB evidence |

### What is deliberately different from the Finishora spike

WellGems is a different product, so the app-specific layer differs; the shell, the
auth mapping, the billing decision, the CI and the evidence rules are the same.

| Finishora spike | WellGems spike | Why |
| --- | --- | --- |
| Share-menu + native picker + link fetcher (`drainPendingImports`, `pickDocument`, `fetchUrl`, `ACTION_SEND` filters) | **None.** | WellGems imports no files. Its only file input is the profile avatar, which Capacitor's `BridgeActivity` serves through its own file chooser. Outbound `navigator.share` is not available in a WebView; the web code already falls back to copying, so it does too here. |
| `RECORD_AUDIO` + en-NG SpeechRecognizer probe | **Absent.** | The microphone permission existed only for Finishora's recognizer probe. WellGems has no microphone feature, so the permission set is smaller (five declared). |
| One *document* per session: utterance queue + chunks, `CoverArt.java` redraws the shelf cover | One *passage* per session: `PassageModel` (text + parts), artwork from the bundled brand icon | WellGems' unit is a passage; its queue (Wells, repeat, shuffle, quiet beat) stays on the web side. |
| MediaSource streaming in the web player | A Media3 **playlist** of staged parts, appended as the web layer fetches them | The native answer to "no seam or wait between parts" (`src/stream.ts`). |
| `auth.js`-style `App.tsx` boot timeout on `ready` | Boot timeout on the `onboarded` splash | Different boot gate; same stuck-splash fix. |
| Node 24 bump in the shared `ci.yml` + `engines` | **Not carried over.** | Unrelated to the Android shell; the spike workflow pins its own Node 24. |

## 3. Reading order

1. `GO-NO-GO.md` — the evidence rule, the gates, what GO/NO-GO mean.
2. `AUTH-MAP.md` — the auth mapping, the expected `https://localhost` failure, the
   one-line post-go change, AUTH-P0..P3, SP-AUTH-4, the billing decision.
3. `MEDIA3-DESIGN.md` — the unified session architecture, the JS↔native protocol, and the
   known simplifications listed consciously.
4. `PERMISSIONS.md` — the five permissions and their single owners; what is deliberately
   absent; backup exclusions.
5. `DEVICE-TEST-PLAN.md` — the D1-D22 checklist executed against the CI signed AAB.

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
  -dname "CN=WellGems Spike, OU=Android, O=WellsApps, C=US" \
  -storepass "$SPIKE_STORE_PASSWORD" -keypass "$SPIKE_KEY_PASSWORD"
base64 -w0 spike-release.keystore   # -> SPIKE_KEYSTORE_BASE64
```

Then run the `android-spike-wellgems` workflow (push to the branch, PR event touching
`apps/tapestry/**`, or manual `workflow_dispatch`). Artifacts:
`android-spike-wellgems-release-aab`, `-release-apk`, `-r8-mapping`, `-evidence`
(+ `-test-reports` on failure). The device-test plan explains how to install the AAB
with bundletool using the same throwaway keystore.

### The preview Worker (for auth evidence before AUTH-P0)

The production `tapestry-api` Worker does not trust `https://localhost` and must not
be changed by this spike (AUTH-MAP §3). To exercise sign-in from the shell, deploy a
**separately named** preview Worker that does:

```
cd workers/tapestry-api
wrangler deploy --name tapestry-api-spike --var SPIKE_TRUST_LOCALHOST:1
```

The shell talks to `https://tapestry-api-spike.buildingsaasapps.workers.dev` by
default (override at build time with `VITE_SPIKE_WORKER_URL`). Production is
untouched; the variable is documented in `.env.example`.

## 5. Repo hygiene notes

- The plain web build is untouched: `npm run build:tapestry`, `npm test` (the
  node:test suite picks up `apps/tapestry/src/native/*.test.ts`), and `npm run typecheck`
  all behave exactly as before on a machine with no Android tooling. Every bridge
  helper is a no-op / null when `window.Capacitor` is absent.
- `apps/tapestry/android/` is committed as spike source. The wrapper jar is binary
  and cannot be committed through this text-only channel, so CI generates the wrapper
  in-runner from the pinned Gradle 9.8.2 distribution (`gradle-wrapper.properties`)
  and then builds ONLY through `./gradlew`; `cap sync` in CI refreshes the generated
  files inside the runner only.
- The production Worker, `packages/*` shared sources and every allowlist are untouched
  except the env-gated `SPIKE_TRUST_LOCALHOST` flag (off unless set).
