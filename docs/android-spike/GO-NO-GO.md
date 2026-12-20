# GO-NO-GO — decision framework for the Finishora Capacitor 9 spike

Status: **DEVICE GATE PENDING — NO GO CLAIM.** The gate definition the private draft PR exists to satisfy; until CI is green with a signed AAB AND the device plan passes on real devices, the answer is undecided. This document says
what counts as evidence, which results mean GO and which mean NO-GO, and what happens
after either. It decides the SPIKE only — it must never be read as approval to merge,
deploy, or publish anything.

## 0. The one evidence rule

**The only valid success evidence is the CI-produced, R8-minified, release-signed AAB
from the `android-spike` workflow.** Locally built APKs, debug builds and emulator
screenshots do not count toward the gates. The workflow uploads:

| Artifact | What it proves |
| --- | --- |
| `android-spike-release-aab` | The shell builds end-to-end in CI: locked web install → vite build → CI-only Capacitor 9 (`--no-save`, guarded byte-for-byte so `package.json`/`package-lock.json` never change) → `cap sync` → `gradle :app:bundleRelease` on JDK 21 / Gradle 9.8.2 (wrapper) / compileSdk 37, signed with the throwaway keystore, verified by `jarsigner`. |
| `android-spike-r8-mapping` | R8 minify + shrinkResources ran; symbolication of any release-build stack trace is possible. |
| `android-spike-evidence` | `jarsigner -verify` output, the signing certificate SHA-256, the bundle SHA-256. |
| `android-spike-test-reports` | (Failure only) the `:app:testReleaseUnitTest` reports — QueueModel and the pipeline's unit tests. |

If any `SPIKE_*` secret is missing, the workflow still builds the R8 bundle UNSIGNED as compile evidence only, uploads artifacts, then fails the final gate step naming the blocker. An unsigned bundle is NEVER valid device-gate evidence: it must not be installed for the D1-D24 device tests, must not count toward any GO gate, and a run that produced only an unsigned bundle is a red (failed) run however clean the compile was. Only a green run with the signed, jarsigner-verified AAB counts.

## 1. Gates

### MUST (every one required for GO)

1. **CI is green on the branch**: all three evidence artifacts present, guard step
   passed (package manifests byte-for-byte unchanged), unit tests passed inside the
   same run that produced the AAB.
2. **The AAB installs and boots on real devices** (per `DEVICE-TEST-PLAN.md` §0).
3. **Core loops work in the release build**: import (share + picker), device-voice
   playback, natural-voice playback with chunk-gap resume, background persistence
   (30+ min, screen off), lock-screen card and controls.
4. **The audio architecture behaves as designed** (`MEDIA3-DESIGN.md`): ONE session
   owns both voice paths; audio focus, rate/voice changes and the sleep timer follow
   the documented protocol.
5. **Auth behaves EXACTLY as `AUTH-MAP.md` documents** — including the expected,
   captured failures (D7 origin rejection; autoVerify App Links unverified with the
   throwaway keystore). A surprise auth behavior is a gate failure, not a footnote.
6. **Scope holds**: no Wellsgem (`apps/tapestry`) or shared-layer changes in the diff;
   no FCM, no Play Billing, no OTA, no store assets; the only declared dependency
   changes are the CI-only `--no-save` Capacitor installs.

### SHOULD (expected, not gate-blocking)

- Seamless `gap` resume on a fast network; waveform animation quality; diagnostics
  panel fully green; plan status refreshes promptly after sign-in.

### NO-GO triggers (any one is enough)

- The CI pipeline cannot produce the signed AAB reproducibly (flaky toolchain,
  unresolvable signing contract).
- Media3/TTS fundamentals fail on real devices in a way the design does not anticipate
  (session card unusable, focus handling broken beyond repair).
- A WebView-only blocker with no post-go fix path (rendering, performance, auth) —
  after checking it is genuinely not one of the documented expected failures.
- The zero-npm-dependency strategy proves unenforceable (the guard keeps failing for
  reasons the workflow cannot control).

## 2. If GO

GO means: proceed to the production Android work, in this order, still on the spike
evidence trail:

1. **AUTH-P0** — the ONE-line Worker change: add `"https://localhost"` to
   `trustedOrigins` (`AUTH-MAP.md` §3). Everything server-side is blocked on this.
2. Choose the REAL applicationId (the spike appId `app.wellsapps.finishora.spike` is
   temporary and must never be added to production config) and set up the Play account
   + real upload key; publish `assetlinks.json` (unblocks AUTH-P1/P2 verification).
3. Work the recorded post-go items in priority order: AUTH-P1 (Google OAuth via Custom
   Tab + session bridge), AUTH-P2 (magic-link bridge), AUTH-P3 (rotation convergence
   confirmation), and the optional Play Billing (consumables)
   decision — the Creem path must keep working first; the server stays the sole source
   of entitlement.

## 3. If NO-GO

NO-GO means: the web/PWA remains the product; the shell branch is archived with its
evidence. The spike still produced value: the CI pipeline, the AUTH-MAP origin analysis
(one-line fix recorded), the SP-AUTH-4 backup-exclusion design (token in memory + Keystore secure store only, never localStorage, never backed up), and the device-test checklists
all survive into any future attempt. Nothing production changes; no rollback needed
because nothing shipped.

## 4. Reading order for the review

1. The green run's step summary + artifacts (§0 table).
2. `DEVICE-TEST-PLAN.md` results table.
3. `AUTH-MAP.md` §2-§6 (what is mapped, what is deliberately broken, what is post-go).
4. `MEDIA3-DESIGN.md` §5 (known simplifications, accepted consciously).
5. `PERMISSIONS.md` (the six permissions, the absences, SP-AUTH-4/SP-STO-2 backup exclusions).
