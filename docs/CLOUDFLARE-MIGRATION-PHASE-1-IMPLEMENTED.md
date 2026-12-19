# Cloudflare migration implementation update

This update is a partial implementation against the supplied `earshelf-auth-migration` repository snapshot. It does not claim that the whole Supabase migration is complete.

## Implemented in this update

- Removed the `@supabase/supabase-js` type dependency from the shared Better Auth Google helper and rewrote Google sign-in to use Better Auth social sign-in.
- Registered the Better Auth magic-link browser plugin so the existing `auth.signIn.magicLink` UI call has its matching client plugin.
- Hardened shared session readers for nullable Better Auth `data` responses.
- Added authenticated, user-scoped private R2 upload/download/delete routes to both product Workers. Uploads are stored under the authenticated user's prefix; downloads and deletes verify object owner metadata. Uploads have a 50 MB Content-Length guard.
- Added EarShelf D1 routes for bookmarks, highlights, notes, activity-day aggregation, playback reads, and ownership-checked well items.
- Added Tapestry D1 routes for translation listing, phrase search replacing the old `search_verses` RPC, bookmarks, highlights, notes, activity, listening sessions, vault creation/listing, vault items and vault comments. Vault operations check membership.
- Added Tapestry R2 private media routes for audio, avatars and attachments.

## Not yet complete / do not deploy as production-ready

The frontend has not yet been fully switched to these routes. The supplied repository still contains direct Supabase calls, including EarShelf document sync/storage, settings/profile flows, research workspace and natural voice; Tapestry profile/audio/activity/well flows and other data access; and the billing plan store. A static scan still finds 34 frontend direct Supabase calls across 84 files containing Supabase-related references.

The EarShelf document API still needs complete file/section/block/chunk sync and its frontend sync adapter must be rewritten to call the Worker. The R2 route exists, but EarShelf originals/attachments/avatar call sites and Tapestry audio/avatar call sites have not yet been migrated to it.

The billing and entitlement flow still depends on legacy Supabase helpers in `services/api`; this update does not migrate trial creation, subscription webhooks, usage counters or billing ownership to D1. Legacy Supabase REST/storage helpers also remain in the Node API service for features outside the newly added Worker routes.

No production deployment was performed. Dependency installation timed out in this environment, so TypeScript, unit tests and production builds have not been verified. The new routes must be wired to the frontend, tested against the actual Cloudflare D1 schemas and deployed Worker bindings before use.

## Required next work

1. Replace all frontend `supabase` call sites with Better Auth session calls plus product Worker routes.
2. Complete EarShelf document/file sync and D1 persistence for sections, blocks, chunks, metadata and pronunciations.
3. Migrate both apps' avatar/audio/original upload and download call sites to the R2 routes.
4. Move billing, trials, entitlements, usage and webhook persistence off Supabase.
5. Remove the legacy Supabase Node service only after all dependent routes have replacements.
6. Run install, typecheck, tests, both builds, and authenticated integration tests against Cloudflare preview resources.
