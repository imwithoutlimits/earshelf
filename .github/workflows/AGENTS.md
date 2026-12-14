# Rules for any AI coding tool working in this repository

This repository contains EarShelf and Tapestry. Production authentication uses Better Auth on Cloudflare Workers; application data uses Cloudflare D1/R2 through the private Oracle/Coolify bridge. Read this file and `HANDOFF.md` before changing code.

## Never do these
1. **Never edit or delete historical files in `supabase/migrations/`.** They are retained as the original schema provenance and input for the generated D1 snapshots; they are not a live runtime dependency. New schema changes belong in the D1 migration process and must update both complete schemas and reset/verification scripts.
2. **Never push to `main`.** Work on a branch, open a pull request, let checks pass, and wait for the owner to merge.
3. **Never change the build contract:** root `netlify.toml`, `scripts/build-site.mjs`, `build:site`, `site-dist`, or `SITE_APP` without explicit approval.
4. **Never silently rename existing environment variables.** You may add documented variables; update `config.ts`, `.env.example`, deployment docs, and any relevant workflow.
5. **Never put a secret in code or a file.** `CLOUDFLARE_INTERNAL_TOKEN`, `INTERNAL_API_SECRET`, payment keys, provider keys and Coolify credentials stay in their respective secret stores. The browser must never receive the internal bridge secret.
6. **Never loosen security:** authenticate with Better Auth; keep every D1 query user-scoped; preserve `product` scoping; keep internal D1/R2 routes behind `X-Internal-Token`; keep private media behind expiring HMAC URLs; grant paid plans only from verified payment webhooks.
7. **Never make one app import from the other.** Shared code belongs in `packages/`.
8. **Never delete or weaken tests to make them pass.** Explain any proposed test correction.
9. **Never rewrite Scripture text, invent references, or weaken Tapestry AI guardrails.** Scripture is stored data, not AI-generated content.
10. **Never add a dependency, model, voice, font or Bible translation without recording its license in `LICENSES.md`.**
11. **Never change `deploy/docker-compose.yml` structure:** keep `build.context: .`, the service names `api`, `kokoro`, `ollama`, `ollama-models`, and the API health check.
12. **Avoid unbounded data growth.** Estimate D1/R2 usage before adding large datasets, audio, uploads, logs, or embeddings. Ask before importing extra Bible translations or large external corpora.
13. **Never add a new always-on service** to the Oracle deployment without explicit approval.

## Always do these
- Keep changes focused and preserve both product designs.
- Before saying a task is done, run and report `npm test`, `npm run typecheck`, `npm run build`, and `npm run build:tapestry` where the environment permits. Do not claim a blocked check passed.
- Code in `packages/` and `services/api/` runs under Node type stripping. Use plain TypeScript and `.ts` local import extensions.
- Keep loading, empty, error, retry and offline states; preserve accessible touch targets and focus.
- New D1 tables need user/product scoping where applicable, matching indexes, updated complete schemas, reset scripts, and verification tests. Auth identities/sessions remain in `shared-auth-db`.
- D1/R2 access from Oracle must go through the authenticated product Worker bridge; never call Cloudflare D1 from Oracle as if it were a local binding.
- Update `HANDOFF.md` when architecture, deployment, or project status changes.
- Finish with changed files, tests/results, manual deployment steps, and anything not verified.

## Stop and ask the owner before
Any destructive remote database operation, production deployment, payment change, secret rotation, or change to authentication behavior that has not already been explicitly approved. A local reset script is not permission to run it against a live account without the owner's cutover approval.
