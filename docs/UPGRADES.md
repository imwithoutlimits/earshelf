# Earshelf + Tapestry — Upgrades Delivered

Every file in this zip replaces (or adds to) the file at the same path in the monorepo root.
Drop each file over its counterpart in `earshelf-main/` and rebuild.

The work covers the three mandates, strictly in the order and wording of the two attached documents:

1. The performance plan (P0 → P3, in priority order).
2. The Component Inventory (items §0–§19, implemented in §18's order).
3. The voice feature (speak to your library).

Verification performed before packaging: `tsc --noEmit` green for both apps and the shared
packages; 494/494 monorepo tests green; production builds green for both apps (lazy view
chunks, split vendor chunks, PWA service workers generated with the runtime caches); the built
earshelf app smoke-tested in a headless browser (boot, local-only entry, sample playback, gold
play button, inverted Poster nav pill, voice sheet, voice → research and voice → ask-library
flows).

---

## Part 1 — Performance plan (priority order)

### P0 · React.lazy all non-Home views + Suspense
- `apps/earshelf/src/App.tsx` — `Reader`, `Wells`, `Search`, `Activity`, `Settings`, `Review`
  and `ResearchWorkspace` are now `lazy()` components, each wrapped in `<Suspense>` with a quiet
  `ViewLoading` placeholder. Home stays eager. `Mic` icon added to the top bar for the voice
  feature (see Part 3).
- `apps/earshelf/src/views/Home.tsx` — `DueCard` (from `./views/Review`) and `ResearchHomeSection`
  (from `./views/ResearchWorkspace`) are lazy too, so the first paint of the library no longer
  carries the research UI or the review deck.
- `apps/tapestry/src/App.tsx` — `Wells`, `WellDetail`, `SaveSheet`, `NewWellSheet`, `Activity`,
  `Search`, `PassageView`, `Memorize`, `PlayerView`, `Profile`, `JourneysScreen`,
  `JourneyDetail` and `JourneyDayView` are lazy; `Home` and `MiniPlayer` stay eager (the mini
  player sits on every tab).
- Build output confirms: each view is its own chunk; `VoiceSheet` is its own chunk as well.

### P0 · Fonts: Inter only at start; Literata on Reader
- `apps/earshelf/src/main.tsx` — only `@fontsource-variable/inter` loads at start. Literata,
  Barlow Condensed 600/700 and the unused Outfit no longer block the first bundle.
- `apps/earshelf/src/fonts.ts` (new) — `ensureReadingFonts()` dynamically imports Literata plus
  the condensed display family, once.
- `apps/earshelf/src/views/Reader.tsx` — calls `ensureReadingFonts()` on mount.
- `apps/tapestry/src/main.tsx` — only Inter at start.
- `apps/tapestry/src/fonts.ts` (new) — `ensureReadingFonts()` + `idleReadingFonts()`.
- `apps/tapestry/src/views/passage.tsx` — loads Literata when a passage opens.
- `apps/tapestry/src/App.tsx` — `idleReadingFonts()` fetches Literata on the first idle moment
  after start (Home's verse is reading text), without holding up the start.
- Build output confirms: `fonts-*.css` is its own chunk, loaded on demand.

### P0 · manualChunks in Vite
- `apps/earshelf/vite.config.ts` — `rollupOptions.output.manualChunks` splits `react`,
  `icons` (lucide), `dexie`, `pdf` (pdfjs/tesseract), `fonts` (@fontsource) and `vendor`.
- `apps/tapestry/vite.config.ts` — same split, minus the PDF group.
- Build output confirms: main chunk 264 kB (earshelf) / 148 kB (tapestry), with react/dexie/
  vendor/icons in long-lived parallel chunks.

### P1 · Workbox runtimeCaching for fonts + audio
- `apps/earshelf/vite.config.ts` — `workbox.runtimeCaching`: `CacheFirst` for font files
  (`wells-fonts`, 30 entries, 1 year) and for server audio (`/media/` and the chunk endpoints,
  `wells-audio`, 80 entries, 30 days); Range responses (206) pass through untouched, and the
  app's IndexedDB audio saving is unaffected.
- `apps/tapestry/vite.config.ts` — same fonts rule; audio rule matches the tapestry narrate
  endpoint and `/media/` delivery.
- Generated `sw.js` for both apps verified to contain both `CacheFirst` routes.

### P1 · Prefetch ci+1 / ci+2 without blocking play
- `apps/earshelf/src/serverVoice.ts` — the look-ahead now always prepares at least the next two
  parts (ci+1 and ci+2) on paid plans (one on free), whatever the measured cushion, and the
  first round fetches that critical pair together. `beforePlay` still only awaits the part
  needed now; everything after it is fire-and-forget, so playback is never blocked by the
  prefetch.

### P2 · Dexie list pagination / avoid full scans
- `apps/earshelf/src/db.ts` — schema v6 adds a `sortAt` index (`lastPlayedAt ?? createdAt`) with
  an upgrade that backfills every existing document, so the library list order reads straight
  from an index.
- `apps/earshelf/src/hooks.ts`, `pipeline.ts`, `sync.ts` — every document write path maintains
  `sortAt`.
- `apps/earshelf/src/views/Home.tsx` — `useLibrary()` now reads the index in order (no
  in-memory sort of every record) and fetches progress rows only for the documents returned;
  new `useLibraryFeed()` pages the home screen's list (30 per page from the index) with a
  "Show more" chip and a cheap index count for the total; new `useResume()` finds the book to
  resume via the small progress table instead of loading the library.
- `apps/earshelf/src/queue.ts`, `sync.ts`, `sample.ts`, `pipeline.ts`,
  `components/ImportSheet.tsx`, and the Home sample lookup — sample/ephemeral and plan-limit
  checks that used to load every document record now use index-only key scans and counts.
- Returning users no longer see a flash of the first-run screen while the count resolves.

### P2 · Cache-Control on read-only Worker routes
- `workers/earshelf-api/src/routes/product.ts` — read-only GET product routes
  (documents list, wells list, vaults list, profile) return `Cache-Control: private, max-age=300`.
  Billing- and action-sensitive routes (plan, entitlements, preferences, research list) are
  deliberately left uncached to avoid staleness bugs.
- `workers/earshelf-api/src/index.ts` — health responses carry `private, max-age=60`; the
  proxied read-only GET routes (capabilities, voices) carry `private, max-age=300` on success.
- `workers/tapestry-api/src/routes/product.ts` — immutable scripture reads (passage, verses,
  translations) carry `public, max-age=86400` (search: 1 hour); wells list and profile carry
  `private, max-age=300`.

### P3 · PDF worker + yield during import
- `apps/earshelf/src/importers/pdf.ts` — the pdf.js worker was already wired via the `?url`
  import (kept and documented); the import and OCR page loops now `yieldToMain()` between pages
  (`scheduler.yield` when available), so progress paints and the page keeps responding during
  long PDFs.

---

## Part 2 — Component Inventory (items §0–§19, in §18's order)

All applied to EarShelf `styles.css` → `look.css` → `modern.css` (plus the shared packages
named by the inventory), with the inventory's exact CSS blocks placed as the final word in the
`modern.css` cascade under a clearly marked "COMPONENT INVENTORY DELTAS" section.

- §0 · One radius dialect (`--r-*` aliased to `--radius-*`), optional
  `--duration-instant: 80ms` added to `packages/design-tokens/motion.css`, global focus is now
  the 2 px accent-aware ring with 2 px offset, disabled is `opacity: .4` with no hover, and every
  hover background/lift in all three EarShelf layers is wrapped in
  `@media (hover: hover) and (pointer: fine)` — the hover FAIL is fixed.
- §1 · `.btn` heights/padding (48/20, wide 52/24, small 40/14), 15 px/600 labels, transitions,
  `.btn.play` on play tokens with the shadow, `.btn.danger`, hover mixes inside the hover media
  query, disabled `.4`. Class hygiene: Import/Save/generic confirms stay `.btn.primary`
  (ink invert); Resume/Play keep `.resume-pill`/play tokens; the recovery "Continue" chip became
  `.chip.primary.play` (`apps/earshelf/src/components/HomeCards.tsx`).
- §2 · `.icon-btn` locked to 44×44 (big 64, small stays 44), `.primary` and the player variants
  (`miniplayer`, `.fp-controls .big`) on play tokens, hover media, and the icon lock:
  Lucide at 20 px with stroke 1.75 inside `.icon-btn`, 22 px in the bottom nav.
- §3 · `.chip`/`.chip-pill` at the compact 40 px with 0 16 padding, weight 550 idle / 600
  selected inverted, the optional 120 ms `scale(1.02)` pop on selection, hover media; primary
  filter contexts keep their 44 px target.
- §4 · `.list-rows` gap on the grid (8), row min-height 64 / padding 6 8 with the softened
  `color-mix` border, `.list-open` gap 12 / min-height 56 with the `scale(0.99)` press,
  covers at 48 with `--radius-sm`, title/sub type, desktop 56, hover inside the media query;
  `.pick-row` hover likewise wrapped.
- §5 · `.bottomnav` glass at blur 20 / saturate 1.2, 11 px labels, active weight 600, the active
  icon pill with 22 px / 1.75 icons — and the optional Poster signature is applied: on the blue
  look the active pill inverts (`--ink` on `--ground`).
- §6 · `.miniplayer` anatomy per spec (min-height 64, desktop 72, cover 48 radius 10, gap 8,
  3 px progress on `--play-bg`, play-token button), `wells-player-rise` already applied on mount
  by `PlayerBar` (verified).
- §7 · `.resume-pill` Poster play colour: `look.css` sets `--play-bg: var(--accent)` /
  `--play-fg: var(--on-accent)` for the blue look (gold #FFC72C verb on the blue field).
  Verified in the built app: `rgb(255, 199, 44)` with `rgb(11, 52, 181)`.
- §8 · Covers unified to `--radius-sm` (12): the 10 px literals in the grid and shelf tiles are
  gone; hero and tile selectors all resolve to one radius.
- §9 · `.sheet` radius 26 → 22 (mobile top), handle 38×4 → 36×4, padding-top 20, desktop
  centered modal at radius 20 / max-width 520; `wells-sheet-enter` confirmed applied by the
  shared `Sheet` component.
- §10 · `.text-input`/`select` at min-height 48 with the accent focus ring; `.search-field` at
  48 with pill radius.
- §11 · `.card` padding restored to `16px 16px 18px`.
- §12 · `.toast` max-width 400, 15 px/600, motion on the shared duration/ease tokens.
- §13 · `.empty` — PASS (left as-is, per the inventory).
- §14 · `.hero` — PASS on structure; Resume is `.resume-pill` and the secondary is the ghost
  read button (verified unchanged).
- §15 · `.ui-segmented-pill` — verified already at spec values (padding 4, min-height 40,
  active ink/ground 600); `.seg-row .chip-pill` follows the chip deltas.
- §16 · Motion wiring: `wells-player-rise`, `wells-sheet-enter` and `wells-stagger` verified in
  place; `wells-pressable` added to the Reader's clickable sentences (the app's custom
  clickable non-button surface); covers now get a `view-transition-name` when a tile opens the
  reader (Home), alongside the existing title transition; every hover rule is behind the hover
  media query.
- §17 · Tapestry parity in `apps/tapestry/src/modern.css` + `styles.css`: button height 48 with
  the play/primary split (play stays the accent verb, primary is the chrome verb), chip weights
  (550 idle / 600 selected inverted) with the pop, list rows on the 4 px grid (gap 12, 64 mobile
  / 56 desktop, press scale, hover media), sheet radius 22 / handle 36, inputs at 48, the 2 px
  accent focus ring, disabled `.4`, and hover behind media queries — without importing any
  Poster gold into Tapestry.
- §18/§19 · Implementation followed the stated order; §19's targets are the deltas above.

---

## Part 3 — Voice: speak to your library

New in `apps/earshelf/src/voice/`:
- `speech.ts` — the Web Speech API hook (`useSpeechInput`): one utterance per tap, interim
  transcript live, graceful errors for unsupported browsers and denied microphones.
- `intents.ts` — turns a sentence into one intent: `play-doc`, `play-queue`, `play-well`
  (a well is a playlist), `open-doc` (surface a book), `research` (a subject for the research
  workspace), or `ask-library` (a question about one book — scoped to it — or the whole
  library), with fuzzy title/well matching.
- `VoiceSheet.tsx` — the sheet: gold mic button, live transcript, parsed-intent card with a Go
  button, and example chips.

Wiring:
- `apps/earshelf/src/App.tsx` — a "Speak to your library" microphone button in the top bar of
  the library screen; intents route to opening a book, starting a book, playing the queue,
  building + playing a well's queue, the research workspace (prompt prefilled), or the library
  ask (question prefilled). The sheet is itself a lazy chunk.
- `apps/earshelf/src/views/ResearchWorkspace.tsx` — accepts `initialPrompt`, `initialQuestion`
  and `initialDocIds`, so spoken subjects and questions arrive pre-filled (composer open /
  library tab selected / the ask scoped to the named book).
- Styles (`.voice-*`) appended to `apps/earshelf/src/modern.css` on the existing tokens.

Verified in the built app: voice → "Research the Roman Republic" opens the workspace with the
prompt prefilled; voice → "What does my library say about habits?" opens the library ask with
the question prefilled; play-queue/play-book/open-book route through the same paths as their
on-screen counterparts.

---

## Files in this zip

    apps/earshelf/src/App.tsx
    apps/earshelf/src/main.tsx
    apps/earshelf/src/fonts.ts                      (new)
    apps/earshelf/src/styles.css
    apps/earshelf/src/look.css
    apps/earshelf/src/modern.css
    apps/earshelf/src/db.ts
    apps/earshelf/src/hooks.ts
    apps/earshelf/src/pipeline.ts
    apps/earshelf/src/sync.ts
    apps/earshelf/src/queue.ts
    apps/earshelf/src/sample.ts
    apps/earshelf/src/serverVoice.ts
    apps/earshelf/src/importers/pdf.ts
    apps/earshelf/src/components/ImportSheet.tsx
    apps/earshelf/src/components/HomeCards.tsx
    apps/earshelf/src/views/Home.tsx
    apps/earshelf/src/views/Reader.tsx
    apps/earshelf/src/views/ResearchWorkspace.tsx
    apps/earshelf/src/voice/speech.ts              (new)
    apps/earshelf/src/voice/intents.ts              (new)
    apps/earshelf/src/voice/VoiceSheet.tsx          (new)
    apps/earshelf/vite.config.ts
    apps/tapestry/src/App.tsx
    apps/tapestry/src/main.tsx
    apps/tapestry/src/fonts.ts                      (new)
    apps/tapestry/src/styles.css
    apps/tapestry/src/modern.css
    apps/tapestry/src/views/passage.tsx
    apps/tapestry/vite.config.ts
    packages/design-tokens/motion.css
    workers/earshelf-api/src/index.ts
    workers/earshelf-api/src/routes/product.ts
    workers/tapestry-api/src/routes/product.ts
    UPGRADES.md                                     (this manifest)
