# Full migration guide — Auth + Product data (D1 + R2)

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

Then follow **docs/IMPORT-REWIRE.md** exactly (every `./supabase` → `./api` in Earshelf).

Delete `apps/earshelf/src/supabase.ts` after the rewire.

---

## 1. Apply D1 schemas

### shared-auth-db (if not already done)

Dashboard → D1 → `shared-auth-db` → Console → paste `d1/shared-auth-db.sql` → Execute.

### earshelf-db

Dashboard → D1 → `earshelf-db` → Console → paste **entire** `d1/earshelf-db.sql` → Execute.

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

Remove `VITE_SUPABASE_*` variables after deploy is green.

---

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

All require a valid Better Auth session (cookie or Bearer).

---

## 8. What still needs porting (explicit backlog)

These are **not** fully implemented in this package; they remain on the old Node/Supabase path until the next increment:

- Full document section/block/chunk write path
- TTS / Kokoro / podcast generation pipelines
- AI research job runner (background)
- Semantic search / embeddings (needs Vectorize)
- Push notification scheduler
- Admin analytics aggregates
- Billing webhooks (Lemon Squeezy) → write into D1 entitlements
- Complete rewrite of `apps/earshelf/src/sync.ts` to use only `apiGet`/`apiPost` (the compatibility `supabase` shim currently throws on `.from` / `.storage` so those call sites will fail loudly until rewritten)

The correct next engineering step after this package is green:

1. Confirm auth + `/v1/preferences` + `/v1/documents` round-trip from the browser.
2. Port `sync.ts` table-by-table onto the new `/v1/*` routes.
3. Retire `services/api` and Supabase.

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
| `supabase.from is not a function` / throw | File still needs import rewire or data path still uses old client — follow IMPORT-REWIRE.md |
| Magic link silent | RESEND_API_KEY + domain verification |

---

Work with discipline: get `/api/auth/ok` and one authenticated `/v1/preferences` GET working before touching sync.ts.
