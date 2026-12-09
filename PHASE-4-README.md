# Wells Phase 4 — Visual QA & Design Consistency

This patch was built from the exact repository ZIP supplied for Phase 4 (`earshelf-main (1).zip`). The original uploaded ZIP has been preserved unchanged as `earshelf-main-phase3-preserved.zip`.

The work is applied in the requested order: Workstream A, then B, then C.

## Workstream A — Layout and geometry

- Removed EarShelf's later `68px` navigation override; both apps now use the shared `--nav-h: 64px` token.
- Restored token-based EarShelf content padding, including the desktop spacing scale.
- Added the desktop page-padding token at the 900px breakpoint.
- Corrected desktop bottom-content and toast offsets because both apps use a side navigation rail instead of bottom navigation at desktop widths.
- Kept the existing mini-player height accounting and safe-area variables.
- Removed Tapestry's fixed `150px` toast offset so it follows the shared chrome geometry.

## Workstream B — Accessibility and interaction

- Brought compact EarShelf chips, segmented controls, recommendation actions, small icon actions and reader-mode controls to a 44px minimum touch target.
- Brought Tapestry pills, buttons, segmented choices, toolbar actions, mini-player play control and profile disclosure summary to a 44px minimum.
- Allowed Tapestry segmented rows and toolbars to wrap on narrow screens instead of forcing horizontal overflow.
- Removed the `!important` dependency for Tapestry section borders and primary action spacing where normal cascade order is sufficient.
- Preserved the shared visible focus ring and reduced-motion rules.

## Workstream C — Browser QA coverage

- Expanded EarShelf Playwright coverage for the first-run welcome state, viewport overflow at 320/360/390/768/1280px, reduced motion, and mobile/desktop screenshot attachments.
- Added a Tapestry Playwright configuration and `test:e2e` script.
- Added Tapestry smoke coverage for navigation/onboarding, viewport overflow, touch-target sizing, reduced motion, theme switching, and mobile/desktop screenshot attachments.
- Configured both Playwright suites to retain screenshots and traces on failure. Screenshot attachments are included in the Playwright test report when the suite runs.

## Files changed

- `packages/design-tokens/tokens.css`
- `apps/earshelf/src/modern.css`
- `apps/earshelf/e2e/looks.spec.ts`
- `apps/earshelf/playwright.config.ts`
- `apps/tapestry/src/styles.css`
- `apps/tapestry/src/modern.css`
- `apps/tapestry/package.json`
- `apps/tapestry/playwright.config.ts` (new)
- `apps/tapestry/e2e/wells-visual.spec.ts` (new)

No application data model, API, database migration, authentication, billing, sync, TTS, provider configuration or deployment configuration was changed. `package-lock.json` is unchanged because this patch adds only a workspace script and uses the existing root Playwright dependency.

## Verification performed

- Original repository ZIP integrity: PASS.
- Preserved baseline SHA-256: `22a1807d531724139366b39e2b1d76dbf3741a91893d84337d182a3459d4c3de`.
- Changed-file scope compared against the uploaded baseline: exactly the nine files listed above.
- JSON parsing for root and Tapestry package manifests: PASS.
- CSS brace-balance and required-token checks: PASS.
- Playwright TypeScript syntax transpilation: PASS.
- ZIP integrity and duplicate-path checks: PASS.
- Full app typechecks, production builds, and actual browser execution: NOT RUN. The supplied repository snapshot has no `node_modules`, and no browser build was available in this environment.

Run the following after applying the patch:

```bash
npm run typecheck
npm run build
npm run build:tapestry
npm run test:e2e -w @wells/earshelf
npm run test:e2e -w @wells/tapestry
```

The Tapestry Playwright tests use the existing root `@playwright/test` dependency; no additional package installation is required beyond the repository's normal `npm install`.
