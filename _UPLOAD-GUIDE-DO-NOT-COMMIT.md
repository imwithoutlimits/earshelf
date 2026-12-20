# UPLOAD GUIDE — Android spike Commits 5-7 (read me first, do not commit this file)

This zip exists because the connected GitHub integration still returns
`403 Resource not accessible by integration` when writing to
`imwithoutlimits/earshelf` (the App installation does not include this repository's
write scope). Everything below is final, reviewed content for the LAST THREE commits
of the Finishora Capacitor 9 spike branch
`feat/android-finishora-capacitor9-spike`, packaged with exact repository paths.

Branch state at packaging time: Commit 4 (`a155ece`) is the branch head. Nothing from
this zip has landed yet; all three commits are atomic and independent of any failed
earlier push attempt.

## 1. What is inside (13 repo files + this guide)

| Repo path | Belongs to | Kind |
| --- | --- | --- |
| `.github/workflows/android-spike.yml` | Commit 5 | NEW file |
| `.github/workflows/LICENSES.md` | Commit 5 | REPLACEMENT (adds the "Android spike" section at the end; everything above it is byte-identical to Commit 4's version) |
| `apps/earshelf/src/native/nativePlayer.ts` | Commit 6 | NEW file |
| `apps/earshelf/src/native/nativePlayer.test.ts` | Commit 6 | NEW file |
| `apps/earshelf/src/hooks.ts` | Commit 6 | REPLACEMENT (adds the nativePlayer import + `createPlayer()` selector; the rest is byte-identical) |
| `apps/earshelf/src/api.ts` | Commit 6 | REPLACEMENT (adds the nativeAuth import, mirror calls in `rawApiFetch`/`apiDownload`, mirror clear in `signOutUser`; the rest is byte-identical) |
| `apps/earshelf/android/app/src/main/AndroidManifest.xml` | Commit 6 | REPLACEMENT (adds the `<service android:name=".audio.PlaybackService" ...>` declaration; the rest is byte-identical) |
| `apps/earshelf/android/app/src/main/java/app/wellsapps/finishora/spike/MainActivity.java` | Commit 6 | REPLACEMENT (registers `FinishoraAudioPlugin` too; the rest is byte-identical) |
| `docs/android-spike/PERMISSIONS.md` | Commit 7 | NEW file |
| `docs/android-spike/MEDIA3-DESIGN.md` | Commit 7 | NEW file |
| `docs/android-spike/DEVICE-TEST-PLAN.md` | Commit 7 | NEW file |
| `docs/android-spike/GO-NO-GO.md` | Commit 7 | NEW file |
| `docs/android-spike/README.md` | Commit 7 | NEW file |

Replacement files are COMPLETE file contents — upload them as whole-file replacements,
not as patches.

## 2. Path A — git CLI (three clean commits; preferred)

```bash
git fetch origin feat/android-finishora-capacitor9-spike
git checkout feat/android-finishora-capacitor9-spike
git reset --hard origin/feat/android-finishora-capacitor9-spike   # must be a155ece
unzip android-spike-commits-5-7.zip -d spike-package

# --- Commit 5 ---
cp spike-package/.github/workflows/android-spike.yml .github/workflows/
cp spike-package/.github/workflows/LICENSES.md .github/workflows/
git add .github/workflows/android-spike.yml .github/workflows/LICENSES.md
git commit -F spike-commit-5-message.txt        # message text is in section 4 below
# --- Commit 6 ---
cp spike-package/apps/earshelf/src/native/nativePlayer.ts        apps/earshelf/src/native/
cp spike-package/apps/earshelf/src/native/nativePlayer.test.ts   apps/earshelf/src/native/
cp spike-package/apps/earshelf/src/hooks.ts                      apps/earshelf/src/
cp spike-package/apps/earshelf/src/api.ts                        apps/earshelf/src/
cp spike-package/apps/earshelf/android/app/src/main/AndroidManifest.xml  apps/earshelf/android/app/src/main/
cp spike-package/apps/earshelf/android/app/src/main/java/app/wellsapps/finishora/spike/MainActivity.java \
   apps/earshelf/android/app/src/main/java/app/wellsapps/finishora/spike/
git add apps/earshelf/src/native/nativePlayer.ts apps/earshelf/src/native/nativePlayer.test.ts \
        apps/earshelf/src/hooks.ts apps/earshelf/src/api.ts \
        apps/earshelf/android/app/src/main/AndroidManifest.xml \
        apps/earshelf/android/app/src/main/java/app/wellsapps/finishora/spike/MainActivity.java
git commit -F spike-commit-6-message.txt
# --- Commit 7 ---
cp spike-package/docs/android-spike/*.md docs/android-spike/
git add docs/android-spike/
git commit -F spike-commit-7-message.txt
# --- sanity: the zero-npm-dependency rule still holds ---
git diff origin/feat/android-finishora-capacitor9-spike --stat -- package.json package-lock.json
#   ^ must print NOTHING
git push origin feat/android-finishora-capacitor9-spike
```

## 3. Path B — GitHub web upload (works, with two caveats)

- The web uploader does NOT preserve folder structure from a drag-and-drop: navigate to
  each target directory (Add file → Upload files) and upload that directory's files.
  For `.github/workflows/`, open the repository, navigate to `.github/workflows` in the
  path bar first, then upload the two files there.
- Uploading everything in one commit is acceptable if three commits are too fiddly;
  then use the combined message at the end of section 4. If you can, prefer the three
  commits — the commit map in `docs/android-spike/README.md` references them.

## 4. Commit messages (verbatim)

### Commit 5

```
ci(android-spike): signed release AAB evidence pipeline (spike work item 5)

- .github/workflows/android-spike.yml: the only valid success evidence for the
  spike is this workflow's R8-minified, release-signed AAB. Locked web install
  (npm ci) -> vite build -> Capacitor 9.2.0 installed CI-only with --no-save and
  guarded byte-for-byte (package.json/package-lock.json never change) -> cap
  sync -> gradle :app:bundleRelease + :app:testReleaseUnitTest on JDK 21 /
  Gradle 9.0.0 / compileSdk 37. Fails fast with instructions when any SPIKE_*
  secret is missing; the throwaway PKCS12 keystore is decoded into RUNNER_TEMP
  only, never committed. Evidence: jarsigner verify + signing cert SHA-256 +
  bundle SHA-256 in the step summary, uploaded as android-spike-release-aab,
  -r8-mapping, -evidence (test reports on failure).
- LICENSES.md: Android spike section (repo rule 10) - Capacitor 9.2.0 (MIT,
  CI-only), Media3 1.8.0 / androidx.browser 1.8.0 / androidx.appcompat 1.7.0
  (Apache-2.0), JUnit 4.13.2 (EPL-1.0, test-only).
```

### Commit 6

```
fix(android-spike): wire the native player end-to-end (spike work item 6)

Closes the two message-vs-content gaps the pre-PR audit found:

- AndroidManifest.xml: declare audio.PlaybackService (MediaSessionService,
  exported=false, foregroundServiceType=mediaPlayback). Commit 3 shipped the
  service class but left only a placeholder comment here - on a device the first
  play command would have crashed against an undeclared service.
- MainActivity.java: register FinishoraAudioPlugin next to FinishoraNativePlugin
  (without it every window.Capacitor.Plugins.FinishoraAudio call rejects with
  "not implemented", which the plugin's own doc comment already promised to
  nativePlayer.ts).
- src/native/nativePlayer.ts (+ nativePlayer.test.ts): the JS side of the
  unified session with the SAME app-level player API the screens already use -
  queue math stays in PlaybackQueue, the session owns audio/cards/focus, events
  utterance/position/gap/ended/state/error drive the snapshot, gap re-fetches
  through the existing beforePlay hook. Zero npm dependencies (window.Capacitor).
- src/hooks.ts: createPlayer() selects the native controller inside the shell and
  keeps the browser PlayerController on the plain web build; every screen stays
  untouched.
- src/api.ts: rawApiFetch/apiDownload now ACTUALLY mirror the bearer token they
  just used (Commit 4's message claimed this; the calls were missing) and
  signOutUser clears the mirrored copy. No-op on the plain web build.
```

### Commit 7

```
docs(android-spike): spike documentation set (spike work item 7)

- README.md: branch overview, hard rules, commit map, the honest gap-and-fix
  history (Commit 3 message vs missing manifest <service>; Commit 4 message vs
  missing api.ts mirroring - both closed by work item 6), CI secrets, reading
  order.
- GO-NO-GO.md: the one evidence rule (only the CI-produced R8-signed AAB counts),
  artifact table, MUST/SHOULD gates, NO-GO triggers, what GO and NO-GO mean.
- MEDIA3-DESIGN.md: one session, two voice paths, the silence mirror, the
  JS<->native protocol, what the web layer keeps owning, known simplifications.
- PERMISSIONS.md: the six permissions and their single owners, the deliberate
  absences, SP-AUTH-4/SP-STO-2 backup reality, App Links autoVerify post-go.
- DEVICE-TEST-PLAN.md: the D1-D23 checklist run against the CI AAB (bundletool
  install, expected-failure captures, recording format).
```

### Combined message (only if you upload everything as one commit)

```
feat(android-spike): CI evidence pipeline + player wiring completion + docs (spike work items 5-7)

- android-spike.yml: the CI-produced, R8-minified, release-signed AAB is the only
  valid success evidence; Capacitor 9.2.0 installed CI-only with --no-save and a
  byte-for-byte guard on package.json/package-lock.json; fails fast on missing
  SPIKE_* secrets; artifacts android-spike-release-aab/-r8-mapping/-evidence.
- Completion wiring: manifest <service> for PlaybackService, MainActivity
  registration of FinishoraAudioPlugin, nativePlayer.ts (+ tests) implementing the
  same app-level player API over window.Capacitor, hooks.ts player selection,
  api.ts bearer mirroring (the calls Commit 4's message claimed but lacked).
- docs/android-spike/: README, GO-NO-GO, MEDIA3-DESIGN, PERMISSIONS,
  DEVICE-TEST-PLAN. Draft PR only; nothing merges, deploys or ships.
- LICENSES.md: Android spike section (repo rule 10).
```

## 5. Before the CI run means anything: repository secrets

The workflow fails fast (naming the missing ones) until ALL FOUR exist under
Repo → Settings → Secrets and variables → Actions:

1. `SPIKE_KEYSTORE_BASE64`
2. `SPIKE_STORE_PASSWORD`
3. `SPIKE_KEY_ALIAS` (the workflow header and the keystore one-liner use `spike`)
4. `SPIKE_KEY_PASSWORD`

Generate the throwaway keystore locally (same one-liner as the workflow header):

```bash
keytool -genkeypair -v -keystore spike-release.keystore -alias spike \
  -keyalg RSA -keysize 2048 -validity 10000 -storetype PKCS12 \
  -dname "CN=Finishora Spike, OU=Android, O=WellsApps, C=US" \
  -storepass "$SPIKE_STORE_PASSWORD" -keypass "$SPIKE_KEY_PASSWORD"
base64 -w0 spike-release.keystore   # paste as SPIKE_KEYSTORE_BASE64
```

## 6. After the upload — verify in this order

1. The branch shows the three new commit subjects (or the combined one) on top of
   `a155ece`.
2. Repo → Actions → "android-spike" run appears for the push. With secrets set it
   should produce `android-spike-release-aab`, `android-spike-r8-mapping`,
   `android-spike-evidence`; the step summary shows bundle + certificate SHA-256.
3. Open the **private draft PR** from `feat/android-finishora-capacitor9-spike` →
   `main` (draft, never ready-for-review, never merged).
4. Follow `docs/android-spike/DEVICE-TEST-PLAN.md` against the CI AAB.

## 7. Validation already performed on this package

- `android-spike.yml` parsed as YAML; triggers (push / PR-paths / dispatch),
  `permissions: contents: read`, concurrency group, all four `SPIKE_*` secret wiring,
  the byte-for-byte manifest guard, `--no-save` install of `@capacitor/*@9.2.0`,
  JDK 21 + Gradle 9.0.0 + `:app:bundleRelease :app:testReleaseUnitTest`, jarsigner
  verify and the four artifact uploads were all programmatically verified.
- `AndroidManifest.xml` XML-parsed: `.audio.PlaybackService` declared,
  `exported="false"`, `foregroundServiceType="mediaPlayback"`, and exactly the six
  permissions documented in `PERMISSIONS.md`.
- `MainActivity.java`, `api.ts` (mirror in BOTH fetch paths + sign-out clear),
  `hooks.ts` (selector), `LICENSES.md` (new section + the pre-existing tables intact)
  were all verified by content checks.
- `nativePlayer.ts` + `nativePlayer.test.ts` were EXECUTED with the repository's own
  runner (`node --experimental-strip-types --test`) against a local copy of the real
  `capacitor.ts` and `queue.ts` (PlaybackQueue/SleepTimer): **15/15 tests pass**. The
  root `npm test` glob already includes `apps/earshelf/src/native/*.test.ts`, so these
  run automatically in repo CI too.
