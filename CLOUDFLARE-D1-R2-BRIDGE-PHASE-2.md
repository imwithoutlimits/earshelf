# Cloudflare D1/R2 bridge — Phase 2

## Architecture

- Better Auth remains in the existing `shared-auth-db`; this phase does not reset it.
- `earshelf-db` is the canonical shared application database for profiles, billing, trials, usage counters and admin records; `tapestry-db` holds Tapestry product content/activity, while `earshelf-db` also holds EarShelf product data. Both receive the complete 74-table migration schema (75 for Tapestry, which also includes its existing `original_languages` table) for a compatible fresh install. The Tapestry Worker has a `SHARED_DB` binding to `earshelf-db`.
- Each product Worker exposes `/internal/v1/*` only when `X-Internal-Token` matches the Worker secret `INTERNAL_API_SECRET`. The browser must never receive this secret.
- Oracle/Coolify selects the correct Worker using `X-App-Source` and `AsyncLocalStorage`; D1 and R2 operations execute inside that Worker. Private R2 media is served through short-lived HMAC URLs.
- Existing `API_ORIGIN`, `TTS_KOKORO_HOSTPORT`, and `DEEPGRAM_API_KEY` are not renamed or modified.

## Fresh schema

`d1/earshelf-complete.sql` and `d1/tapestry-complete.sql` are SQLite/D1 translations of the repository's PostgreSQL migration table/index definitions, plus the Worker-only sync columns already present in the current D1 snapshots. The Worker-side `schema-map.ts` files are generated from the same schemas and validate table/column identifiers without runtime schema introspection. The schemas initialize all migration-backed tables (74 in EarShelf and 75 in Tapestry). PostgreSQL-only `tsvector` generated columns/indexes and cross-database foreign keys to `auth.users` are intentionally omitted; semantic ranking is implemented in the Worker RPC bridge using stored embeddings plus keyword matching. Auth identities and sessions remain in `shared-auth-db`.

The reset scripts are destructive and apply only to the two product D1 databases. They do not touch `shared-auth-db`. No Supabase data export/import is performed.

## Oracle/Coolify environment

Add these settings to the Oracle service:

- `CLOUDFLARE_INTERNAL_TOKEN`: a high-entropy random secret; use exactly the same value for both Worker secrets below.
- `EARSHELF_DATA_WORKER_URL=https://earshelf-api.buildingsaasapps.workers.dev`
- `TAPESTRY_DATA_WORKER_URL=https://tapestry-api.buildingsaasapps.workers.dev`

Keep the existing `EARSHELF_AUTH_URL`, `TAPESTRY_AUTH_URL`, `API_ORIGIN`, `TTS_KOKORO_HOSTPORT`, and `DEEPGRAM_API_KEY` as they are.

## Provisioning

Install dependencies with Node >=22.19 and ensure Wrangler v4 is available. Then, during a maintenance window:

```bash
export CLOUDFLARE_API_TOKEN='...'
export CLOUDFLARE_ACCOUNT_ID='...'
export INTERNAL_API_SECRET="$(openssl rand -hex 32)"
export CONFIRM_D1_RESET=YES
./scripts/provision-cloudflare-d1.sh
```

Copy the value of `INTERNAL_API_SECRET` into the Coolify API service as `CLOUDFLARE_INTERNAL_TOKEN`. Do not put it in Pages variables, source control, or browser code. Confirm the two R2 buckets named in the Worker configs already exist (`earshelf-media`, `tapestry-media`).

The script resets only `earshelf-db` and `tapestry-db`, applies the complete schemas, stores the same internal secret on both Workers, and deploys both Workers. It does not delete or alter the Better Auth D1 database.

## RPC behavior implemented in the bridge

- Atomic usage reservation: `consume_usage`, `consume_usage_daily`.
- Research queue lease operations: `claim_research_job`, `recover_expired_research_jobs`, `complete_research_job`.
- Research provider budget reservation: `reserve_research_provider_budget`.
- Activity writes: `record_activity`, `record_learning_day`.
- Trial initialization: `start_trial`.
- Scripture text search: `search_verses`.
- Hybrid document search: keyword retrieval plus cosine similarity over stored embeddings and reciprocal-rank-style scoring.
- Admin storage/database size diagnostics: `admin_storage_bytes` reads actual R2 object sizes; `admin_db_size` currently reports a logical SQLite schema-size estimate, not Cloudflare-billed physical database bytes.
- `set_updated_at` is a no-op RPC; timestamps are set explicitly by the service layer/bridge.

Unknown RPCs fail closed with HTTP 501; they are not silently treated as successful.

## Validation gates before Supabase retirement

1. Apply the schema and deploy the Workers with the bridge secret configured.
2. Configure Coolify's three bridge environment variables above and restart Oracle.
3. Check `/status` reports the Cloudflare bridge token and both Worker URLs configured.
4. Test auth on both apps; test D1 sync CRUD, profile, private R2 upload/download, and account deletion.
5. Test Creem checkout/webhook/idempotency, trials, entitlements and both monthly/daily usage limits.
6. Test TTS generation, cache, audio export, podcast signed delivery, and playback from both Kokoro and Deepgram. Their Coolify configuration remains unchanged.
7. Test research enqueue/claim/heartbeat/recovery/completion, semantic search, vault sharing, activity/XP, push, Tapestry scripture search, and admin dashboards.
8. Run the D1-native GitHub Actions workflows for Tapestry content, cross-references and Hebrew/Greek original-language data. Set the repository secret `CLOUDFLARE_INTERNAL_TOKEN`; confirm the requested translation and both Pro datasets are present in D1.
9. Run the monorepo test/typecheck/build suite on Node >=22.19, plus live authenticated integration tests against both deployed Workers and the Coolify API.
10. Only after every gate passes should the historical PostgreSQL migration source folder and any remaining stale Supabase-only documentation be archived/removed and Supabase credentials revoked.

## Current execution boundary

This source phase adds the Oracle D1/R2 bridge, D1 schema snapshots, reset/provision script, Better Auth admin-user reads, and removes the runtime Supabase PostgREST/Storage/auth fallback. It has not provisioned remote D1 because no Cloudflare API token/account credentials or Wrangler CLI are available in this execution environment. It has not seeded the static Tapestry Bible datasets or completed live Coolify/Cloudflare integration tests. Do not shut down Supabase until the validation gates above are green.
