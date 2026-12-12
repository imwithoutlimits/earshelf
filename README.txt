EarShelf CI / Cloudflare dependency-install fix

Files to replace at the repository root:
- package-lock.json
- .github/workflows/ci.yml

What changed:
- Regenerated the npm lockfile using npm 10 with the public npm registry and
  replace-registry-host=always. The 21 private 35.245.43.102 tarball URLs are gone.
- Changed the GitHub Actions test and license jobs from npm install to npm ci,
  so CI uses the committed lockfile reproducibly.

Validation performed:
- npm ci --ignore-scripts --no-audit --no-fund --dry-run: PASS (lockfile accepted).
- Full dependency download and application tests/build were not completed in this
  environment; the full npm ci attempt timed out while fetching packages.

Important:
The Cloudflare log you supplied built commit 6719ec892cec1e306e42589eaeb789fd8f9cd71e.
The uploaded repository archive identifies itself as commit
f2046b2bbade0121ca258f8515685a214cb42248. Make sure these two corrected files are
committed and pushed to the SAME branch Cloudflare Pages is configured to deploy.
