EarShelf D1/R2 offline-sync migration
====================================

This replaces the old Supabase query/storage calls in apps/earshelf/src/sync.ts
with authenticated Better Auth -> EarShelf Worker -> D1/R2 requests.

Files in this package retain repository-relative paths. Extract at the root of
the auth-migration repository and overwrite the matching files.

CHANGES
-------
- EarShelf sync push/pull now uses /v1/sync/* endpoints; no Supabase client or
  Supabase-style query/storage API is used by the sync engine.
- The Worker stores documents, wells, well items, playback, bookmarks,
  highlights, notes, review cards, and pronunciations in EARSHELF_DB (D1).
- Sync payloads retain app-specific fields in sync_data while mapping the
  searchable/relational fields into the existing D1 columns.
- Document parsed content and source originals are uploaded/downloaded through
  authenticated private R2 routes. Deleting a document removes its R2 prefix.
- User preferences and entitlements use their D1 API routes.
- The Worker enables Better Auth's bearer plugin because the frontend sends
  the session token in Authorization: Bearer.
- Pull requests are paginated in batches of 5,000 records.

EXISTING D1 DATABASE: REQUIRED ONE-TIME STEP
-------------------------------------------
The existing earshelf-db was created from the earlier D1 schema. Apply this
additive SQL file ONCE to the existing database:

  d1/migrations/0001_earshelf_sync_columns.sql

Do not rerun it after it succeeds; it uses ALTER TABLE ADD COLUMN statements.
Do not reapply the full d1/earshelf-db.sql to an existing database. That file
has also been updated so new databases are created with the required columns
and indexes from the start.

DEPLOY
------
1. Extract the ZIP at the repository root on auth-migration.
2. Apply the additive SQL above to the existing earshelf-db D1 database.
3. Deploy workers/earshelf-api with its existing AUTH_DB, EARSHELF_DB, and MEDIA
   bindings and Better Auth secrets.
4. Build/deploy the EarShelf frontend with VITE_API_URL pointing to that Worker.
5. Sign in and verify document upload/download, cross-device pull, wells,
   playback, annotations, review cards, pronunciations, preferences, and delete.

DATA / VERIFICATION BOUNDARIES
------------------------------
This changes the live sync implementation for new writes and reads. It does
not import historical rows from the old Supabase project into D1; that requires
an export/backfill against the actual Supabase data and credentials.

Validation performed while preparing this package:
- The additive SQL migration was executed against the original D1 schema in
  SQLite and all required columns/indexes were checked.
- All nine D1 sync UPSERT statements were compiled against the fresh schema;
  representative writes succeeded for all nine tables.
- TypeScript source syntax transpilation succeeded for the changed TS files.

A full npm typecheck/build and live Cloudflare integration test were NOT run:

- npm ci --ignore-scripts --no-audit --no-fund timed out in this environment.

Therefore this package is not being represented as a green CI run. Run the
repository typecheck/build and the listed end-to-end checks after applying it.
