# Full migration guide — Auth + Product data (D1 + R2)

This document records the original migration steps. The repository has since incorporated the Better Auth and product Worker wiring; do not repeat the import-rewire or fresh-schema steps against an already provisioned production database. For the current gateway and activity deployment sequence, use sections 6 and 8 below plus `PATCH-NOTES.md`.

This package supersedes the earlier auth-only zip. It contains:

1. Complete Better Auth wiring (Workers + packages/auth + frontend)
2. D1 schemas for `shared-auth-db`, `earshelf-db`, `tapestry-db`
3. R2 bindings (`earshelf-media`, `tapestry-media`)
4. Authenticated product API surface (`/v1/*`)
5. Surgical frontend import rewire instructions

---

## 0. Unpack

Merge into your monorepo root:

```
workers/          → repo root (new)
packages/auth/    → overwrite
apps/earshelf/src/{api.ts,auth.tsx,env.d.ts}
apps/tapestry/src/api.ts
admin/js/auth.js
d1/*.sql          → keep for applying to D1
docs/
```

The import rewire (`./supabase` → `./api`) is complete; the old IMPORT-REWIRE guide was retired 2026-12-19.

Delete `apps/earshelf/src/supabase.ts` after the rewire.

---

## 1. Apply D1 schemas

### shared-auth-db (if not already done)

Dashboard → D1 → `shared-auth-db` → Console → paste `d1/shared-auth-db.sql` → Execute.

### earshelf-db

Dashboard → D1 → `earshelf-db` → Console → paste **entire** `d1/earshelf-complete.sql` → Execute.

> Canonical schema: `d1/earshelf-complete.sql` (mirrors Supabase migrations 0057/0058/0061). Do NOT use the older `d1/earshelf-db.sql`: its research tables are incompatible with the Research Workstation engine (missing prompt/depth/stage/lease columns, different claims shape, no `research_provider_usage`). On an existing database, apply additive migrations instead of re-pasting the complete file (plain `CREATE TABLE` will fail on existing tables).

Verify Tables tab shows: `documents`, `wells`, `user_preferences`, `entitlements`, `research_projects`, `vaults`, …

### tapestry-db

Dashboard → D1 → `tapestry-db` → Console → paste **entire** `d1/tapestry-db.sql` → Execute.

Verify: `bible_verses`, `wells`, `user_preferences`, `translations`, …

---

## 2. Create R2 buckets (if not already)

Dashboard → R2 → Create bucket:

- `earshelf-media`
- `tapestry-media`

No public access required for now (Worker serves signed access later).

---

## 3. Fill database IDs in wrangler.jsonc

From D1 dashboard, copy full Database ID for each:

| Binding       | Database         | File |
|---------------|------------------|------|
| AUTH_DB       | shared-auth-db   | both Workers |
| EARSHELF_DB   | earshelf-db      | earshelf-api only |
| TAPESTRY_DB   | tapestry-db      | tapestry-api only |

Replace every `REPLACE_WITH_*_ID` in:

- `workers/earshelf-api/wrangler.jsonc`
- `workers/tapestry-api/wrangler.jsonc`

---

## 4. Secrets (both Workers)

| Name | Notes |
|------|--------|
| BETTER_AUTH_SECRET | Same value on both |
| BETTER_AUTH_URL | Matching Worker URL |
| GOOGLE_CLIENT_ID / SECRET | Branded per product |
| RESEND_API_KEY | Magic links |
| EMAIL_FROM | e.g. `Earshelf <noreply@lehemnetwork.org>` |

Bindings must show:

- earshelf-api: `AUTH_DB`, `EARSHELF_DB`, `MEDIA`
- tapestry-api: `AUTH_DB`, `TAPESTRY_DB`, `MEDIA`

---

## 5. Deploy Workers

```bash
cd workers/earshelf-api
npm install
npx wrangler deploy

cd ../tapestry-api
npm install
npx wrangler deploy
```

Verify:

- https://earshelf-api.buildingsaasapps.workers.dev/api/auth/ok  
  → `{"ok":true,"service":"earshelf-api","auth":"better-auth","data":"d1+r2"}`

- Same for tapestry-api.

---

## 6. Frontend env (Cloudflare Pages)

**Earshelf**

```
VITE_API_URL=https://earshelf-api.buildingsaasapps.workers.dev
VITE_GOOGLE_SIGNIN=on
```

**Tapestry**

```
VITE_API_URL=https://tapestry-api.buildingsaasapps.workers.dev
VITE_GOOGLE_SIGNIN=on
```

Remove `VITE_SUPABASE_*` variables from Pages after the Better Auth build is green. Keep the server-side `SUPABASE_*` secrets in Coolify until the remaining legacy Oracle routes have been migrated.

**Gateway wiring (required):**
- Set each Worker `API_ORIGIN` to the public Oracle/Coolify API origin (the current Coolify API host), with no trailing slash.
- Pages `VITE_API_URL`, `VITE_AUTH_URL`, and `VITE_DATA_API_URL` must point to that product's `*.workers.dev` URL, never directly to Oracle.
- Coolify `EARSHELF_AUTH_URL` and `TAPESTRY_AUTH_URL` must point back to the corresponding Better Auth Worker URLs.
- Product Worker routes are tried first. Unknown `/v1/*` and `/api/*` routes are proxied to `API_ORIGIN`; this is intentional while the D1 migration is in progress.


## 7. What the product API already covers

| Route | Methods | Purpose |
|-------|---------|---------|
| `/v1/preferences` | GET, PUT | User prefs |
| `/v1/entitlements` | GET | Plan |
| `/v1/documents` | GET, POST | List / upsert |
| `/v1/documents/:id` | DELETE | Soft delete |
| `/v1/wells` | GET, POST | Wells |
| `/v1/playback` | POST | Progress |
| `/v1/profile` | GET, PUT | Display name |
| `/v1/files/upload` | POST | R2 upload (`?key=`) |
| `/v1/files/sign` | GET | Object metadata |
| `/v1/research/projects` | GET, POST | Research |
| `/v1/vaults` | GET, POST | Vaults |
| `/v1/verses` | GET | Tapestry scripture |

Private profile, sync, preference and file routes require a valid Better Auth session (cookie or Bearer). Scripture catalogue, verse and phrase-search routes are public read-only D1 endpoints.

---

### Tapestry activity D1 migration

Before deploying the Tapestry Worker changes in this patch to an existing D1 database, apply the additive migration once:

```bash
npx wrangler d1 execute tapestry-db --remote --file=d1/tapestry-activity-migration.sql
```

The migration adds the profile timezone, listening session well name, weekly target days, and the server-owned `xp_events` table. The Worker then owns `/v1/tapestry/activity` and `/v1/tapestry/target`; those calls no longer need the legacy Supabase RPC path. New databases should be created from the updated `d1/tapestry-db.sql` snapshot instead of running the additive migration.

Tapestry narration, reflection, passage drafting and phrase search now read Scripture from the public D1 Worker routes (`/v1/verses` and `/v1/search/verses`). Provider execution remains in Oracle/Coolify. Keep the Coolify `TAPESTRY_AUTH_URL` pointed at the Tapestry Worker so Oracle can read the same D1 Scripture source.

---

## 8. What still needs porting (explicit backlog)

The active browser apps no longer call Supabase directly. The following server-owned areas still use the legacy Supabase REST/RPC layer and must be migrated before the Supabase project or server credentials can be retired:

- Billing, usage counters, entitlement reconciliation and Creem webhook persistence.
- Tapestry vaults and some cross-reference/setup flows.
- AI-generation audit logging and weekly insight caching.
- Older account deletion/export compatibility paths.
- Historical activity/XP backfill from Supabase into D1 (new activity writes now go to D1).
- Any remaining translation import/setup tasks that still depend on the legacy REST adapter.

Other Oracle/Coolify capabilities are intentionally not Cloudflare D1 features:
- TTS provider orchestration (Kokoro, Deepgram and other voice engines).
- AI provider orchestration and research job execution.
- Podcast generation, push scheduling and background processing.
- Semantic search/embeddings until the planned Cloudflare Vectorize path is implemented.

Do not retire `services/api`: it remains the protected AI/TTS execution service. Retire Supabase only after every listed legacy data route has a tested D1 replacement and the required data has been backfilled.

The immediate deployment sequence is:
1. Apply `d1/tapestry-activity-migration.sql` once to the existing remote Tapestry D1 database.
2. Deploy both product Workers and confirm their `API_ORIGIN` points to the live Oracle/Coolify API.
3. Set Pages `VITE_API_URL`, `VITE_AUTH_URL` and `VITE_DATA_API_URL` to the matching product Worker and rebuild both apps.
4. Verify Better Auth, D1 sync, activity, `/v1/capabilities`, provider voice discovery and a real TTS playback.
5. Continue migrating the remaining Supabase-backed backend routes in small, independently tested increments.

---

## 9. Google OAuth redirect URIs

Must be exactly:

- `https://earshelf-api.buildingsaasapps.workers.dev/api/auth/callback/google`
- `https://tapestry-api.buildingsaasapps.workers.dev/api/auth/callback/google`

---

## 10. Failure modes and fixes

| Symptom | Fix |
|---------|-----|
| D1 bind error on deploy | Wrong database_id in wrangler.jsonc |
| `unauthorized` on /v1/* | Session cookie not sent — check credentials:include + trustedOrigins |
| CORS error | Add exact Pages origin to trustedOrigins in auth.ts + corsHeaders |
| API route returns `not_found` at the Worker | Confirm the product Worker is deployed with the Oracle gateway fallback and `API_ORIGIN` is correct |
| Magic link silent | RESEND_API_KEY + domain verification |

---

Work with discipline: get `/api/auth/ok` and one authenticated `/v1/preferences` GET working before touching sync.ts.
