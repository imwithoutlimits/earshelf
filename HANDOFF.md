# Handoff: earshelf + Tapestry on one foundation

This is the single current description of the project. If anything here disagrees with older notes, this file wins. Rules for AI tools are in `AGENTS.md` (read it first). The product requirements are in `earshelf_n_tapestry.pdf` (kept by the owner, not in the repo).

## 1. What this is
Two products from one repository:
- **earshelf**: turns documents into organised, listenable, searchable audio (`apps/earshelf`). Live.
- **Tapestry**: find, collect, listen to and reflect on Scripture (`apps/tapestry`). Built, now being tested.

They share one GitHub repo, one Supabase project (same logins), one server, and common code in `packages/`. They look different on purpose: earshelf is blue-teal, Tapestry is mulberry and gold.

## 2. Where things run, and what triggers a deploy
| Piece | Where | Triggered by |
|---|---|---|
| Websites | **Two Netlify sites** from this repo. Both use the root `netlify.toml`, Base directory empty, command `npm run build:site`, publish `site-dist`. The Tapestry site has the setting `SITE_APP=tapestry`; the earshelf site has none. | A push to the site's production branch (normally `main`), and deploy previews for pull requests |
| Server | `services/api` on a free **Oracle Cloud** machine (2 CPU, 12 GB) managed by **Coolify**, from `deploy/docker-compose.yml`: services `api`, `kokoro` (voices), `ollama` (optional free AI) | A push to the branch Coolify tracks (`main`) if the webhook is on, or the Redeploy button |
| Database, logins, files | **Supabase** (tables, Row Level Security, Auth, Storage buckets `originals` and `audio`) | SQL files in `supabase/migrations` are run **by hand** in the SQL Editor. Nothing runs them automatically. |
| Payments | Lemon Squeezy sends signed webhooks to the server | Webhook only. A "thank you" page never grants access. |
| Checks | GitHub Actions `.github/workflows/ci.yml`: `test` (unit tests, type check, earshelf build), `server-image` (builds the server for ARM), `licenses` | Every push and pull request |

**Consequence:** merging to `main` redeploys both websites and the server together. Always use a branch and a pull request, and read the Netlify deploy preview for each site before merging.

## 3. Folder map
- `apps/earshelf`, `apps/tapestry`: the two React/Vite web apps (PWAs). Plain CSS, no Tailwind or Radix. Dialogs use `Sheet` from `@wells/ui`.
- `packages/core`: earshelf document model, parsing, narration, search, exporters and other earshelf logic.
- `packages/audio-player`: queue, sleep timer, voice engines, controller, TTS provider interface (earshelf).
- `packages/billing`: plans, feature gates, usage limits, Lemon Squeezy webhook logic, per-product plan variants.
- `packages/auth`: Supabase client factory, API helper (`makeApi`), session hook, sign-in form. Both apps use it.
- `packages/offline`: sync engine pieces (change queue, status, paging changes down), settings helpers. Each app supplies its own tables.
- `packages/ui`: `Sheet`, `ErrorBoundary`.
- `packages/scripture`: Bible books, reference parser, query classifier, passage ids, verse-file parser, memorization, AI guardrails, the 16 starter wells (editorial draft).
- `packages/activity`: XP and daily cap, levels, the listening "thread" with a weekly rest day, weekly target, badges, weekly insight.
- `packages/design-tokens`: earshelf colour and font tokens. Tapestry's tokens live in `apps/tapestry/src/styles.css`.
- `services/api`: the Node server. Earshelf routes under `/v1/...`; Tapestry routes in `services/api/src/tapestry/` under `/v1/tapestry/...` (merged in `server.ts`). Product for plan checks is decided from that path prefix.
- `supabase/migrations`: SQL files `0001`-`0005` (shared and earshelf), `0050` (Tapestry content), `0051` (activity). Next free numbers: earshelf `0006`-`0049`, Tapestry `0052` and up.
- `scripts/build-site.mjs`: builds earshelf or Tapestry for Netlify (see section 2).
- `apps/tapestry/preview`: a demo bundle (in-memory stand-ins for the database) for showing the UI without servers. Not part of production.

## 4. Rules that keep both apps safe (invariants)
1. One repo, one Supabase project. Shared tables carry a `product` column (`'earshelf'` or `'tapestry'`). Entitlements are per product. Row Level Security: people see only their own rows. Never remove it.
2. Every new shared table needs a `product` column and an entry in `PRODUCT_TABLES` (`services/api/src/supa.ts`) so account deletion, sync and export only touch that app's rows. Earshelf can never delete or read Tapestry's data, and vice versa.
3. Migrations are append-only. Never edit one that exists.
4. Tapestry's activity tables (`xp_events`, `activity_days`, `listening_sessions`, `badge_awards`, `weekly_insights`) can only be written by the server (service role or the `record_activity` function). The phone reports what happened; the server decides points, caps the day and keeps the record.
5. Scripture tables (`translations`, `bible_*`, `curated_*`, `verse_topics`...) are public-read, server-write. A translation's text is readable only when `translations.enabled = true`, which is set only after its license is reviewed. WEB (`engwebp`, public domain) is the only one reviewed.
6. Scripture text is never generated or altered by AI. Tapestry AI only chooses and orders passages from a candidate list, writes reflection questions, and drafts well names; every output is validated (`guard.ts`) and labelled "Suggested by AI" or "AI-generated reflection prompt". If no AI is configured the app falls back to curated content.
7. Secrets: the website only has `VITE_*` values (publishable key). The server (Coolify) holds the secret key, Lemon Squeezy secret and API keys. Nothing secret in git.
8. Packages are configured by parameters, not by `import.meta.env`. Only `apps/*` read `import.meta.env`.
9. `services/api` imports packages by relative path (`../../../packages/...ts`) because the Docker image copies the folder tree. Packages import each other as `@wells/...`.
10. Server and package code runs under Node type stripping (Docker uses `--experimental-strip-types`; tests use `node --test`). Plain TypeScript only: no `enum`, `namespace`, parameter properties; import local files with `.ts`.
11. Plans change only through verified webhooks. The webhook reads `product` and `user_id` from the checkout's custom data and maps variants per product (`LS_VARIANT_EARSHELF_*`, `LS_VARIANT_TAPESTRY_*`).
12. Decisions already made, do not reverse without asking: plain CSS on tokens; Supabase is the source of truth with an IndexedDB offline copy and a change queue; new Supabase keys (publishable on the website, secret on the server in the `apikey` header only); voices through a provider interface and Edge voices owner-only; AI answers cite sources and say when not found; spaced repetition is SM-2 style.

## 5. Settings by place (names only; values are never in the repo)
- **Netlify, both sites:** `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_API_URL`. Earshelf only also: `VITE_LS_CHECKOUT_PLUS`, `VITE_LS_CHECKOUT_PRO`, `VITE_LS_PORTAL_URL`, `VITE_SENTRY_DSN`. **Tapestry site only:** `SITE_APP=tapestry`.
- **Coolify (server):** see `.env.example` section 2. Important ones: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `ALLOWED_ORIGINS` (both Netlify addresses, comma separated, no trailing slash), `LEMON_SQUEEZY_SIGNING_SECRET`, `LS_VARIANT_*`, `TAPESTRY_TRANSLATION_ID`, `TAPESTRY_ADMIN_USER_IDS`, `AI_PROVIDER`/`AI_BASE_URL`/`AI_API_KEY`/`AI_MODEL`, `TTS_*`, `ELEVENLABS_*`, `EMBED_*`, `EDGE_TTS_*`, and for earshelf reminder notifications `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (see section 12).
- **Supabase:** Authentication, URL Configuration must list both site addresses as redirect URLs. Storage buckets and policies come from the migrations.
- **Shared AI setting:** there is one `AI_*` setting for the whole server, so changing it changes earshelf's summaries and quiz answers as well as Tapestry's.
- **Voices:** natural voices appear only when the API has an engine switched on: for Kokoro that means `TTS_KOKORO_HOSTPORT` (for example `kokoro:8880`) must be set on the API service and reachable from it. Ollama is used for AI summaries and search (`AI_*`, `EMBED_*`), not for speech. Natural voices are also a Plus feature (`natural_tts` in `packages/billing/src/plans.ts`), so a free account will not be able to use them. earshelf generates server audio through the provider interface (Kokoro container, ElevenLabs, an OpenAI-compatible endpoint via `TTS_OPENAI_*`, Edge voices owner-only). Tapestry currently uses the browser's built-in voice only. Connecting Tapestry to server voices must go through the same provider interface and the existing `/v1/...` audio routes, not a new vendor.

## 6. How to change things safely
1. Create a branch. Make one small change. Run `npm install`, `npm test`, `npm run typecheck`, `npm run build`, `npm run build:tapestry`.
2. Push the branch. Open a pull request. Wait for GitHub's `test`, `server-image` and `licenses` checks (green) and for Netlify's two deploy previews.
3. Open each Netlify preview and look at it (earshelf must still load; Tapestry must still show Tapestry).
4. The owner merges. Watch both Netlify deploys and the Coolify deployment finish healthy, then run the manual checks in `GUIDE.md`.
5. If something breaks: Netlify, Deploys, publish the last green deploy. Coolify, Deployments, redeploy the last good one. GitHub, revert the pull request. Database changes are additive and are not undone.

Recipes:
- **New earshelf or Tapestry screen:** add under that app's `src/views`, keep states (loading, empty, error, retry, offline), reuse `Sheet`, follow the app's tokens. Do not touch the other app.
- **New database table:** new migration file, RLS, `product` column, `PRODUCT_TABLES`, tell the owner to run the file. Never edit old ones.
- **New server route:** earshelf routes in `server.ts`; Tapestry routes in `services/api/src/tapestry/routes.ts`. Add a unit test. Check the plan with `getPlan(userId, product)`.
- **Changing UI look:** change tokens, not hard-coded colours. See section 7.
- **New dependency:** add it to the package that needs it, record the license, and check the `licenses` job.

## 7. Design systems
**Tapestry** (`apps/tapestry/src/styles.css`): calm, reflective, uncluttered. Three themes by `data-theme` on `<html>`: `dark` (default), `light`, `field` (mulberry colour field). Colours are CSS variables `--bg --surf --ink --mut --line --acc --fg --tx --dot --today --vw`. One gold accent for the primary action. Fonts: Newsreader (`--s`, verses and headings) and Instrument Sans (`--f`, interface). Motifs: thin hairlines, a constellation of stars for a well, a weekly "weave", pills, no stacked cards. Sentence case. 44px targets. AI content always labelled. Calm gamification: no confetti, no red warnings, no guilt wording; one rest day a week keeps the thread. Scripture is shown as stored, never rewritten.
**earshelf** (`packages/design-tokens/tokens.css`, `apps/earshelf/src/styles.css`, `apps/earshelf/src/look.css`): three looks chosen in Profile, kept per person and synced: **Light** (cream and ink, red accent, serif), **Dark** (black, yellow accent, Barlow Condensed headings), **Blue** (cobalt and cream, Outfit). Colours are tokens in `tokens.css`; `App.tsx` sets `data-theme` (the choice, absent for "match my device") and `data-look` (what is on screen) on `<html>`. The library can be shown as a shelf, grid or list (small switch at the top of the shelf; setting `homeLayout`). Do not use earshelf colours in Tapestry or the reverse.

## 8. Status
**Done and unit tested (`npm test`, 120 tests):** shared packages; earshelf using them; per-product billing and entitlements; Scripture and activity logic; Tapestry server routes (recommend, reflect, well-draft, search, activity, target, owner setup); migrations `0050`, `0051`; Tapestry app (Home, Wells, Activity, Search, Passage, Memorize, Player, Profile); GitHub checks green on the `tapestry` branch.
**Built but only partly verified:** The earshelf facelift branch (three looks, shelf/grid/list library, reader with player dock, Activity tab, search icon on the library screen) was checked in a headless browser: the earshelf Playwright specs were run locally in a headless browser (19 passed, 3 failed). The 3 failures also fail on the original code before this branch and were left alone: the accessibility scan of the Wells screen on the original colours, `create a well` (its `.check()` on a checkbox that is saved to IndexedDB first), and `library still opens offline`. The `skip link` spec is intermittent on both the original and this branch (it presses Tab before the page has necessarily rendered). The new `looks.spec.ts` (tabs, search icon, shelf/grid/list, three looks, Activity, and accessibility scans of Library, Activity, Profile and the reader in light, dark and blue) passes. Cross-device listening time (see section 11) has unit tests for its rules and the server check, but has **not** been tried against live Supabase or a deployed API by a person. Tapestry has been exercised in a headless browser with stand-ins and type-checked in CI, but not tested against live Supabase and the live server by a person. Earshelf's refactor onto the shared packages passes CI but has not been used in a browser since. Earshelf's Playwright specs (`apps/earshelf/e2e`, run with `npm run test:e2e -w @wells/earshelf`) are not run by CI.
**Not built yet:** syncing Tapestry wells, notes and bookmarks across devices (only activity syncs); Tapestry upgrade/payment screen; Kokoro server voice for Scripture; reminders and scheduled listening (table exists, no sender); translation comparison; guided paths content; sharing; Tapestry browser tests; per-app AI settings.
**Needs a human:** read the 16 starter wells (`packages/scripture/src/starter.ts`, marked `draft`); run the owner setup in Tapestry's Profile and read its report.

## 9. Known traps
- Uploading to `main` redeploys everything. Use branches.
- `apps/tapestry/netlify.toml` is an unused alternative (only read if Netlify's Base directory is set to `apps/tapestry`). Leave it; do not delete or "fix" the root `netlify.toml`.
- Type check in CI covers `packages`, `services`, earshelf and Tapestry. React and Dexie types are real in CI; a local environment without them will show false errors.
- `import.meta.env` values are baked in at build time. Changing a Netlify variable needs a new deploy.
- Test count and numbers in older documents are out of date. Trust `npm test`.

- `deploy/docker-compose.yml` uses `context: .` (not `..`) on purpose: Coolify runs compose from the repo root, so a `..` context points outside the repo and the server build fails with "lstat /artifacts/services: no such file". Do not change it back.

## 10. Starting prompt for an AI tool
> Read `AGENTS.md` and `HANDOFF.md` in full before doing anything. This repository runs two live products. Work only on a new branch, never on `main`. Keep every change small and limited to what I ask. Do not touch migrations that already exist, the Netlify build files, environment variable names, or tests. Before you say you are done, run the commands in section 6 and report the results, the files you changed, and anything I must do by hand. If anything in my request would conflict with these rules, stop and ask me first. My request is: [paste your request here].

## 11. Earshelf facelift branch: what changed and what to do by hand
**What changed.** Tabs are Library, Wells, Activity, You (Search is now an icon at the top right of Library). Three looks. Library as shelf, grid or list. Reader with chapter label, ⋮ menu and a player dock (-15s, +30s, speed, bookmark, full player). Activity shows the listening streak, this week and a weekly goal, then Recently played and Saved passages as before. Documents get generated covers.

**A bug that was already in the repo, fixed.** In `packages/audio-player/src/controller.ts`, `set()` passed the previous snapshot into `build()`, whose trailing `...p` overwrote the fresh document, place and length with stale values, so the player never showed. The fix is a few lines and has a regression test (`controller.test.ts`) that fails on the old code.

**Listening time across devices, with no database change.** The app counts time on the device (works offline and signed out) and, when signed in, sends what the server has not seen to a new route `POST /v1/earshelf/activity` (`services/api/src/earshelf/activity.ts`, registered by two lines in `server.ts`). That calls the existing `record_activity` function with `product = 'earshelf'` and awards no points. The app reads its own `activity_days` rows (product `earshelf`) back for the Activity screen. The weekly goal syncs with the other preferences. Tapestry's route, tables and packages are untouched.

**Do by hand.**
1. Create a branch, copy the files in, run the commands in section 6.
2. Redeploy the API (Coolify). Until it is redeployed, the app still works and counts time on each device; it just cannot share the time between devices.
3. Run `npm run test:e2e -w @wells/earshelf` locally (not run by CI). Two existing specs reached Search through the old tab; only that navigation step changed (they now press the Search icon, and Profile is now You).
4. Check the two Netlify previews as in section 6, and look at all three looks on a phone.

**Known limits.** Time listened is the time the player was playing on that device, counted per local day. A day counts toward the streak after one minute and one rest day a week is forgiven (the shared rules in `@wells/activity`). A device offline for more than 30 days cannot report older days. Streaks do not yet award points or badges in earshelf.

## 12. Earshelf second round: playback, reminders, import choices
**Resume and Now playing.** The Resume button now loads the book and starts it straight away and opens the full player ("Now playing"), without opening the reader (`ResumeLoader.tsx`, `player.prime()` runs inside the tap so browsers allow sound to start). The same path is used when a reminder notification is tapped (`/?continue=<book id>`).

**Moving waveform.** `LiveWave.tsx` draws one bar per spoken word and scrolls them past a fixed playhead, so it moves with every word rather than once per sentence. Position comes from `player.getPosition()` (word boundaries for device voices, the audio clock for natural voices). The small swell around the playhead follows the speech rhythm. It is a picture of the speech, not the real audio signal: a browser does not let a page read the audio of a device voice.

**Lock screen and background playback.** Two parts. (1) The Media Session now sends artwork, a position/seek bar and seek handlers. (2) The keep-alive sound the original code used was exact silence at 1% volume, which Chrome treats as not playing, so the page was not kept alive and no media notification appeared. It is now ten seconds of a 25 Hz hum at about -50 dB, which counts as audible but cannot be heard on a phone. **This has not been tested on a real phone**; it was written to the specifications and checked in a desktop browser only. Device voices (the browser's built-in speech) can still pause when the screen locks on some phones, because the browser owns them. Natural voices are real audio files played through an audio element, which is the reliable way to keep playing on a lock screen.

**Reminder notifications.** Uses Web Push, with the encryption and VAPID signing written with Node's built-in crypto (`services/api/src/earshelf/webpush.ts`, tested byte for byte against the RFC 8291 example), so there is no new dependency. (The usual `web-push` library is MPL-2.0, which AGENTS.md says to ask about first.) Subscriptions and a short "sent today" log are stored in the existing shared `notifications` table (`kind` = `push_subscription` or `push_sent`, `product` = `earshelf`), so there is **no database change**. The planner (`packages/core/src/notify.ts`) allows at most 3 a day, none at night (21:30 to 07:00 local), none once the person has listened today, a morning daily read, a midday continue, an evening streak reminder only when a streak of 2 or more is at risk, fewer after 3 and 7 days away, and none after 14. The server checks every ten minutes while it is running; **run one API instance only**, or each instance will send.
To turn on: generate keys once with `node -e "const c=require('crypto');const e=c.createECDH('prime256v1');e.generateKeys();console.log('VAPID_PUBLIC_KEY='+e.getPublicKey('base64url'));console.log('VAPID_PRIVATE_KEY='+e.getPrivateKey('base64url'))"`, set both in Coolify together with `VAPID_SUBJECT=mailto:you@yourdomain` (a real address you read), and redeploy the API. Keep the private key secret and never change the pair once people have turned reminders on (they would need to turn them off and on again). On iPhone, web push only works after the app is added to the Home Screen.

**Import choices.** Every item in the "We found" list can now be ticked whether or not it was detected (before, anything with zero found was greyed out). New things to skip: tables, figure captions, web and email addresses, table of contents, code blocks, emoji. A collapsed list lets whole chapters or sections be skipped (for example acknowledgements, index, appendix), with a button that ticks likely back matter. The same list is in the reader's Reading settings. Titles such as "Unknown", "Untitled", "Microsoft Word - ..." or a phone's file number are no longer used; the first heading is used instead, and the title and author can be typed on import and edited later from the document's options (the "..." button).

**Library count.** The shelf now lists every document. Before, the book shown in the Resume card was left off the shelf, so a library of 5 showed 4 and the free limit of 5 looked wrong. The count now reads "5 of 5" on the free plan.

**Tabs.** The Wells tab uses the same water-drop icon as Tapestry (`components/WellsIcon.tsx`, copied from Tapestry's `ui.tsx`; Tapestry itself is untouched).

**Test on a real phone before merging.** (1) Resume starts audio and opens Now playing. (2) With a natural voice: lock the screen, audio continues, and the lock screen and notification shade show title, artwork, play/pause, skip and a seek bar. (3) With a device voice: lock the screen and note whether it continues. (4) Turn reminders on in You, send a test, tap it with the app closed and open. (5) The dark reader's waveform scrolls word by word.

## Upgrade pass: Creem, trial, Google sign-in, tiers (latest)

Read `UPGRADE-GUIDE.md` for the owner steps. What changed in the code:

- **Payments are Creem now** (`packages/billing/src/creem.ts`, `services/api/src/billing.ts`). Routes: `POST /webhooks/creem` (signature `creem-signature`, hex HMAC-SHA256), `POST /v1/billing/checkout`, `POST /v1/billing/portal`. The plan is computed from ALL of a person's Creem subscriptions every time, so webhook order cannot matter. Plans from the owner's SQL (`source = 'manual'`) and old Lemon Squeezy rows are never overwritten by an ended Creem subscription. Lemon Squeezy code is kept but unused. New optional env: `CREEM_API_KEY`, `CREEM_WEBHOOK_SECRET`, `CREEM_TEST_MODE`, `CREEM_PRODUCT_<APP>_<PLAN>_<MONTH|YEAR>` (also passed through in `deploy/docker-compose.yml` and listed in `.env.example`).
- **7-day trial** of `TRIAL_PLAN` (Pro) once per person per app: table `trials` and function `start_trial()` (migration `0006`). People can read their row, never write it. It is deliberately NOT in `PRODUCT_TABLES` so "delete my content" cannot reset it. The effective plan is `resolvePlan()` in `packages/billing/src/trial.ts`, used by the server (`getPlan`) and the apps (`planStore`). This is a deliberate exception to "plans are granted only by the payment webhook": the trial is granted by the database function with the server clock, never by the browser.
- **Free Kokoro preview:** `/v1/chunks` lets the Free plan use the `kokoro` engine only, counted in the daily metric `kokoro_preview_minutes` (20/day, `consume_usage_daily`), and returns the audio inline without writing to storage (`ephemeral` in `tts/generate.ts`).
- **Plan screens** live in `packages/ui/src/plans.tsx` and `planHost.tsx` (`PlanHost` is mounted once in each app shell); copy and prices in `packages/billing/src/pitch.ts`. Anything not built yet is marked `soon: true` there. `SELLABLE` decides which paid plans can be bought; Tapestry Pro is off sale until it has real features.
- **Google sign-in:** `packages/auth/src/google.ts` and the button in `SignIn` (`VITE_GOOGLE_SIGNIN=off` hides it). Needs the Google provider switched on in Supabase.
- **Server self-check:** `GET /status` (yes/no settings and whether Kokoro answers) and `SETUP PROBLEM` lines in the log at start (`services/api/src/diagnostics.ts`).
- **Tier moves:** `multi_speaker` and `audio_export` moved from Pro to Plus; Plus exports are capped at 5 a month (`audio_exports`). Reference-list and citation removal in the import cleanup is Plus (`smart_cleanup`).

Not built yet (shown as "Soon"): advanced search and tags, link sharing, Talk to Your Library, private podcast feed, shared vaults, priority queue; Tapestry natural-voice narration, audio memorization loops, side-by-side translations, soundscapes, partner sharing, group wells, cross-reference map, Hebrew/Greek word study, dramatized narration, family vaults, sermon generator. Data-heavy ones need an approved data source first.

Could not be run where this was written (no packages installed): the React/Dexie type check and the browser tests. CI runs them.

## Run 2: features that were "Soon" (latest)

No migration this run. New server routes: `POST /v1/ai/library-ask` (Pro, `library_chat`) and `POST /v1/tapestry/study-guide` (Pro, `sermon_generator`).

- **Tags and advanced search (Plus, `tags_search`)**: pure logic in `packages/core/src/library.ts` (`parseLibraryQuery`, `searchLibrary`, `addTag`, `tagCounts`); tags live in `DocRecord.tags` and sync through the existing `documents.tags` column. Editing tags does NOT touch `updatedAt`, so it never triggers a re-index or new audio. Re-cleaning a document (`reprocess`) now keeps tags and `sourceUrl`.
- **Share a link (Plus, `link_sharing`)**: only web articles. `DocRecord.sourceUrl` is saved on import and stays on that device (no database column). `makeShareLink` in `packages/core/src/share.ts` produces `/?import=<url>`, which the existing `parseShare` already understands. No content is hosted.
- **Talk to Your Library (Pro)**: `semanticPassages` (full passages) then `askLibrary` in `services/api/src/ai/library.ts`. Every answer must cite a passage that was really retrieved or it is shown as "not found". Passages are treated as data, never instructions.
- **Tapestry Plus: Compare**: `alignVerses` in `packages/scripture/src/compare.ts`; the Compare sheet in `views/passage.tsx` is gated by `translation_compare`. It shows whatever translations are enabled in the database.
- **Tapestry Pro**: study guide and talk outline (`packages/scripture/src/studyGuide.ts`, `services/api/src/tapestry/studyGuide.ts`) stays inside AGENTS rule 9: the AI only orders, labels and asks open questions, and `assembleGuide` keeps only the chosen passages and guardrail-clean text; verses are inserted from the person's own Bible text. Spaced recall (`recall.ts`, SM-2 style, Pro only; Free and Plus keep `nextReview`) and streak analytics (`packages/activity/src/analytics.ts`).
- Tapestry Pro is on sale (`SELLABLE.tapestry`). Still "Soon": earshelf podcast feed, shared vaults, priority queue; Tapestry natural voice, audio memorization loops, soundscapes, partner sharing, group wells, cross-reference map, Hebrew/Greek, dramatized narration, family vaults.

## Run 3

- **Priority rendering (Pro `priority_queue`)**: `services/api/src/tts/gate.ts` is one shared line in front of the voice engine (`renderGate` in `tts/generate.ts`, slots from `TTS_RENDER_SLOTS`, default 2). Pro = high, normal, Free preview = low; anyone waiting 30 s or more goes next, so nobody starves. Exports use it too.
- **Tapestry soundscapes (Plus `soundscapes`)**: `apps/tapestry/src/ambient.ts` makes rain and a pad with Web Audio (no audio files, nothing to license); `views/ambient.tsx` has `AmbientHost` (mounted in `App.tsx`, follows the player) and `AmbientControls` (player screen). Pure parts and tests in `packages/scripture/src/ambient.ts`.
- **Guided memorization loop (Plus `memorize_loops`)**: `loopPlan` in `packages/scripture/src/loop.ts`, run by `Memorize` in `views/passage.tsx` using the device voice (`apps/tapestry/src/speech.ts`).
- **Status page** warns when `AI_API_KEY` or `EMBED_API_KEY` is empty (`aiEnabled`, `embeddingsEnabled`).
- **Waiting on the owner's approval** (see `UPGRADE-GUIDE.md` Part 12): AI-written sermon text (changes AGENTS rule 9), podcast feed storage, shared vaults and partner sharing (new tables), cross-reference map data (OpenBible CC BY 4.0), Hebrew/Greek data and license, Scripture narration storage. Do not start these without that approval.

## Run 4 (owner-approved items 1 to 6)

New migrations: `0007_podcast_feed.sql`, `0008_shared_vaults.sql`, `0053_cross_references.sql` (all run by hand). New optional env: `PUBLIC_API_URL`. New action: `load-cross-references.yml` (dry run first).

- **AI message draft** (`sermon_generator`, route `POST /v1/tapestry/sermon-draft`): owner-approved change to AGENTS rule 9 WITH LIMITS that live in code in `packages/scripture/src/sermon.ts` (`cleanProse`/`assembleDraft`): no quoting or restating chosen passages (6+ words in a row), no promises, no medical advice, no speaking for God, no unchosen passages, labelled as an AI draft; verses are inserted by the app. Counts as 2 `ai_requests`. Do not loosen these checks without the owner's explicit approval.
- **Podcast feed** (`podcast_feed`): `services/api/src/podcast.ts`. Secret token per person, public routes `/feed/<token>.xml` and `/feed/<token>/<episode>.<ext>` (302 to a one hour signed storage link), 5 episodes / 300 MB / 60 days, hourly-ish sweeper. Episodes point at finished export files; expiry deletes the file.
- **Shared vaults and partner sharing**: `services/api/src/vaults.ts` (all rules server-side; tables are not readable by clients). Tapestry shares wells only (`well`), earshelf shares `link` and `note` only, never files or book text. Limits 2/8/25 people, 5 owned vaults, 200 items, 50 comments per item, 8 character code (no 0 O 1 I). Owner needs the plan (Tapestry partner = Plus `partner_sharing`, family and group = Pro `family_vaults`, earshelf = Pro `shared_vaults`); members need none. Vault tables are in `PRODUCT_TABLES`. UI: `packages/ui/src/vaults.tsx`, `apps/earshelf/src/components/VaultsCard.tsx`, `apps/tapestry/src/views/together.tsx`.
- **Cross-references** (`cross_ref_graph`): OpenBible.info CC BY 4.0, `packages/scripture/src/crossrefs.ts`, loader `scripts/load-cross-references.mjs` refuses a file it does not understand. Route `GET /v1/tapestry/cross-refs`; table readable only by the server. The credit line is shown in the app and listed in `LICENSES.md`.
- **Scripture narration** (Plus `natural_tts`): `services/api/src/tapestry/narrate.ts`, route `POST /v1/tapestry/narrate`. Never stored; WEB, KJV and ASV only (`NARRATION_TRANSLATIONS`); counts in `server_tts_minutes` for product `tapestry`; goes through the priority gate. Client: `apps/tapestry/src/views/narrate.tsx`.
- **Verified, not built**: STEPBible-Data (Hebrew/Greek) is CC BY 4.0, credit "STEP Bible" linked to www.STEPBible.org, record changes made to the data. Waiting for the owner's go-ahead and a dry-run size check before loading anything.
- Corrected earlier guide text: extra translations are loaded by the GitHub action "Load Tapestry content" (translations input), not by Owner setup.
- Still "Soon": Tapestry advanced guided paths, Hebrew and Greek word study, dramatized multi-voice narration.

## Run 5

New migration `0054_original_languages.sql` (run by hand). New action `load-original-languages.yml` (dry run first). No new env.

- **Hebrew and Greek word study** (`interlinear`, route `GET /v1/tapestry/original`, table `original_verses`: one row per verse, words as compact JSON `[word, transliteration, gloss, strongs]`). `packages/scripture/src/original.ts` reads STEPBible TAHOT/TAGNT by each file's own header row. The Hebrew reader is tested on real TAHOT rows; the **Greek layout is assumed and unverified** until the first dry run, and the loader refuses a language whose file does not look right (the other language still loads). License: CC BY 4.0, credit `STEP_CREDIT` is shown in the app and in `LICENSES.md`; files are downloaded from STEPBible's repo, never copied here (their data file asks not to be redistributed). Never add TTESV (CC BY-NC).
- **Dramatized reading** (`dramatized_audio`, `mode: 'dramatized'` on `POST /v1/tapestry/narrate`): `packages/scripture/src/dramatize.ts`. Roles narrator / divine / speaker from quotation marks only; divine requires God, the LORD, Jesus or Christ named before the speech word and not as a possessive; uncertain means speaker. A test pins that no word is ever added, lost or changed. Segmentation runs over the whole passage before it is cut into parts, so a quote keeps its voice across parts. `pickCast` chooses three voices, falling back safely.
- Only "Advanced guided paths" remains marked Soon.


## Tapestry listening, wells and search fixes (after the phone test)
- **One player for everything.** `apps/tapestry/src/audio.ts` now holds both voices. With the natural voice chosen (default), the player asks `/v1/tapestry/narrate` for each passage, plays the parts through ONE reused audio element and falls back to the phone's own voice, with a plain-language note, when the person is signed out, the daily allowance is used up, the translation is not WEB/KJV/ASV or the server is down. Passages, wells, the mini player and the soundscape all follow the same player. The old section buried in each passage is gone (`views/narrate.tsx` is now a one-line "which voice" note).
- **Settings are global**, in Profile under Listening (`views/listening.tsx`): voice (natural or phone), how it reads (one voice or dramatized, Pro), the voice itself (`/v1/voices?provider=kokoro`) with a sample, speed (remembered) and the soundscape. Stored as `voiceMode`, `voiceStyle`, `voice`, `rate` in the settings table.
- **Natural voice for Free.** The narrate route no longer needs Plus. Free uses the daily `kokoro_preview_minutes` allowance (20); Plus and Pro keep the monthly `server_tts_minutes`. Dramatized stays Pro.
- **Highlight in step with the voice.** `packages/scripture/src/narrationSync.ts` (tested) turns "time in the audio" into a character position: exact at each verse start, spread over the verse's words in between. `livewave.tsx` is the same moving word wave as Earshelf's, fed by the same position.
- **Lock screen.** `packages/audio-player/src/lockscreen.ts` (hum + media session) is shared. Tapestry connects the player to it in `lockscreen.ts`; Earshelf's `PlayerController` uses the hum for every engine and through waits. Not testable without a phone: check with the app installed and the screen locked.
- **Bugs fixed:** `addToWell` filtered on `ref`, which is not an index of `items`, so Dexie threw and "Save to a well" did nothing (also blocked every other add). Search only loaded text for the first ten hits. Sign-in sheet did not close after signing in. "Download the whole Bible" did not show it was finished. Bookmark and repeat icons did not change; the sleep timer had no way to choose a time or show it was on.
- **New:** add passages inside a well you own (`views/addPassage.tsx`), vaults listed under Together in Profile.
- **Earshelf "The earshelf server is not connected yet."** means the Earshelf website was built without `VITE_API_URL`. Netlify bakes it in at build time: in the Earshelf Netlify site add `VITE_API_URL` (the same address the Tapestry site uses), then Deploys, Trigger deploy, Clear cache and deploy site. The API's `ALLOWED_ORIGINS` must also list the Earshelf site's address.

## Smooth playback, and two Earshelf voice bugs (second phone test)
- **Tapestry pauses.** The gap after a passage was up to 12 s of designed silence plus the wait for the next passage to be made. The silence is now 3 to 5 s (`finished()` in `audio.ts`) and the player gets the start of the next two passages ready while the current one plays (`lookahead`, a small cache of prepared passages, one request at a time). "Getting the voice ready…" only appears if the wait is longer than about a second. The first passage of a session still has to be made once.
- **Earshelf played the phone voice when a book was started from the library or Home.** The natural voice only learns which book is loaded when the Reader screen is open (`registerDocument`); `ResumeLoader` skipped that. It now registers the book first.
- **The "Use a natural voice" tick box switching itself off.** Synced settings were saved as one object and the newest writer replaced all of it, so a device that missed a change, or a pull that landed while the person was changing it, put the old value back. Settings now carry the time each was changed (`updatedAt` in the settings table, `__at` in the cloud copy) and merge setting by setting (`packages/offline/src/prefs.ts`, tested). The engine is also no longer reset while the plan is still loading, because that choice is synced to every device. Older copies of the app that are still open keep the old behaviour until they update; close and reopen the installed app on each device.

## Run 6: smooth listening, speed, wells, soundscape, modern look (December 2026)

What changed, by request:

- **Speed no longer falls back to 1x.** Cause: a browser puts `playbackRate` back to 1x every time a new audio source loads, which happens at the start of every audio part (Earshelf) and every passage part (Tapestry). Both players now remember the speed, write it to `defaultPlaybackRate` as well, and write it again when each part is ready (`packages/audio-player/src/engines.ts`, `apps/tapestry/src/audio.ts`). A test covers it. The top speed is now 3x in both apps (it was effectively 1.3x in Tapestry's buttons). Speed is always the person's own: a well's voice style now sets pauses only.
- **Smoother natural voice (Earshelf).** The first parts are short (about 40 s, then 100 s, then 180 s, then the usual 240 s) so the first sound starts quickly. This is `planStreamingChunks` in `packages/core/src/chunks.ts`; the app asks for it with `plan: 'v2'` and the audio key includes that plan, so audio made the old way is never mixed up with it (old downloads stay where they were but are not reused; people download again). While one part plays, the next 2 parts (3 at 1.5x or faster, 1 on the free plan or with Data Saver) are downloaded and kept on the device. They are cleared as the book moves on: only the book being listened to, only a few parts around the listener, never more than 120 MB. Switch: You > Listening > "Get the next parts ready while I listen". Explicit downloads are never touched. Exports still use the old plan.
- **Tapestry:** the same speed fix; the next 3 passages are prepared (it was 2), and each audio part is also kept in memory as it arrives, so starting a part never waits on the network.
- **AI provider rotation (server).** `services/api/src/ai/rotation.ts` + `provider.ts`. Set any of GROQ_API_KEY, GOOGLE_AI_API_KEY, OPENROUTER_API_KEY (and OLLAMA_BASE_URL); each feature goes to the next provider, and a provider that answers 429 or fails is rested and skipped. A paid AI_API_KEY, if set, goes first. `/status` lists each provider's counts. Tapestry uses it automatically (same server).
- **Open-source voice rotation (server).** `services/api/src/tts/pool.ts`. TTS_POOL_1..4 add engines (any OpenAI-style /audio/speech server). With two or more engines an "Auto" voice appears. Each audio part is spoken by one engine from start to end; a failing engine is rested for a minute. See LICENSES.md for the models checked. No new always-on service was added to docker-compose; run any extra voice server yourself and point TTS_POOL_n_BASE_URL at it.
- **Earshelf:** add books from inside a well; pin and unpin wells (setting `pinnedWells`, synced); press and hold a book in Library to select many, then Add to well; delete the private podcast feed (`POST /v1/podcast/delete`: removes episodes, their files and the address); the voice settings are no longer repeated inside the player (the per-book offline and audiobook-file actions stay there); soundscape added (You tab and the full player; Plus, same `soundscapes` feature as Tapestry); the chapter label now counts real chapters (a book with one title heading and its chapters one level down used to read "Chapter 1 of 1" all the way through).
- **Tapestry:** Home shows one verse from the well listened to most recently, new each time the app is opened; pinned wells are listed at the bottom of Home and first in Wells; pin from the Wells list or a well's page.
- **Back button (both apps):** `useBackLayer` in `packages/ui/src/back.ts`. Sheets, the full player, a book, search, review, an open well and any tab other than Library/Home each take one history entry; Back closes the top one. Only from Library/Home with nothing open does Back leave the app.
- **Look:** `apps/earshelf/src/modern.css` and `apps/tapestry/src/modern.css` are loaded last and only add or soften; delete the import to go back to the old look.

Traps:
- The folder `earshelf/` at the top of the zip is an old copy of `apps/earshelf`. It is not built or used. Nothing was changed in it.
- Not run here: the Playwright e2e tests (no browser could be installed) and anything that talks to Supabase, Creem or a real voice server. Phone-test: speed across parts, back button on each tab, long-press select, the full player on a small screen.

## Run 6b: phone-test fixes (December 2026)
- **Icons with a white frame:** the home-screen icon was drawn on the manifest's near-white `background_color` and the Earshelf maskable icon had art outside the safe zone. Now `background_color` is each icon's own colour, Earshelf's maskable icon has its art inside the safe zone, and both apps have 192 and 512 maskable icons. Android only refreshes an installed app's icon when the app is removed and added again.
- **"well_items violates foreign key" sync error:** before sending books to a well, the push now sends the wells they point to (and drops a book whose well no longer exists), and `ensureDefaultWells` queues the wells it makes (the automatic watcher is off while server data is applied, so wells made at that moment were never sent). One refused book no longer blocks the rest.
- **PDF "Invalid Root reference":** the importer now cuts junk before `%PDF-` / after the last `%%EOF` and retries, and otherwise says whether the file is incomplete, not a PDF, locked, or damaged. A genuinely damaged file still cannot be read.

## Run 6c: wells search and tags that fill wells
- Wells tab: a search icon opens a box that filters wells by name (accents and capitals ignored). Inside a well with more than 6 books there is a search box for its books.
- Adding a tag to a book also adds it to every non-smart well whose name contains all the words of the tag (`wellsForTag` in `packages/core/src/library.ts`): tag "kenyon" fills "E. W. Kenyon". Whole words only; one-letter tags and little words never match. It runs when a tag is added, not for tags already on books, and removing a tag does not remove the book from the well.

## Run 6d: fit
- `components/FitText.tsx` shrinks a title until it fits its box (hero, full player); long words are never cut. Well cards in Earshelf are a fixed 76 px tall and the same width, with the name in at most two lines (ellipsis after that). "Chapter x of y" is hidden when a document has only one chapter (it said "1 of 1" for books with no headings; the label shows the file type instead). The hero card only shows when a book is in progress.

## Run 6e: player tidy-up, "Done" fix, faster first sound
- Full player: speed is one row ending at 2x; soundscape is one row (Off, Rain, Pad, Both); the replay/bookmark buttons are two centred rows; the volume slider and device-voice picker are gone from the player (the phone's volume buttons control volume; the device voice picker moved to You > Listening). The sleep timer is a moon icon at the top right: press and hold (or tap) it to pick a time; while a timer runs the moon is lit with a small badge.
- "Done" turning back into "under a minute left": the player queued a progress report 1.5 s before the book ended, and it arrived AFTER the "finished" report and overwrote it. The queued report is now cancelled when the book ends, and `nextProgress` (packages/core/src/library.ts) refuses to un-finish a book unless the listener really starts again.
- Voice speed: the plan is now `v3` (first part about 15 s, then 40, 90, 180 s, then 240 s). Parts made ahead of time are low priority on the server so they never delay the part a listener is waiting for; the parsed document is kept in server memory for 5 minutes instead of being downloaded for every part. Audio made under plan v2 is regenerated once. The real limit is still how fast the voice server makes audio: if it makes less than about 2 s of audio per second, no app change can remove the wait.

## Run 6f: delete wells and items, join repeated wells (both apps)
- Earshelf Wells: the tick-square icon (or press and hold a well) starts choosing; Delete removes the chosen wells and their lists of books (the books stay in the library). Inside a well, the same icon (or press and hold a book) chooses books; Remove takes them out of the well only. "Repeated wells" banner: Join merges wells with the same name into the fullest one, without repeating a book. Back leaves choosing mode first. Any well can be deleted; if all are deleted, the default wells come back on the next start.
- Tapestry Wells: Select (your own wells; starter wells are fixed), Delete with a confirmation; inside one of your wells, Select then Remove for several passages; "Repeated wells" card with Join. Helpers: `deleteWells`, `removeItems`, `mergeDuplicateWells` in `apps/tapestry/src/data.ts`, and `deleteWells`, `mergeDuplicateWells` in `apps/earshelf/src/components/WellSheets.tsx`.

## Run 6g: measuring the voice and a smarter buffer
- **Measured speed.** `services/api/src/tts/stats.ts` records, for every part that is made (not cached), the seconds of audio, the work time and the time spent waiting for the engine. `/status` shows it as `voiceSpeed` (speedX = seconds of audio per second of work; worstSpeedX; avgQueuedMs). Each part's response carries `renderMs` and `queuedMs`, and You > Natural voices shows "Your voice makes audio about N× faster than real time" with a verdict for the current listening speed.
- **Look-ahead.** `lookAhead` in `apps/earshelf/src/serverVoice.ts` now keeps a cushion of ready audio sized by `bufferTargetSeconds` (120 / 240 / 420 s depending on how many times faster the voice is than the listener; up to 8 parts), tops it up every 12 s and when a part starts, runs one request at a time (two only when the voice is 3x or more ahead and not busy), ignores anything finishing after the book changed, and keeps 2 parts behind the listener.
- **Parts** are at most about 90 s (ramp 15, 35, 60, 90 s), plan `v4`. The hourly limit on parts per person went from 120 to 400. Audio made under plan v3 is regenerated once.
- If `voiceSpeed.speedX` is below about 1.5 while someone listens at 1.5x, no app change removes the waits: the voice engine needs more CPU (or a lighter model), or the book must be prepared before listening.

## Run 7: first product cycle (December 2026), from the product specs
**Earshelf**
- *Unfinished library recovery* (`packages/core/src/recovery.ts`): ranked, explainable suggestions (in progress, almost done, not started, long untouched), each with one plain reason. Snooze (1 week) and "stop suggesting" are kept in the synced setting `recoveryState`; both can be undone in "Your unfinished library". No AI, nothing about content is read. Home: "Pick up where you left off" under the resume card.
- *Listening queue* (`listeningQueue.ts`, `apps/earshelf/src/queue.ts`, `QueueSheet.tsx`, `HomeCards.tsx`): documents play one after another. Add from a book's menu, from selecting books on Home, or "Build me a queue" (continue, new, mix, or from a well; optional 10 to 60 minute target). The person's own order is never changed unless they choose Replace (which can be undone). Finished book -> next one starts by itself without opening the full player; a deleted book, or one that needs a connection for the natural voice, is marked and passed over with a message. A pause or sleep timer never advances the queue. Starting another book while a queue is lined up asks: play now, play next, or replace. Stored as the synced setting `listeningQueue` (newest change wins as a whole). **No database migration was needed.**
**Tapestry**
- *Journeys* (`packages/scripture/src/journeys.ts`, `apps/tapestry/src/journeys.ts`, `views/journeys.tsx`): 6 journeys of 7 days (one is a challenge with calendar pacing; a missed day closes nothing). References only: the text always comes from the translation. Someone part-way through keeps the version they started. Home shows "Your journey" with today's step, or "Explore journeys".
- **All journey content is a draft written for the owner to read.** Every journey has `status: 'draft'` and `reviewedBy: null`, and drafts are hidden from everyone unless previewing: build with `VITE_SHOW_REVIEW_JOURNEYS=1`, or open the app once with `?journeys=preview` on a device (`?journeys=off` undoes it). To publish a journey, read every day, then set `status: 'published'` and `reviewedBy` in `journeys.ts` (a test refuses `published` without a reviewer).
- Tapestry had no cloud sync for its own data. A small one was added (`apps/tapestry/src/sync.ts`): the `journeys` and `pinnedWells` settings travel in the person's own `user_preferences` row (product `tapestry`), newest change wins, best effort offline. Wells, notes and memorisation are still on the device only. No new table.
**Not done in this cycle (and why)**
- Analytics events from the specs: the repo has no event pipeline to put them in. Needs a decision on where events go.
- Browser (Playwright) tests for the queue and journeys: none could be run here. Logic is covered by unit tests (recovery, queue, smart queue, journeys). Please add and run e2e before release.
- Daily plan-gating (free versus Plus) for the queue: everything is free for now; say where the line should be.
- Journey audio uses the existing passage narration; there is no per-journey audio.
