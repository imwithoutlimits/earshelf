# Wells Phase 1 — Typography & Spacing

Apply this patch from the monorepo root. It is limited to the shared typography/spacing foundation and the two apps' global style entry points.

## Included
- Adds the complete 4px spacing scale (`--space-1` through `--space-16`), responsive page padding, content width, and canonical type scale to `packages/design-tokens/tokens.css`.
- Establishes shared Inter Variable UI typography and Literata Variable reading/display typography in Tapestry, matching EarShelf.
- Keeps Tapestry's existing component aliases (`--f`, `--s`) so existing components retain their selectors while resolving to the shared fonts.
- Migrates the main content/screen gutters, common stack/row gaps, heading scale, and reading text family to shared tokens.
- Adds legacy EarShelf typography aliases used by existing components.
- Updates Tapestry's workspace font dependencies and root lockfile.

## Preserved
- No palette/theme changes; Poster, Jacket, Console, Parchment, Dark, and Field theme definitions remain intact.
- No onboarding, empty-state, motion, player, navigation, API, database, sync, TTS, or deployment changes.
- Existing Tapestry verse and reading sizes remain intentionally generous for scripture and long-form reading.

## Verification
- `npm install --package-lock-only --ignore-scripts --offline` completed successfully.
- Package JSON and lockfile parsed successfully.
- CSS structural checks and TypeScript transpile syntax checks passed.
- Full app builds/typechecks were not run because this reconstructed workspace has no `node_modules` installed.
