# EarShelf theme behavior

- **Default product look:** Poster blue. A fresh install with no saved theme preference starts in blue. `index.html` sets `data-theme="blue"` before React mounts to prevent an operating-system colour-scheme flash.
- **Explicit System choice:** System is an opt-in preference, not the default. The app removes `data-theme` only after the saved preference is read; the design-token media rules then map a light device appearance to Jacket and a dark device appearance to Console.
- **Console display typography:** Barlow Condensed is restricted to short chrome titles (`.wordmark` and page-heading titles) in Console. Long-form reading remains Literata.
- **Reading typography:** The reading family is unchanged in every look.

This separates the intentional blue product default from a user-selected device-following preference.
