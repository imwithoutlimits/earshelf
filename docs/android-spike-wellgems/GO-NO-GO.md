# GO-NO-GO — decision framework for the WellGems Capacitor 9 spike

Status: **DEVICE GATE PENDING — NO GO CLAIM.** This document says what counts as
evidence, which results mean GO and which mean NO-GO, and what happens after either.
It decides the SPIKE only — it must never be read as approval to merge, deploy, or
publish anything. The Finishora spike's framework, with WellGems' gates.

## 0. The one evidence rule

**The only valid success evidence is the CI-produced, R8-minified, release-signed AAB
from the `android-spike-wellgems` workflow.** Locally built APKs, debug builds and
emulator screenshots do not count toward the gates. The workflow uploads:

| Artifact | What it proves |
| --- | --- |
| `android-spike-wellgems-release-aab` | The shell builds end-to-end in CI: locked web install → vite build → CI-only Capacitor 9 (`--no-save`, guarded byte-for-byte so `package.json`/`package-lock.json` never change) → `cap sync` → `gradle :app:bundleRelease` on JDK 21 / Gradle 9.8.2 (wrapper) / compileSdk 37, signed with the throwaway keystore, verified by `jarsigner`. |
| `android-spike-wellgems-r8-mapping` | R8 minify + shrinkResources ran; symbolication of any release-build stack trace is possible. |
| `android-spike-wellgems-evidence` | `jarsigner -verify` output, the signing certificate SHA-256, the bundle SHA-256, the merged manifest and the permission audit. |
| `android-spike-wellgems-test-reports` | (Failure only) the `:app:testReleaseUnitTest` reports — `PassageModelTest`. |

If any `SPIKE_*` secret is missing, the workflow still builds the R8 bundle UNSIGNED as
compile evidence only, uploads artifacts, then fails the final gate step naming the
blocker. An unsigned bundle is NEVER valid device-gate evidence. Only a green run with
the signed, jarsigner-verified AAB counts.

## 1. Gates

### MUST (every one required for GO)

1. **CI is green on the branch**: all evidence artifacts present, guard step passed
   (package manifests byte-for-byte unchanged), unit tests (`PassageModelTest` on the
   JVM, the `src/native/*.test.ts` suites under node) passed in the same run.
2. **The AAB installs and boots on real devices** (per `DEVICE-TEST-PLAN.md` §0).
3. **Core loops work in the release build**: sign-in (preview Worker), Wells and
   passages render and sync, device-voice listening, natural-voice listening with
   gapless parts and gap resume, background persistence (30+ min, screen off),
   lock-screen card and controls.
4. **The audio architecture behaves as designed** (`MEDIA3-DESIGN.md`): ONE session
   owns both voice paths; audio focus, rate changes and the sleep timer follow the
   documented protocol; the quiet beat between passages keeps the card.
5. **Auth behaves EXACTLY as `AUTH-MAP.md` documents** — including the expected,
   captured failures (D7 origin rejection; autoVerify App Links unverified with the
   throwaway keystore). A surprise auth behavior is a gate failure, not a footnote.
6. **Scope holds**: no Finishora (`apps/earshelf`) changes; the only shared-layer
   change is the env-gated `SPIKE_TRUST_LOCALHOST` flag on the tapestry Worker (off
   unless set); no FCM, no Play Billing, no OTA, no store assets; the only declared
   dependency changes are the CI-only `--no-save` Capacitor installs.

### SHOULD (expected, not gate-blocking)

- Gapless joins between natural-voice parts on a fast network; the word highlight
  tracking the device voice through `onRangeStart`; diagnostics panel fully green;
- plan status refreshing promptly after sign-in.

### NO-GO triggers (any one is enough)

- The CI pipeline cannot produce the signed AAB reproducibly.
- Media3/TTS fundamentals fail on real devices in a way the design does not anticipate
  (session card unusable, focus handling broken beyond repair).
- A WebView-only blocker with no post-go fix path (rendering, performance, auth) —
  after checking it is genuinely not one of the documented expected failures.
- The zero-npm-dependency strategy proves unenforceable.

## 2. If GO

GO means: proceed to the production Android work, in this order, still on the spike
evidence trail:

1. **AUTH-P0** — the ONE-line Worker change: add `"https://localhost"` to the
   production `trustedOrigins` and CORS set (`AUTH-MAP.md` §3). Everything
   server-side is blocked on this. Owner-approved only.
2. Choose the REAL applicationId (the spike appId `app.wellsapps.wellgems.spike` is
   temporary and must never be added to production config) and set up the Play account
   + real upload key; publish `assetlinks.json` (unblocks AUTH-P1/P2 verification).
3. Work the recorded post-go items: AUTH-P1 (Google OAuth via Custom Tab + session
   bridge), AUTH-P2 (magic-link bridge), AUTH-P3 (rotation convergence confirmation),
   and the optional Play Billing decision — the Creem path must keep working first;
   the server stays the sole source of entitlement.
4. Replace the vector launcher placeholder with the generated brand icons
   (`scripts/generate-wellsgem-assets.py` output, once the repository can carry
   binaries or CI decodes them).

## 3. If NO-GO

NO-GO means: the web/PWA remains the product; the shell branch is archived with its
evidence. The spike still produced value: the CI pipeline, the AUTH-MAP origin
analysis (one-line fix recorded), the SP-AUTH-4 backup-exclusion design, and the
device-test checklists all survive into any future attempt. Nothing production
changes; no rollback needed because nothing shipped.

## 4. Reading order for the review

1. The green run's step summary + artifacts (§0 table).
2. `DEVICE-TEST-PLAN.md` results table.
3. `AUTH-MAP.md` §2-§6.
4. `MEDIA3-DESIGN.md` §5 (known simplifications, accepted consciously).
5. `PERMISSIONS.md`.
