# Wells Phase 2 — First-run & empty-state foundation

Apply this patch from the monorepo root. It is based on the repository snapshot supplied for Phase 2, which already includes the merged Phase 1 changes.

## Included

### EarShelf
- Replaces the generic empty-library message with the first-run promise: “Your books, spoken.”
- Adds the supporting line “Import a document. Listen. Pick up where you left off.”
- Adds the “Continue without importing” path and remembers that the first-run introduction was seen.
- Adds returning empty-library copy: “Nothing on the shelf yet.”
- Adds direct entry points for adding a document, pasting text, importing a link, and scanning a page. Paste and link actions open the corresponding ImportSheet tab.
- After a successful first import, presents “Ready when you are” with “Listen now” and “Later”.

### Tapestry
- Reframes onboarding around “Return to the text.”
- Preserves the existing topic, listening-time, and reflection choices and their saved settings.
- Changes the primary action to “Start listening”.
- Gives a custom empty well the “This well is quiet” state and a direct “Add a passage” action.
- Makes reflection entry intentional: “Write a reflection” reveals the private text field, then focuses it after the entrance begins and scrolls it into view. Existing notes remain visible and are preserved.

## Explicitly preserved
- No database schema or migration changes.
- No API, Supabase, sync, authentication, TTS, player-engine, billing, or deployment changes.
- Existing starter wells, topic mappings, translation settings, and onboarding preference values are retained.
- Existing document-import and passage-saving pipelines are reused.

## Deferred within Phase 2: EarShelf sample session
The approved target is approximately **3 minutes**. The supplied repository does not contain the sample excerpt or a sample audio asset, and the described “The Art of Attention — William James” attribution cannot safely be fabricated. This patch therefore does not create a misleading sample, synthesize unapproved text, or insert a fake document into the user's library. The sample-session implementation remains pending the actual excerpt/audio source or approval to create clearly original sample copy with a corrected attribution.

## Verification
- TypeScript/TSX syntax transpilation passed for all five modified TSX files.
- CSS brace-balance checks passed for both modified stylesheets.
- ZIP integrity and duplicate-path checks passed.
- Full TypeScript typecheck, app builds, automated tests, and browser/device visual QA were not run: this repository snapshot has no installed `node_modules` directory in the execution environment.
