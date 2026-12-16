# Implementation guide — what changed, where it goes, how to configure it

This package contains **only the files that changed** at their exact repo paths. Copy the folders over
your repository root (or commit the files at the same paths) and redeploy the three moving parts:
the two Cloudflare Workers, the Cloudflare Pages site(s), and the Coolify AI service (`services/api`).

No file in this package touches Scripture safety, plan gates, Gemini consent, or existing public APIs.

---

## 1 · “No product route for /v1/…” everywhere — root cause and fix

### What you saw

The private podcast feed, the research workspace, Help-sheet comparisons, quizzes and flashcards,
and the “Remind me to listen” card all printed `No product route for /v1/…` — the podcast feed,
`/v1/research/project`, `/v1/ai/ask`, `/v1/ai/quiz`, `/v1/earshelf/push/config`, and more.

### Root cause (two parts)

**Part 1 — the Workers were not redeployed.** Your app talks to two backends:

```
Browser (Pages site)
   ├─ data features (library sync, documents, wells, vaults, preferences)  →  Cloudflare Worker (D1/R2)
   └─ AI, research, podcast, push, billing (services/api)                  →  Coolify AI service
```

When a Pages build has no `VITE_API_URL`, the browser sends **every** call to the Worker, and the
Worker is the gateway that must pass the AI-service calls through. The previous fix package added
that forwarding to `workers/*/src/index.ts` — but a Worker only picks up new code when **you run its
deploy** (`npm run deploy -w @wells/earshelf-api`, or the equivalent in the Cloudflare dashboard).
Redeploying only the Pages site leaves the old Worker answering from its own route table, and any
path it does not know gets its local 404: `No product route for …`.

**Part 2 — some route families were never forwarded by anyone.** Even with the previous Worker live,
these five families had no path through the gateway, because the forward list only covered
`/v1/ai/*`, `/v1/research/*`, `/v1/podcast/*` plus six single routes:

| Family | What breaks without it |
|---|---|
| `/v1/earshelf/*` | push reminders (config/subscribe/unsubscribe/test), activity, learning-day |
| `/v1/billing/*` | Upgrade to Plus/Pro (Creem checkout) and the customer portal |
| `/v1/vaults/*` | Adding items, comments, joining and sharing vaults |
| `/v1/account/*` | Delete my content |
| `/feed/*` | The private podcast RSS feed and its episode audio that podcast apps fetch |

### What changed

1. **`workers/earshelf-api/src/index.ts`** — the gateway now forwards the five missing families
   explicitly, **and** a catch-all at the end passes *every remaining `/v1/*` request* to the
   Coolify API. It is no longer possible for an endpoint the frontends call to fall through to a
   local `No product route` 404 — a future feature added to `services/api` works through the
   gateway the moment it exists. If `API_ORIGIN` is not set the gateway now says so in plain words
   (`503 gateway_misconfigured`), and if the AI service is down it answers
   `502 ai_server_unreachable` — both with a sentence, never a bare code.
2. **`workers/earshelf-api/src/routes/product.ts`** — an unknown path no longer returns the local
   `No product route for …` 404; it returns "nothing matched", which hands the request to the
   catch-all forward above.
3. **`workers/tapestry-api/src/index.ts` + `routes/product.ts`** — the same catch-all treatment for
   Tapestry (its `/v1/tapestry/*` and `/v1/admin/tapestry/*` forwarding is unchanged), so the same
   class of bug cannot appear there.
4. **Both Workers now allow the team dashboard origin** (`admin.pages.dev` and its preview
   subdomains) in CORS — the Admin sign-in screenshot failing with **Failed to fetch** was the
   browser silently blocking the request because the origin was not on the list.
5. **`services/api/src/config.ts`** — the dashboard also talks to this API directly, so
   `https://admin.pages.dev` joined the default `allowedOrigins` (you can add more, including
   preview origins, with the `ALLOWED_ORIGINS` env var — unchanged behaviour).
6. **`apps/earshelf/src/voice/intents.ts`** — the voice sheet now understands the sentences people
   actually say:
   - lead-ins are stripped before matching: **“help me play the true Nature of God”**,
     “can you open …”, “hey earshelf, please play the queue”, “I want to listen to …” all work now;
   - **“open my last book” / “play my last book”** (one of the sheet's own example chips) resolves to
     the book you listened to most recently;
   - natural study phrasings become research subjects: “help me understand grace” → research
     *grace*, “learn about the Roman Republic”, “tell me about faith”.

### What you must do — in this order

1. **Redeploy BOTH Workers** (this is the step that was missed — nothing else in this package
   matters until the new gateway code is actually live):

   ```bash
   npm run deploy -w @wells/earshelf-api
   npm run deploy -w @wells/tapestry-api
   ```

   (or Deploy in the Cloudflare dashboard for each Worker). Then verify the new code is live by
   opening each Worker's URL in a browser — `https://earshelf-api.buildingsaasapps.workers.dev/health`
   and the tapestry equivalent — the JSON must contain **`"gateway": "catch-all"`**. If it does
   not, the old Worker is still deployed.
2. Make sure each Worker has `API_ORIGIN` set to your Coolify AI service URL
   (`wrangler secret put API_ORIGIN`) — without it the gateway answers `503 gateway_misconfigured`
   with instructions instead of silently failing.
3. Redeploy the Earshelf **Pages site** (this package changes the voice sheet's parser).
4. Restart/redeploy the Coolify AI service (the `admin.pages.dev` CORS addition).

### Verify (the exact things you reported)

| Before | After |
|---|---|
| Private podcast feed → `No product route for /v1/podcast` | feed state loads; enable/rotate/delete work |
| Loading your research… → `No product route for /v1/research/project` | the running project opens with its live % |
| Compare with → `No product route for /v1/ai/ask` | the comparison answer returns |
| Quiz/flashcards → `No product route for /v1/ai/quiz` | questions/cards generate |
| Remind me to listen → `No product route for /v1/earshelf/push/config` | the reminder card loads its config |
| Admin sign-in → Failed to fetch | the dashboard signs in |
| “help me play the true Nature of God” → Not sure what that meant | the play card appears, Go starts the book |

---
## 2 · Why the research workspace said "unauthorized" / "not_found" (and the fix)

### Root cause

Your app talks to two backends:

```
Browser (Pages site)
   ├─ data features (library sync, documents, wells, vaults, billing)  →  Cloudflare Worker (D1/R2)
   └─ AI features (research, library-ask, summaries, TTS voices)       →  Coolify AI service (services/api)
```

The frontend picks the AI server address at **build time** from the `VITE_API_URL` environment
variable. If it is missing, the app falls back to the Worker URL — and the Worker only proxied **six**
routes (`capabilities`, `voices`, `preview`, `chunks`, `export/audio`, `jobs`) to the AI service.
Everything else under `/v1/research/*` and `/v1/ai/*` had no copy in the Worker, so it answered:

- **signed out** → `401 {"error":"unauthorized"}` → the pink **“unauthorized”** box (your new-user screenshot);
- **signed in** → `404 {"error":"not_found"}` → the pink **“not_found”** box (your signed-in screenshots), and the
  home research card could not load the running project screen, because `GET /v1/research/project` was one of the
  un-proxied routes.

Your production site worked because its build environment had `VITE_API_URL` set; the **preview deployment
(closing-gaps) did not**, so it fell back to the Worker and hit these errors.

### What was fixed

1. **`workers/earshelf-api/src/index.ts`** — the Worker now forwards the whole route families
   `/v1/ai/*`, `/v1/research/*` and `/v1/podcast/*` (plus `/v1/search`, `/v1/index`, `/v1/article`) to the
   Coolify AI service, exactly like the six routes it already proxied. Even a build without
   `VITE_API_URL` now reaches the research pipeline and the AI features. If the AI service cannot be
   reached, the Worker answers `502 ai_server_unreachable` with a sentence instead of a bare code.
2. **`workers/tapestry-api/src/index.ts`** — same fix for Tapestry: `/v1/tapestry/*` (wells,
   reflections, study guides, sermon review, journeys) and `/v1/admin/tapestry/*` are forwarded to the
   AI service. The owner-gated Journeys editor and sermon approval therefore work on every deployment.
3. **`apps/earshelf/src/api.ts`** — error messages now prefer the human sentence the server sends
   (“Sign in to use this.”) over the machine code (`unauthorized`, `not_found`), which previously was
   the whole error box.
4. **`apps/earshelf/src/views/ResearchWorkspace.tsx`** — the workspace now checks for a session before
   it asks the server for anything:
   - **signed out:** a quiet note — *“Research is part of your EarShelf account. Sign in from the You tab…”* —
     instead of a raw error; the composer stays browsable;
   - **signed in, list fetch fails:** a small hint under the project list; the composer is never blocked;
   - **opened from the home card:** a “Loading your research…” screen with a Back button until the project
     arrives, then the running interface with its live percentage (the progress bar and stage label are
     unchanged from the version that worked).

### What you must do

**Cloudflare Pages → your earshelf project → Settings → Environment variables** — set these for
**Production *and* every Preview branch** (this is what the closing-gaps preview was missing):

| Variable | Value | Notes |
|---|---|---|
| `VITE_API_URL` | your Coolify AI service URL, no trailing slash (e.g. `https://earshelf-api-tapestry.duckdns.org`) | AI, research, TTS, billing. Same value as on Netlify. |
| `VITE_AUTH_URL` | `https://earshelf-api.buildingsaasapps.workers.dev` | Better Auth + D1 data gateway. |

Tapestry Pages project: same two variables with the Tapestry values
(`https://tapestry-api.buildingsaasapps.workers.dev` for `VITE_AUTH_URL`).

**Cloudflare Workers** (`earshelf-api` and `tapestry-api`, via `wrangler secret put` or the dashboard):

| Variable | Value | Notes |
|---|---|---|
| `API_ORIGIN` | your Coolify AI service URL, no trailing slash | Used by the new forwarding. The default in code is `https://earshelf-api-tapestry.duckdns.org` — set it explicitly to be safe. |

With `VITE_API_URL` set, the browser reaches the AI service directly and the Worker forwarding is a
safety net; without it, the Worker forwarding alone now keeps research and AI working. Either way the
pink `unauthorized` / `not_found` boxes are gone.

---

## 3 · `TAPESTRY_ADMIN_USER_IDS` — where, what, why

### Where it goes

On the **Coolify AI service** (the service that runs `services/api`) — in its **Environment variables**
section, next to `AI_API_KEY`, `DEEPGRAM_API_KEY` and the rest. Then **redeploy/restart that service**.

It is a **server-side** setting. Never put it in a Pages/Netlify build (`VITE_*` values are readable by
every visitor — this one would make anyone an owner), and never in a Worker variable (the check runs in
`services/api`, which is the only place that approves drafts or publishes journeys).

### What the value is

A **comma-separated list of Better Auth user IDs** (UUIDs). Example:

```
TAPESTRY_ADMIN_USER_IDS=3f0c1a2e-9b41-4c8e-8d20-52f1a6b7c9d0,b21d4410-77e2-4f0a-9c31-1a2b3c4d5e6f
```

**How to find your own id** (any one of these):

1. **Tapestry app → Profile (You) tab → Owner setup** is shown only to ids on the list, but the easiest
   read-out: open the Tapestry app while signed in, DevTools console:
   `fetch('https://tapestry-api.buildingsaasapps.workers.dev/api/auth/get-session', {credentials:'include'}).then(r=>r.json()).then(d=>console.log(d?.user?.id))`
2. **Admin dashboard → Users**: the Users page lists each account's id (the same id across both apps —
   Better Auth is shared).
3. **D1 console**: `SELECT id, email FROM user;` on the auth database.

### What it unlocks (all checked on the server, per request)

| Feature | Endpoint | behaviour |
|---|---|---|
| Approve / reject a sermon (message) draft | `POST /v1/tapestry/sermon-draft/approve` | Only the owner can approve; the server still refuses until the minimum review time has elapsed (20 min short / 45 min medium). |
| Journeys editorial desk | `GET/POST /v1/admin/tapestry/journeys*` | List drafts, edit title/days/passages/prompts, approve, retire. Users only ever receive approved journeys. |
| One-time Owner setup | `POST /v1/tapestry/admin/setup` | Seeds starter content and imports the Bible translation (Profile → Owner setup in Tapestry). |

Everyone else gets `403 forbidden` with a plain-English message — by design (spec §3.8: *review/approve
required; no auto-publish*).

### Why only Tapestry and not EarShelf

These three owner actions **exist only in Tapestry** — sermon review, the Journeys editorial path and
Owner setup are Tapestry features from the spec. EarShelf has no owner-gated feature at all: its server
has no approve/publish flow, so there is nothing for the variable to gate. The equivalent
“who runs the server” switch on the EarShelf side is `ADMIN_SUPER_EMAILS` (the team dashboard login),
which already existed and is untouched.

---

## 4 · Voice feature fixed (speak **and** type)

**What was broken:** the Speak-to-your-library sheet crashed on open (`VoiceSheet.tsx` referenced an
undefined variable in its effect dependency list), so tapping the microphone appeared to do nothing.

**What changed:**

- `apps/earshelf/src/voice/VoiceSheet.tsx` — crash fixed; the sheet now renders and listens.
- A **type-it-in field** was added to the same sheet. It runs the exact same intent parser, so on any
  browser without speech recognition (or when the microphone permission is denied, or in a noisy room)
  you can type “play the queue”, “open <book>”, “research <subject>” or a question and tap Go.
- Intents are unchanged: open/play a book, play the queue, play a well, send a subject to the research
  workspace, ask a question about a book or the whole library.

Microphone listening needs Chrome, Edge or Safari (Android Chrome and Samsung Internet included). If
the browser cannot listen, the sheet says so and offers the typed path instead of failing silently.

---

## 5 · Additional TTS on the list — Z.ai open voice (GLM)

The engine list you see in the app comes from the Coolify AI service (`GET /v1/capabilities` → engines;
**You → Settings → Natural voices → Engine**). Kokoro and Deepgram were the engines; the gap-closure
round defined the `TTS_POOL_*` shape but nothing turned a Z.ai model into a selectable engine.

Now `services/api/src/tts/engines.ts` + `services/api/src/config.ts` add a first-class engine:

- **Engine id:** `zai-glm-voice` — shown in the Engine list as **“Z.ai open voice (GLM)”**, beside Kokoro
  and Deepgram, and included in the **Auto** rotation.
- **Contract:** it uses the same OpenAI `/audio/speech` engine shape as the other engines, so chunked
  synthesis, PCM/MP3/WAV decoding, pooling and streaming behave identically (the spec §2.3 requirement:
  “new engine only if it matches chunk/streaming contract”).
- **Model:** Z.ai's open-source voice model — **GLM-TTS / GLM-4-Voice** (github.com/zai-org/GLM-TTS,
  huggingface.co/zai-org/glm-4-voice-9b) served behind any OpenAI-compatible wrapper (a self-hosted
  GLM-TTS server, a vLLM/sglang deployment, or a hosted mirror that exposes `/audio/speech`).

### Enabling it (Coolify service env, then redeploy)

```
ZAI_TTS_BASE_URL=http://glm-tts:8880/v1     # your GLM-TTS / GLM-4-Voice OpenAI-style server
ZAI_TTS_API_KEY=                            # only if your wrapper needs one
ZAI_TTS_MODEL=glm-tts                       # the model name your wrapper expects
ZAI_TTS_VOICES=default                      # comma-separated voice ids the wrapper accepts
ZAI_TTS_FORMAT=mp3                          # pcm, mp3 or wav
ZAI_TTS_VOICE_FEMALE=default                # voice "Auto" uses for the woman narrator
ZAI_TTS_VOICE_MALE=default
```

Unconfigured = skipped: nothing changes for deployments that do not set it (spec DONE MEANS: features
work with only the existing providers). Two notes so you are not surprised:

1. The engine only lists voices your wrapper reports; with `ZAI_TTS_VOICES=default` you get one
   selectable voice entry — adjust to the real voice ids your deployment exposes.
2. In the app, non-Kokoro engines are **Plus/Pro features** (existing plan gate, unchanged). On a free
   account the Engine list intentionally shows Kokoro only.

---

## 6 · Research workstation layout (centered again)

The workspace keeps `max-width: min(820px, 100%)` with auto margins, and new rules make every composer
field shrinkable (`min-width: 0`, `overflow-wrap: anywhere`), so no input, pasted subject or slow CSS
load can push the card past the right edge again (`apps/earshelf/src/views/research.css`).
Verified at 360 px, 412 px and 800 px viewports: the card stays centered with no horizontal scroll.

---

## 7 · Database migrations (unchanged from the previous round, listed for completeness)

Run these **once**, in order, on your Supabase instance (SQL editor or `supabase db push`):

1. `supabase/migrations/0062_tapestry_sermon_review.sql` — sermon drafts + review gate (RLS on).
2. `supabase/migrations/0063_tapestry_journey_drafts.sql` — journeys editorial store (RLS on).
3. `supabase/migrations/0064_ai_daily_usage.sql` — durable daily AI counters + `bump_ai_daily_usage` RPC.

Nothing in this round adds a migration.

---

## 8 · Deploy order and verification checklist

**Order:** Workers FIRST (both, every package that touches them — see §1) → migrations (if not yet
run) → Coolify AI service (env: `TAPESTRY_ADMIN_USER_IDS`, optional `ZAI_TTS_*`) → Pages sites (env
vars for Production **and previews**, then re-deploy so the build picks them up).

Then check, in order:

0. **Both Workers answer `/health` with `"gateway": "catch-all"`** — if not, they are still the old
   build and every AI-family feature keeps failing. Nothing below works before this passes.
1. **Signed out** → Wells → Research the web: you see the friendly account note, not “unauthorized”.
2. **Signed in** → Wells → Research the web: your projects list loads (or the empty state) — no “not_found”.
3. **Home card** (ongoing research) → tap it: the running project opens with the percentage and stage
   (“Writing the article”), as it did before.
4. **Help sheet → Compare with another document**: the comparison returns an answer, not “not_found”.
5. **Home → microphone icon → Speak to your library**: the sheet opens; say “help me play <book>” or
   tap the mic to speak, or type a command and tap Go. “Open my last book” resolves too.
6. **Tapestry, as owner** (after setting `TAPESTRY_ADMIN_USER_IDS` and restarting the AI service):
   Profile → Owner setup works; a sermon draft can be approved after its review time; the Journeys desk
   lists drafts.
7. **After adding `ZAI_TTS_BASE_URL`**: You → Settings → Natural voices → Engine lists
   “Z.ai open voice (GLM)” and a preview plays through it (Plus/Pro plan).
8. **Admin dashboard** (admin.pages.dev): sign-in succeeds and the overview charts load.

## 9 · Files in this package (7 files, exact repo paths)

```
IMPLEMENTATION-GUIDE.md                                     this guide (updated for the gateway round)
workers/earshelf-api/src/index.ts                           catch-all gateway, 5 new forward families, admin CORS, /health gateway tag
workers/earshelf-api/src/routes/product.ts                  unknown path → null (gateway forwards it) instead of "No product route" 404
workers/tapestry-api/src/index.ts                           same catch-all gateway for Tapestry + admin CORS + /health tag
workers/tapestry-api/src/routes/product.ts                  unknown path → null instead of "No product route" 404
services/api/src/config.ts                                  admin.pages.dev added to default allowedOrigins
apps/earshelf/src/voice/intents.ts                          lead-in phrases, “last book”, study phrasings → research
```

## 10 · Files in the previous fix package (12 files — already delivered)

The list below is the earlier package, kept so the rounds stay traceable. Its changes are already in
the build you are testing; the seven files above are the only new ones.

```
.env.example                                                ZAI_TTS_* block + TAPESTRY_ADMIN_USER_IDS doc
AI-ENGINE-ROLLOUT.md                                        Z.ai engine wired in (was "Phase 2")
IMPLEMENTATION-GUIDE.md                                     new — this guide
apps/earshelf/src/api.ts                                    human error messages + isSignedIn()
apps/earshelf/src/modern.css                                voice typed-field + research sign-in note styles
apps/earshelf/src/views/ResearchWorkspace.tsx               signed-out state, quiet list errors, loading view
apps/earshelf/src/views/research.css                        workspace centering + overflow guards
apps/earshelf/src/voice/VoiceSheet.tsx                      crash fix + type-it-in fallback
services/api/src/config.ts                                  ZAI_TTS_* config block
services/api/src/tts/engines.ts                             Z.ai open voice (GLM) engine + Auto rotation
workers/earshelf-api/src/index.ts                           forwards /v1/ai/*, /v1/research/*, /v1/podcast/* …
workers/tapestry-api/src/index.ts                           forwards /v1/tapestry/*, /v1/admin/tapestry/*
```

Copy them over your repo at the same paths. The round-two change set (summaries, quizzes, journeys,
sermon review, research quality, durable counters…) is documented in `GAP-CLOSURE-NOTES.md` and is
already in the build you are testing; this package is the fix set on top of it.
