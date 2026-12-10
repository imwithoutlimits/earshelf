# Wells Phase 5 — Precision Polish

## Scope
This is a deliberately small optional-polish patch built on the supplied Phase 3 repository snapshot with the Phase 4 visual-QA patch layered on top.

### Included
- Adds the shared `.wells-tabular` utility using `font-variant-numeric: tabular-nums lining-nums`.
- Applies stable-width numerals to EarShelf playback clocks, mini-player duration, full-player time labels, and activity summary numbers.
- Applies stable-width numerals to Tapestry playback time, compact player metadata, and numeric player-control labels.

The goal is to prevent clocks, durations, counters and other changing numbers from shifting horizontally as their digits change.

## Deliberately not included
- No matched-element/page-transition animation. The current navigation and player surfaces need live browser/screenshot validation before adding shared-element transitions; adding them blindly could cause layout or accessibility regressions.
- No new illustration, app icon or splash artwork. These are brand-facing assets and should be created only against an approved visual direction and checked at actual device sizes.
- No changes to audio behaviour, TTS, API, database, sync, billing, navigation or deployment configuration.

## Verification
- Source edits are limited to four existing files plus this README.
- No dependencies added.
- Full typecheck, production builds and browser execution were not run in the reconstruction environment because dependencies are not installed.
