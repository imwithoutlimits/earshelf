# EarShelf theme behavior

- **Default product look:** Poster blue. A fresh install with no saved choice starts in blue, whatever the device prefers.
- **First paint:** the chosen theme is mirrored in `localStorage` (`earshelf-theme`, see `src/themeMirror.ts`). A small script in `index.html` applies it before anything is drawn, so someone who chose Dark or Light never sees blue first. With nothing saved, `index.html` already carries `data-theme="blue"`.
- **Explicit System choice:** System is opt-in. It is the only choice that leaves `data-theme` off; the token media rules in `tokens.css` then map a light device to Light and a dark device to Dark. Every other situation, including no JavaScript, shows the blue Poster.
- **Dark and Light:** warm editorial looks (obsidian with burnished gold; linen with terracotta). Their titles use the reading serif. The condensed display font is no longer used for EarShelf chrome (`.wordmark` and page titles are set in `modern.css`).
- **Reading typography:** the reading family is Literata in every look.
- **Contrast:** `packages/design-tokens/contrast.test.ts` reads `tokens.css` and checks every theme. Body and secondary text are at least 4.5:1 on every surface; tertiary text is at least 3:1 everywhere and 4.5:1 on the page background; accent text and button text are at least 4.5:1. The Poster's dimmed reading colour (`--reading-dim`) stays `#B4C0EE` so the follow-along cue keeps its strength.
- **Class names:** the design documents name motion classes without a prefix (`rise-in`, `stagger`, `player-rise`, `accent-pulse`, `sheet-enter`, `pressable`). In this monorepo they are `wells-` prefixed (`wells-rise-in`, …). Treat the documents' class table as the meaning, not the literal name.
