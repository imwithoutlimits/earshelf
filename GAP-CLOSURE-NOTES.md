# Wells · Gap Closure — implementation notes

Every item below is closed against `WELLS-PRODUCT-SPECS-GAP-CLOSURE.pdf`, in the §8 execution order.
Scripture rules, plan gates, Gemini consent, rate limits and existing public APIs are unchanged. All 502 unit tests
pass, `npm run typecheck` is clean for the base config and both apps, and both apps build.

## 1 · Comparison doc ID filter (Help me understand) — P0
- **Files:** `services/api/src/semantic.ts`, `services/api/src/server.ts`, `services/api/src/semantic.test.ts`
- **Before:** the frontend sent `documentIds` for a comparison, but `/v1/ai/library-ask` ignored them and searched the whole library.
- **After:** `semanticPassages` accepts `documentIds` (max 4, UUID-validated) and searches each named document on its own (`p_document` per doc), merging by score. The route verifies the named documents belong to the caller (404 if none do), and a belt-and-braces filter refuses any citation outside the named set (an answer that then cites nothing is reported as not-found, not shown as fact).
- **Test:** three new tests cover per-document scoping, empty-document behaviour, malformed/duplicate id handling.
- **Risk:** none known; unscoped asks behave exactly as before.

## 2 · Research finish + search fail-fast + review UX — P0
- **Files:** `services/api/src/ai/research.ts`, `services/api/src/server.ts`, `apps/earshelf/src/views/ResearchWorkspace.tsx`
- **Per-stage time budgets** (planning/writing/verifying, by depth) fail the job with a clear, retryable message instead of hanging at “writing ~60%”. A closed attempt can no longer touch storage (stage guard).
- **Review before Save (spec §5.3):** the automatic library-document link on completion was removed. A completed job now shows article + sources + evidence warnings, and nothing enters the library until the person presses **Save to library**. Listen unlocks after save. Save/Listen/History/Retry/Update all remain in the toolbar.
- **Search fail-fast** was already in place (zero sources = early actionable error); it is preserved.
- **Risk:** people who relied on auto-save must tap Save once; revision history is untouched.

## 5 · Research citation coverage + guardrail balance — P0
- **Files:** `services/api/src/ai/research.ts`, `services/api/src/ai/research.test.ts`
- The verifier now numbers **every prose block** (cited or not). Uncited paragraphs: rejected ones are dropped; kept ones carry a visible `*(uncited — check this paragraph against the sources)*` label, are stored as qualified claims, and are summarised in the caveats. Strict mode still requires reviews for every cited claim.
- Prompts loosened against empty refusals: the writer must produce the article (state limitations in-text instead of refusing), and the verifier prefers qualifying over rejecting, rejecting only contradicted/invented claims.
- **Optional polish pass:** `POST /v1/research/polish` rewords a delivered article with facts, structure, citation order and uncited labels frozen (enforced in-validate and post-call; refusal leaves the article unchanged). The result is stored as a new revision and the linked document is refreshed. “Polish wording” lives in the workspace toolbar.
- **Tests:** uncited-labelled/dropped behaviour and both polish guarantees.

## 3 · Home calm entry / anti-jump — P0
- **Files:** `apps/earshelf/src/views/Home.tsx`, `apps/earshelf/src/modern.css`
- `useResume()` now distinguishes *answering* (`null`) from *answered, nothing to resume* (`undefined`). While answering, a hero-shaped **skeleton** reserves the space (no height collapse, no late hero pop).
- The library’s stagger animation plays **once per session** (module flag), not on every return to Home.
- Lazily loaded rails (research section, due card) reserve height via `.section-loading(.tall)`.
- `prefers-reduced-motion` disables the new motion. Bundle unchanged vs baseline.

## 4 · Tapestry recommendations + create-from-feeling retrieval — P0
- **Files:** `services/api/src/tapestry/ai.ts`, `services/api/src/tapestry/routes.ts`, `apps/tapestry/src/views/search.tsx`, `apps/tapestry/src/views/wells.tsx`
- **Multi-query expansion** (`expandFeeling`): each feeling is searched under up to four theme angles, and text hits are merged per angle (`textHitsMulti`).
- **Curated + full Bible search merge** with a cached `translationAvailable` flag; when no translation is loaded the app says exactly that and what still works.
- **Diversity:** `diversifyRefs` caps per-book concentration (loosening automatically when candidates genuinely live in one book), applied to curated and AI-ordered lists.
- **Never silent empty:** thin results carry an explanation plus rewording suggestions (Search) or a one-tap guided recovery path (DraftSheet). `keepValidRefs`/`cleanPrompt` guards unchanged — no invented references.

## 6 · Reflection richness; study guide depth — P1
- **Files:** `services/api/src/tapestry/ai.ts`, `services/api/src/tapestry/studyGuide.ts`
- Reflection now asks for **4–5 varied questions** (observation, resonance, action, tension) anchored in the passage’s own phrases; `cleanPrompt` still filters. Study-guide questions are explicitly tied to the chosen passages (“depth over wordiness”, quote a phrase, no generic padding).

## 7 · Sermon/message review + server time-gate — P1
- **Files:** `services/api/src/tapestry/sermonReview.ts` (new), `services/api/src/tapestry/routes.ts`, `apps/tapestry/src/views/wells.tsx`, `supabase/migrations/0062_tapestry_sermon_review.sql`
- Statuses on the server: `pending_review → approved → exportable`. Every generated draft is stored. Only `TAPESTRY_ADMIN_USER_IDS` can approve, and the server **refuses approval and export** before the minimum elapsed time (20 min short / 45 min medium). Export text (with the app’s own verse text and draft label) is served only through the gated endpoint.
- The app shows the draft for review immediately, with a status line, a “Check review status” action, and Copy/Share enabled only when the server says exportable. Migration adds `sermon_drafts` with RLS; user deletion covers it.

## 8 · Quizzes/flashcards quality + card UI — P1
- **Files:** `services/api/src/ai/tasks.ts`, `apps/earshelf/src/views/Review.tsx`, `apps/earshelf/src/components/HelpSheet.tsx` (via CSS), `apps/earshelf/src/modern.css`
- Quizzes prefer conceptual questions with plausible distractors and cover the whole document when no section is chosen. A **light answer check** drops fill-in answers that cannot be found in their own snippet.
- Flashcards: prompts forbid duplicate ideas and request section coverage. The Review screen is now a real **flashcard** (face/back, large type, tap or Space to flip, answer kicker); generated cards in the Help sheet use the same card language. SRS grades Again/Hard/Good/Easy unchanged.

## 9 · Summaries / ask-document hybrid retrieval — P1
- **Files:** `services/api/src/ai/tasks.ts`, `services/api/src/server.ts`, `apps/earshelf/src/components/AiPanel.tsx`, `apps/earshelf/src/components/HelpSheet.tsx`, `services/api/src/ai/ai.test.ts`
- Summaries keep claims/numbers/names verbatim and use the document’s own phrases as extractive anchors with a short abstract. A document under ~120 words is returned in full with a note instead of being invented around.
- “Ask about document” is **hybrid**: server-side meaning search (when indexed) widens local keyword retrieval inside the same document; the chosen section hard-scopes retrieval (Help sheet sends `sectionId`); honest not-found unchanged.
- **Tests:** too-short-source path and section-scope sources.

## 10 · Journeys admin edit/approve — P1
- **Files:** `services/api/src/tapestry/journeysAdmin.ts` (new), `services/api/src/tapestry/routes.ts`, `apps/tapestry/src/journeys.ts`, `apps/tapestry/src/App.tsx`, `admin/js/views.js`, `admin/js/ui.js`, `admin/js/demo.js`, `admin/demo/journeys.tapestry.json`, `supabase/migrations/0063_tapestry_journey_drafts.sql`
- Admin API (gated by `TAPESTRY_ADMIN_USER_IDS`): list drafts + package journeys with `checkJourney()` reports, edit title/description/days/passages/prompts (references validated; day changes bump `contentVersion` so readers keep their version), **approve** (records the reviewer, refuses on problems — no auto-publish) and **retire**.
- Users: `GET /v1/tapestry/journeys` serves published journeys only; the app merges them over the package list and caches them for offline. Enrolments/progress keep working (same ids + contentVersion).
- Dashboard: a **Journeys** page (Tapestry) with status chips, content-check notes, an edit overlay per day, and Approve/Retire.

## 11 · Durable AI usage counters; rotation docs — P2
- **Files:** `services/api/src/ai/provider.ts`, `services/api/src/server.ts`, `services/api/src/ai/rotation.ts`, `services/api/src/ai/rotation.test.ts`, `AI-ENGINE-ROLLOUT.md`, `supabase/migrations/0064_ai_daily_usage.sql`
- `ai_daily_usage` + `bump_ai_daily_usage` RPC persist per-provider daily requests/tokens/spend (UTC day). Loaded at startup; incremented on each billable request; several API instances sum. Persistence unavailable → fail open at half-strength in-memory limits with one logged warning.
- Docs now match code: validate-then-failover, with **one same-provider retry on JSON parse failure only**, then failover (tests updated + new cases); the research provider order is documented as Tavily → Firecrawl → Brave → SearXNG.

## 12 · Provider/TTS expansion — P2
- **Files:** `services/api/src/config.ts`, `AI-ENGINE-ROLLOUT.md`
- New providers only through existing rotation interfaces: an optional env-configured extra member (`AI_EXTRA_BASE_URL`/`API_KEY`/`MODEL`/`LABEL`), skipped when unconfigured, appended after built-ins so task-aware ordering is preserved; it appears in diagnostics. TTS: the OpenAI-compatible engine shape (`makeOpenAiLike`, `TTS_POOL_*`) satisfies the chunk/streaming contract; anything else is documented as Phase 2, nothing wired in.

## §6.2 / §7 · Speed & design polish
- **Files:** `apps/earshelf/src/modern.css`, `apps/earshelf/src/views/Home.tsx`, `apps/earshelf/src/views/Review.tsx`, `apps/tapestry/src/modern.css`
- manualChunks (react/dexie/icons/fonts/importers/vendor) verified in both vite configs; Inter-only eager fonts confirmed (`fonts.ts`); Workbox runtimeCaching for fonts + audio confirmed (`vite.config.ts`); audio ahead-prefetch confirmed in `serverVoice.ts`.
- List rows: exact inventory deltas — 8px-gap card grid, 48px cover in every row, hover lift under `(hover:hover) and (pointer:fine)`, press scale, selected wash. Sheet radius 20–24 in both apps (Tapestry snapped 26→22). Poster gold play tokens already on all default blue selectors (verified `look.css` against `index.html`’s `data-theme="blue"`). focus-visible 2px accent confirmed. Flashcard visual language added. Tapestry structural parity: hover media queries, 48px buttons, 2px focus rings, sheet radius.

## §3.6 / §4.5 · verified, no change needed
- Activity insights keep the fact→language split, `topWell` fact and the SHAME filter (spec DONE MEANS met).
- Figure/table explanations stay within caption/cells/nearby text and carry the “image not analyzed” note.

## Migrations to run
1. `0062_tapestry_sermon_review.sql` (sermon drafts + review gate)
2. `0063_tapestry_journey_drafts.sql` (journey editorial store)
3. `0064_ai_daily_usage.sql` (durable AI counters + RPC)

## Explicit non-goals honoured
Scripture safety untouched; Gemini consent untouched; no full journal companion; no IA redesign; no smartwatch UI; research keeps “useful draft + review” rather than academic perfection.
