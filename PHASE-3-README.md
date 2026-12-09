# Wells Phase 3 — Motion & Interaction

## Scope
- Expanded shared motion tokens and opt-in animation primitives in `packages/design-tokens/motion.css`.
- Shared modal sheets now use the Wells sheet-enter transition.
- EarShelf first-run and first-import-ready surfaces use a restrained rise-in; the mini-player rises on mount and shows a quiet preparation progress cue while audio is loading.
- Tapestry empty-well and reflection-editor surfaces use restrained entrance motion; player uses calm speaking/preparing states.
- Added consistent press feedback for common buttons and controls.
- Added reduced-motion overrides for every new animation/transition.

## Intentionally unchanged
- No API, database, sync, TTS provider, billing, navigation, import, onboarding-choice, or content changes.
- No continuous decorative animation or autoplay.
- No sample text/audio asset is bundled in this motion-only phase.

## Verification
- Patch is scoped to the files listed in the archive.
- Run `npm run typecheck` and both app production builds in CI.
- Browser QA should check sheets, EarShelf first-run, mini-player entry/loading, Tapestry empty well/reflection editor, and OS reduced-motion preference.
