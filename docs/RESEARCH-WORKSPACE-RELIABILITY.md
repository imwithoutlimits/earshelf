# Research Workspace reliability implementation

This branch is an isolated implementation of the Research Workspace reliability audit. It is not a production deployment.

## Runtime configuration

- `AI_MAX_OUTPUT_TOKENS` defaults to 16000 (hard cap 24000). Provider-specific model limits still apply; a provider that rejects a request is eligible for stage failover.
- `AI_RESEARCH_PLANNER_PROVIDER`
- `AI_RESEARCH_EVALUATOR_PROVIDER`
- `AI_RESEARCH_WRITER_PROVIDER`
- `AI_RESEARCH_AUDITOR_PROVIDER`
- `AI_RESEARCH_PLANNER_MODEL`
- `AI_RESEARCH_EVALUATOR_MODEL`
- `AI_RESEARCH_WRITER_MODEL`
- `AI_RESEARCH_AUDITOR_MODEL`

The stage provider values are optional preferred providers: `groq`, `gemini`, `cloudflare`, `openrouter`, or `ollama`. Each research stage has its own failover pool. The matching `*_MODEL` variable can override the preferred provider's exact model ID, which supports controlled comparisons such as an OpenRouter-hosted Spark/Open model versus the existing pool. Gemini remains excluded unless the user explicitly grants Gemini consent. The legacy configured provider is a fallback for research stages rather than overriding their stage priorities.

## Evidence and verification changes

1. Source evaluation receives the assignment and BM25-selected passages rather than only the first part of each source.
2. Sources are ranked using relevance, evidence quality, independence and source type. Domain diversity is applied to the leading evidence.
3. The writer and auditor share the same ranked, passage-selected evidence pack. The full retrieved source text remains stored for exact-excerpt validation.
4. The auditor receives the title, each summary sentence, and every article sentence/list item/table row, including units with no draft citation.
5. Verified factual units must be tied to exact source excerpts. The final article receives citations from the auditor's supporting source IDs. Rejected units are removed in strict mode.
6. Evidence-gap retries search only the requested follow-up questions, retain prior evaluated sources, and evaluate only newly discovered sources.

## Execution and persistence changes

- Each stage has an independent provider pool with successful and failed attempts recorded in the article's `execution` metadata.
- The revision stores the stage execution metadata; the client can show the provider/model used by each stage.
- OpenAI-compatible token usage uses provider-reported usage when available and labels estimates otherwise.
- Research AI budget reservations are durable across API restarts and concurrent workers, with both per-provider and global daily spend ceilings (`AI_MAX_DAILY_USD` and `AI_RESEARCH_MAX_DAILY_USD`). Search-provider budgets remain in the existing durable reservation mechanism.
- Revision IDs are derived from the job ID; source and claim upserts use stable revision/source and revision/claim-index keys.
- Full source evidence is stored as a revision checkpoint. If a worker fails between revision, source, claim and project writes, a retry reconstructs the missing rows and resumes library delivery without repeating research.
- An explicit new research update discards a stale incomplete next revision before starting the new assignment.
- Final completion checks cancellation at the database/bridge boundary.
- Retry and update endpoints explicitly guard against an already active job.

## Important: deployment isolation

The checked-in `workers/earshelf-api/wrangler.jsonc` currently names the production Worker and production D1 database IDs. Do **not** deploy this branch with that file as-is and do **not** run the D1 migration against those production bindings.

A real run must use a separate preview Worker/API origin and a separate D1 database created or cloned for testing. Update a preview-only Wrangler config with those preview IDs, and point the preview API at the same preview database. The preview environment must also use test provider credentials/budgets. No preview database IDs are invented or committed here.

## Database changes

Apply the matching migration to the environment being tested:

- Postgres/Supabase: `supabase/migrations/0062_research_execution_reliability.sql`
- Cloudflare D1: `d1/migrations/0004_research_execution_reliability.sql`

The D1 bridge RPC implementation and schema map are updated in this branch. Do not apply either migration to production as part of this branch evaluation. The complete D1 schema snapshots are also updated for fresh test environments.

## Golden evaluation set

`services/api/src/ai/research-evaluation.ts` contains 12 representative topics and a 12-dimension quality rubric. The same topics should be run against each candidate stage-provider configuration and scored independently for:

- factual accuracy;
- citation precision and completeness;
- evidence coverage and source authority;
- source independence and perspective balance;
- uncertainty handling;
- depth and usefulness;
- repeatability, latency and estimated cost.

Do not compare models using different topics or rely on a single subjective score.

## Running the live benchmark

Use a test account and the isolated preview API. Do not point this script at production.

```bash
RESEARCH_API_URL=https://your-preview-api.example \
RESEARCH_AUTH_TOKEN="$TEST_USER_ACCESS_TOKEN" \
RESEARCH_DEPTH=detailed \
npm run research:benchmark -- --topic=history-01
```

The script polls the real job, checks that the saved article exists, and writes a JSON report with word count, sources, claims, search-provider distribution and stage-by-stage model/failover attribution. It defaults to one topic. Run all 12 only with an explicit `--all` because that creates 12 projects and consumes AI/search quota.

To compare a pinned candidate against the automatic pool, change the stage provider/model environment variables in the preview deployment, redeploy that preview, and run the same topic IDs again. For example, use the writer's OpenRouter provider and exact model ID in `AI_RESEARCH_WRITER_PROVIDER` and `AI_RESEARCH_WRITER_MODEL`, while keeping the other stages identical.

## Preview end-to-end validation checklist

1. Deploy this branch to a non-production API/Worker preview with isolated D1 storage.
2. Apply the two migrations to the matching preview databases only.
3. Set the same provider secrets as the known-working environment; add stage pins only when intentionally testing a configuration.
4. Create one detailed research project using a golden topic.
5. Verify the job reaches completed, the article revision is saved, the library document opens, citations resolve, and source/claim rows are present.
6. Inspect stage execution metadata and provider usage. Confirm the writer and auditor actually ran, and the auditor reviewed every content unit.
7. Repeat once with a topic that requires a follow-up evidence search to verify targeted repair.
8. Test a cancellation and a simulated delivery failure/retry in preview.
9. Only after these pass should we compare configurations across the full golden set.

A passing unit test or image build is not evidence that the deployed research pipeline has completed a real research run. That final check must happen in the isolated preview with real provider credentials.
