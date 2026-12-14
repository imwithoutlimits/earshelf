#!/usr/bin/env bash
set -euo pipefail

: "${CLOUDFLARE_API_TOKEN:?Set CLOUDFLARE_API_TOKEN with D1 write and Worker deploy permissions}"
: "${CLOUDFLARE_ACCOUNT_ID:?Set CLOUDFLARE_ACCOUNT_ID}"
: "${INTERNAL_API_SECRET:?Set one high-entropy INTERNAL_API_SECRET and use the same value in Coolify}"
if [[ "${CONFIRM_D1_RESET:-}" != "YES" ]]; then
  echo "This drops product data in earshelf-db and tapestry-db. shared-auth-db is NOT touched."
  echo "Re-run with CONFIRM_D1_RESET=YES only after confirming the fresh-install cutover window."
  exit 2
fi

WRANGLER="npx --yes wrangler@4"
run_cf() { eval "$WRANGLER $*"; }

# Reset product databases only. Auth users/sessions stay in shared-auth-db.
run_cf "d1 execute earshelf-db --remote --config workers/earshelf-api/wrangler.jsonc --file d1/earshelf-reset.sql"
run_cf "d1 execute earshelf-db --remote --config workers/earshelf-api/wrangler.jsonc --file d1/earshelf-complete.sql"
run_cf "d1 execute tapestry-db --remote --config workers/tapestry-api/wrangler.jsonc --file d1/tapestry-reset.sql"
run_cf "d1 execute tapestry-db --remote --config workers/tapestry-api/wrangler.jsonc --file d1/tapestry-complete.sql"

# The same secret must be set on both Workers and in the Coolify API service.
printf '%s' "$INTERNAL_API_SECRET" | run_cf "secret put INTERNAL_API_SECRET --config workers/earshelf-api/wrangler.jsonc"
printf '%s' "$INTERNAL_API_SECRET" | run_cf "secret put INTERNAL_API_SECRET --config workers/tapestry-api/wrangler.jsonc"
run_cf "deploy --config workers/earshelf-api/wrangler.jsonc"
run_cf "deploy --config workers/tapestry-api/wrangler.jsonc"

echo "D1 product schemas initialized and Worker bridges deployed. Keep Supabase untouched until the end-to-end checklist passes."
