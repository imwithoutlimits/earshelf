# AI Engine — how EarShelf Research finally worked, and how to repeat it

Status: live-validated 2026-12-19 (PRs #55–#63 merged/deployed; first delivery,
then Phase B + chunked audit validated end-to-end). PR #64 verifying-speed
fixes **merged 2026-12-19** (squash `b5e4ee5`, after PR #65 cleanup
`526613c`); production effect pending Coolify redeploy + one controlled run.
No secrets in this document; env names only.

This is the transferable playbook: architecture, the failure catalogue that
taught it, runbooks, and a checklist for duplicating the engine in a new
product. It describes the Research Workstation (`services/api/src/ai/`),
which shares the provider pool with summaries, ask-your-library, flashcards
and WellsGem AI features.

## 1. Architecture at a glance

```
Browser (EarShelf/WellsGem PWA, Cloudflare Pages)
  -> product Worker (Better Auth, D1/R2 gateway, research proxy, consent header)
    -> Oracle/Coolify API (services/api, in-process research worker)
      -> provider pool (Groq, Gemini*, Cloudflare Workers AI, OpenRouter)
      -> search (Tavily, Brave fallback, Firecrawl)
      -> persistence via Worker bridge to D1 (earshelf-db / tapestry-db)
```
\* Gemini only with explicit per-user/per-job consent.

Research job lifecycle (progress %): understanding 8 → searching 20 →
evaluating 40 → outlining 50 → writing 60 → verifying 82 → completed 100.
Jobs are claimed from D1 by the in-process worker; max 3 attempts; terminal
failure applies a usage refund (idempotent ledger keyed by job).

### Stages
1. **Understanding/planning** — brief: question, search queries, outline intent.
2. **Searching** — Tavily primary (daily credit cap), Brave fallback.
3. **Evaluating** — assignment-aware source scoring: BM25 relevance of source
   passages to each outline assignment + quality/diversity ranking.
   **2-per-domain cap** on leading evidence (deferred sources stay available,
   never dropped) — this ended the "8 YouTube sources" failure mode.
   Evaluator provider failure falls back to baseline classification and is
   disclosed as a caveat in the article; it never silently passes.
4. **Outlining** — sections with assignments.
5. **Writing** — bounded section writer: max 12 sections, per-section
   evidence pack retrieved by BM25 with per-source cap applied *during*
   selection and backfill from other sources (character-budget backfill:
   passage-by-passage, assembled pack never exceeds budget). One smaller
   retry per section; successful sections are never regenerated.
   Evidence budgets (assembled pack incl. titles/URLs/separators):
   quick 24k / detailed 32k / comprehensive 64k chars.
6. **Verifying** — claim audit, chunked (see §4).
7. **Delivery** — revision + sources + claims persisted, claim-local status:
   verified claims stand, qualified claims are delivered labelled with
   caveats. Nothing unverified is ever promoted to verified.

### Provider pool and consent
- Members (standard pool): Groq `openai/gpt-oss-120b`, Gemini
  `gemini-3.8-flash` (consent-gated), Cloudflare `@cf/qwen/qwen3.8-27b`,
  OpenRouter `z-ai/glm-5.3-flash` (via `OPENROUTER_MODEL`).
- **criticalAi**: writing + verifying use an isolated critical pool so
  planning/evaluating failures/rest state cannot strand synthesis/audit.
- **Consent normalisation at the pool boundary**: the D1 claim RPC returns
  raw integer `allow_gemini=1`; strict `=== true` checks silently excluded
  Gemini for consented jobs (root cause of a full day of failures).
  `normalizeAllowGemini` accepts true/1/'1'/'true', fails closed otherwise,
  and a regression test exercises the real `getAiProvider` path.
- Failover rotation with per-provider rest on failure; aggregated
  "all providers failed" errors preserve the chain (provider, status,
  latency) for diagnosis.
- Reasoning models need reasoning controls + token headroom or they return
  empty answers: OpenRouter `reasoning:{effort:'low',exclude:true}` +
  2048 max_tokens headroom; Groq GPT-OSS `reasoning_effort:'low'`;
  Cloudflare audit calls get +2048 reasoning headroom.
- Timeouts 120s (code defaults AND compose defaults — a compose default of
  60000 once silently overrode the code; check both layers).

### Observability (what made diagnosis possible)
Structured JSON logs, no prompts/user content:
- `ai_pool` — task, variant (standard/critical), members, excluded + reasons
- `research_claimed` — job/project, attempts, `allowGeminiRaw/Type/normalized`
- `research_stage` — stage + progress transitions
- `ai_provider_attempt` — provider, model, stage, outcome, status, latencyMs, restMs
- `ai_empty_answer` — finishReason, hasReasoning, maxTokens
- `ai_invalid_format` — shape only: length, brace/fence, JSON-parseable,
  filtered key names, field types, claimReviews count (never content values)
- `ai_upstream_error` — upstream body truncated 300 chars, secrets redacted
  (Bearer/Authorization/api-key patterns, known key prefixes, credentialed
  URLs, configured key itself); thrown errors stay generic for users
- `ai_pool_exhausted`, `research_completed`

Rule learned: **never diagnose from user-facing errors alone** — the pool
logs are the ground truth (they proved consent, timeouts, and which
provider actually carried verifying).

## 2. Verifying: chunked audit + qualified delivery (PR #63, live)

The original audit sent the whole article + evidence in one call:
Groq 413 (9,142 requested vs 8,000 TPM), Cloudflare empty (reasoning ate
2,400 tokens), OpenRouter invalid format, Gemini resting after writing
timeouts → 3/3 attempts died at 82%, nothing persisted.

Fix that worked:
- Audit in **chunks of ≤8 units / ≤3,500 chars claim JSON**, each with
  claim-targeted evidence ≤6,000 chars (12 passages, 2/source), 900-token
  output. Prompt ≈3.6k tokens, safely under Groq TPM. No full-article
  duplication.
- Every unit audited exactly once (coverage test asserts exact index range).
- Exact-excerpt + claim-local checks preserved; `needs_research` recursion
  preserved.
- **Missing/mistyped `claimReviews` fails validation** — a provider
  returning `{approved:true}` with no reviews cannot verify anything;
  chunk is incomplete, claims stay qualified, shape diagnostic fires.
- Partial chunk failure: units retained **qualified with explicit caveat**
  instead of stranding the job. All-chunks-fail: strict throw + draft caveat.
- Result: same project that failed 3/3 completed attempt 1, 8 sources,
  7 unique domains, YouTube 0/8, 40 claims (4 verified / 36 qualified —
  honest confidence, quality frontier is the verified ratio).

### Known verifying cost problem (PR #64, merged — redeploy pending)
Quick run took ~16 min: rotation retried slow failing providers every
chunk (Gemini 38–91s invalid — content inside code fences is
malformed/truncated, `parseJson` already strips fences; Cloudflare
68–108s empty then daily neurons exhausted; Groq invalid JSON at
verifying; OpenRouter GLM succeeded repeatedly 3–13s and carried audit).
PR #64 scopes fixes to verifying only — protect 0–80% that works:
stage affinity/success memory, absolute verification deadline through
evidence rounds, no stage-rest escape hatch, targeted gap search only,
checkpoint resume, daily-quota global rest, article export/share.
Do not describe these as live-validated until redeployed + one controlled run.

## 3. Failure catalogue (PR #55–#64 lessons)

| # | Failure | Root cause | Fix / lesson |
|---|---------|-----------|--------------|
| 1 | Never delivered end-to-end | Oversized single-call evidence (~63k chars), 45s timeout, strict JSON, weak failover, whole-pipeline retries | Bounded packs, failover pool, claim-local audit (PR #55) |
| 2 | Success path threw silently | Bridge `complete_research_job` returned number `1`, caller required `true` | Type-boundary tests on RPC returns |
| 3 | Gemini absent despite consent on | Claim RPC raw D1 integer `1` vs `=== true` | Normalise at pool boundary + real-path test (PR #60) |
| 4 | Cloudflare exactly 60s timeouts | Compose defaults pinned 60000 over code 120s | Fix defaults in every layer; verify env blank/120000 |
| 5 | OpenRouter/Groq empty answers | Reasoning models ate small token budgets | Reasoning effort low + headroom |
| 6 | Groq 413 writing | Evidence pack too large for TPM | Budgets 24k/32k/64k assembled-pack (guard, not proof) |
| 7 | Phase B would undo criticalAi | PR #58 based on old main, writer on general pool | Refresh onto main (PR #62), regression test criticalAi routing; never merge stale PR whole |
| 8 | BM25 pack starved | Per-source cap applied after global top-N, excess discarded | Cap during selection + backfill; dominant-source test |
| 9 | Verifying 3/3 death at 82% | Whole-article audit > provider limits | Chunked audit (PR #63), qualified delivery |
| 10 | `approved:true` no reviews accepted | `strict=false` validation gap | Missing claimReviews fails; exact-shape regression |
| 11 | 16-min quick run | Slow failing providers retried per chunk; needs_research re-ran pipeline | PR #64 merged: verifying-scoped affinity/deadline/checkpoint |
| 12 | Secret leakage risk in logs | Upstream error bodies logged raw | Redactor + shape-only diagnostics, server logs only |
| 13 | Refunds | Failed jobs consumed quota | Idempotent `usage_refunds` ledger, applied on terminal failure |

Meta-lessons: verify ChatGPT/reviewer claims against code and live logs
(concede what's right, correct what's wrong — e.g. fence-stripping already
existed; CI duplicate file existed in both forms). CI green ≠ live proof.
One controlled run at a time; **no blind retry** (burns search/provider
budget); stop on failure, diagnose from logs, then fix.

## 4. Runbooks

### Merge → deploy → validate (the loop that worked)
1. Draft PR, full CI green (test/licenses/server-image ×2, Pages ×3;
   Supabase Preview skipped until owner uninstalls that integration).
2. Independent review of actual diff (not PR description); fix findings on
   same branch; re-review new head.
3. Owner approves merge explicitly. Squash-merge, verify main tip.
4. Coolify: check env (timeout vars blank or 120000, `OPENROUTER_MODEL`
   set), redeploy api service, confirm fresh `research_worker_started`.
5. **Exactly one** quick controlled run. Monitor read-only (D1): terminal
   status, attempts, stage, provider/model, allow_gemini,
   revisions/sources/claims, article/brief chars, refund, source domains.
6. Pass = delivered + evidence (diversity, caveats proportionate, no 60s
   cap). Fail = stop, paste Coolify logs (`ai_pool`, `ai_provider_attempt`,
   `ai_invalid_format`, `ai_empty_answer`), diagnose, targeted fix PR.
7. Benchmark (PR #57 golden topics): single-topic on isolated preview only,
   production-host guard; never first on production.

### Env/config checklist (names only)
`GROQ_API_KEY`, `GOOGLE_AI_API_KEY` (or `GEMINI_API_KEY`),
`CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_AI_TOKEN`, `OPENROUTER_API_KEY`,
`OPENROUTER_MODEL=z-ai/glm-5.3-flash`, `TAVILY_API_KEY`,
`BRAVE_SEARCH_API_KEY`, `FIRECRAWL_API_KEY`, timeouts
`GROQ/GOOGLE_AI/CLOUDFLARE_AI/OPENROUTER_TIMEOUT_MS` blank or 120000,
`AI_MAX_INPUT_CHARS` blank/default, `CLOUDFLARE_INTERNAL_TOKEN`,
`EARSHELF/TAPESTRY_DATA_WORKER_URL`, Creem keys for billing.
Check Coolify values are saved **and** redeployed after saving.

### Quality gates
- Delivery: attempt-1 completion, no refund, revision persisted.
- Diversity: unique domains, ≤2/domain, YouTube share vs baseline.
- Confidence: verified/qualified claim ratio (frontier: raise verified).
- Caveats proportionate; no heavy Scope-notes block.
- Duration: quick should trend toward minutes, not 16 (PR #64 target).
- Benchmark golden topics on isolated preview before quality claims.

## 5. Transfer checklist (duplicate to a new product)
1. Provider pool abstraction first: failover, rest, aggregated errors,
   stage tagging, critical-pool isolation for synthesis/audit.
2. Consent/flags normalised at boundaries; test real selection path with
   raw storage types (integer 1, string, null — fail closed).
3. Observability from day one: pool membership/exclusions, per-attempt
   logs, shape-only invalid-format diagnostics, redacted upstream errors.
4. Bounded everything: evidence budgets (assembled, incl. headers),
   section writer caps, one smaller retry, no regenerating successes.
5. Retrieval: BM25 assignment-aware, per-source cap during selection +
   backfill, domain diversity cap defer-not-drop.
6. Audit chunked under the smallest provider limit; exact-excerpt,
   claim-local, missing-reviews-fails, qualified delivery, never promote.
7. Refunds/idempotency: usage ledger keyed by job, terminal-failure refund.
8. Reasoning-model handling: effort controls + token headroom per provider.
9. Timeout defaults consistent across code, compose, and dashboard env.
10. Runbook discipline: draft PR → CI → independent diff review → owner
    merge → redeploy verify fresh worker → one controlled run → logs.
    No blind retries. Backup branch before risky additions.
11. Scope discipline: when 0–80% works and 82% doesn't, fix 82% only;
    prove pre-stage behaviour unchanged in the diff.
12. Docs: keep this file updated per PR; mark draft/pending vs live honestly.

## 6. Key files
- `services/api/src/ai/provider.ts` — pool, consent, JSON parsing, diagnostics
- `services/api/src/ai/rotation.ts` — failover/rest (PR #64: stage affinity)
- `services/api/src/ai/research.ts` — pipeline, BM25, writer, chunked audit
- `workers/earshelf-api/src/internal-bridge.ts` — D1 claim/complete RPCs
- `docs/HANDOFF.md` — project handoff; `docs/archive/GUIDE-ops-archive.md` — Oracle/Coolify ops
