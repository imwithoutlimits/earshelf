# Wells Design System — Phase 0 patch

Apply this archive from the monorepo root. All file paths in the archive are repository-relative.

## Included
- Establishes the shared semantic token roles (`ground`, `raised`, `raised-2`, `ink`, `ink-2`, `ink-3`, `rule`, `accent`, `on-accent`) and the Phase 0 chrome/layout tokens.
- Adds shared, opt-in motion primitives in `packages/design-tokens/motion.css`; no existing component is globally animated.
- Sets the EarShelf default theme to Poster blue for new installs while preserving existing saved theme choices and the explicit System option.
- Sets Tapestry's default theme to parchment light for new installs while preserving existing saved theme choices and the legacy Field theme.
- Loads the shared token and motion styles in both apps and marks each document root with its app identity.
- Bridges Tapestry's existing CSS variables to the new semantic palette and routes content/toast spacing through the shared chrome tokens.
- Updates package metadata and the npm lockfile for Tapestry's design-token dependency.

## Deliberately not included
No onboarding, empty-state, screen-layout, typography-family, icon, component redesign, database, API, TTS, sync, or deployment changes. Existing saved user theme selections are not migrated or overwritten.

## Verification performed
- ZIP integrity and exact path list checked after packaging.
- TypeScript transpile/syntax checks passed for all six modified TS/TSX application files.
- JSON parsing passed for package manifests and lockfile.
- CSS brace-balance checks passed for the changed CSS files.
- Text contrast spot-checks passed for Poster, Jacket, Tapestry light/dark body and secondary text, and Tapestry accent button text.
- Full dependency-backed typecheck/build and browser visual QA were not run; this reconstructed working copy has no `node_modules` directory.
