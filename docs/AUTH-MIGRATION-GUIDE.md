# Auth Migration Guide — Supabase → Better Auth on Cloudflare

This package contains the **auth-only** slice of the migration (items a–d).  
Product data (D1 tables, R2 files, full API routes) comes in the next phase.

---

## What you received

```
auth-migration/
├── workers/
│   ├── earshelf-api/          ← new Worker
│   │   ├── package.json
│   │   ├── wrangler.jsonc
│   │   └── src/
│   │       ├── index.ts       ← fetch handler
│   │       ├── auth.ts        ← createAuth()
│   │       └── schema.ts      ← Drizzle tables
│   └── tapestry-api/          ← same shape, Tapestry branding
├── packages/auth/             ← rewritten for Better Auth
│   ├── package.json
│   └── src/
│       ├── client.ts
│       ├── api.ts
│       ├── react.tsx
│       └── index.ts
├── apps/
│   ├── earshelf/src/
│   │   ├── auth.tsx
│   │   ├── api.ts             ← replaces supabase.ts
│   │   └── env.d.ts
│   └── tapestry/src/
│       └── api.ts
├── admin/js/auth.js
└── docs/AUTH-MIGRATION-GUIDE.md  ← this file
```

---

## Step-by-step (do these in order)

### 1. Put the files into your repo

1. Download the zip from this chat.
2. Unzip it.
3. Copy the folders into your monorepo root so they merge:
   - `workers/` → repo root
   - `packages/auth/` → overwrite existing `packages/auth/`
   - `apps/earshelf/src/api.ts` → new file (then delete or stop importing `supabase.ts`)
   - `apps/earshelf/src/auth.tsx` → overwrite
   - `apps/earshelf/src/env.d.ts` → overwrite
   - `apps/tapestry/src/api.ts` → overwrite
   - `admin/js/auth.js` → overwrite
4. In `apps/earshelf` change every remaining `from './supabase'` (or `from "./supabase"`) to `from './api'`.
5. In `apps/tapestry` the main entry already used `./api`; confirm no other file still imports Supabase client for auth.

### 2. Fill the real D1 database ID

1. Open https://dash.cloudflare.com → **Storage & Databases** → **D1**.
2. Click **shared-auth-db**.
3. Copy the full **Database ID** (UUID).
4. Open both:
   - `workers/earshelf-api/wrangler.jsonc`
   - `workers/tapestry-api/wrangler.jsonc`
5. Replace the placeholder `66dae0a8-6719-43ac-....` with the real ID.

### 3. Confirm secrets are on both Workers

In Cloudflare Dashboard → **Workers & Pages** → each Worker → **Settings** → **Variables and Secrets**:

| Name                 | Type   | Notes                                      |
|----------------------|--------|--------------------------------------------|
| `BETTER_AUTH_SECRET` | Secret | Same 32+ char string on **both** Workers   |
| `BETTER_AUTH_URL`    | Secret / Text | `https://earshelf-api.buildingsaasapps.workers.dev` (or tapestry) |
| `GOOGLE_CLIENT_ID`   | Secret | Earshelf’s Google Client ID on earshelf-api; Tapestry’s on tapestry-api |
| `GOOGLE_CLIENT_SECRET` | Secret | Matching secret                            |
| `RESEND_API_KEY`     | Secret | Your Resend key (for magic links)          |
| `EMAIL_FROM`         | Text   | e.g. `Earshelf <noreply@lehemnetwork.org>` |

Binding must already show: **AUTH_DB** → **shared-auth-db**.

### 4. Google OAuth redirect URIs (if not already done)

In Google Cloud Console for **each** project:

**Authorized redirect URIs** must include exactly:

- Earshelf: `https://earshelf-api.buildingsaasapps.workers.dev/api/auth/callback/google`
- Tapestry: `https://tapestry-api.buildingsaasapps.workers.dev/api/auth/callback/google`

Also add localhost during development if you use `wrangler dev`:

- `http://localhost:8787/api/auth/callback/google` (or whatever port wrangler prints)

### 5. Install & deploy the Workers

On your machine (Node 20+):

```bash
# From repo root
cd workers/earshelf-api
npm install
npx wrangler login          # if not already
npx wrangler deploy

cd ../tapestry-api
npm install
npx wrangler deploy
```

### 6. Verify auth is alive

Open in a browser:

- https://earshelf-api.buildingsaasapps.workers.dev/api/auth/ok  
  → should return `{"ok":true,"service":"earshelf-api","auth":"better-auth"}`

- https://tapestry-api.buildingsaasapps.workers.dev/api/auth/ok  
  → same for tapestry

Optional: open the D1 console for `shared-auth-db` and confirm the four tables (`user`, `session`, `account`, `verification`) still exist.

### 7. Point the frontends at the Workers

In Cloudflare Pages (or your local `.env`):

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

Remove the old Supabase variables (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, etc.) from Pages env once the apps no longer import them.

Redeploy the Pages sites.

### 8. Update monorepo root package.json (optional but clean)

In the root `package.json` workspaces, add:

```json
"workspaces": [
  "apps/*",
  "packages/*",
  "services/*",
  "workers/*"
]
```

Then from root:

```bash
npm install
```

### 9. Test sign-in

1. Open the Earshelf Pages URL.
2. Click **Continue with Google** → should redirect to Google → back to your app signed in.
3. Or create an account with email + password.
4. Or use “Email me a link” (requires `RESEND_API_KEY` + verified domain on Resend for `lehemnetwork.org`).
5. In D1 console → `shared-auth-db` → Tables → `user` / `session` → you should see new rows.

### 10. Admin panel

The updated `admin/js/auth.js` reads the session from the Earshelf Worker.  
Make sure `admin/config.js` sets:

```js
window.ADMIN_CONFIG = {
  apiUrl: "https://earshelf-api.buildingsaasapps.workers.dev",
  // ...
};
```

Because auth is cookie-based with `credentials: "include"`, the admin origin must be listed in the Worker’s `trustedOrigins` (already includes `*.pages.dev` and localhost). If you host admin on a custom domain, add that domain to `trustedOrigins` in both `auth.ts` files and redeploy.

---

## What still uses the old stack (next phase)

- `services/api` (Node server) — still on Supabase for product data
- All product tables, storage, research, vaults, podcast, etc.
- Full D1 schema for `earshelf-db` / `tapestry-db`
- R2 bindings and file migration
- Removing Netlify, Coolify, Supabase migrations, keep-supabase-awake workflow

After auth is green, we port the data layer table-by-table onto `earshelf-db` + `tapestry-db` and R2, then retire `services/api` and Supabase entirely.

---

## Troubleshooting

| Symptom | Likely cause | Fix |
|---------|--------------|-----|
| `/api/auth/ok` 500 | Missing secret or wrong D1 binding | Check Variables + AUTH_DB binding |
| Google redirect error | Redirect URI mismatch | Must be exactly `.../api/auth/callback/google` |
| CORS error from Pages | Origin not in trustedOrigins | Add the exact Pages URL to `auth.ts` → redeploy |
| Magic link never arrives | Resend key / domain | Verify domain in Resend dashboard; check Worker logs |
| Session null after login | Cookie blocked | Ensure `credentials: "include"` and HTTPS on both sides |

---

## Secrets you will paste yourself

After deploy, in the Cloudflare dashboard for each Worker, set:

- `BETTER_AUTH_SECRET`
- `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`
- `RESEND_API_KEY`
- `EMAIL_FROM` (optional but recommended)

Never commit these values.
