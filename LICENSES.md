# Licenses

Status of every entry is **not yet reviewed**. Licenses below are what each project states as far as I know; confirm against the version you install before shipping a paid product. Pin exact versions and source URLs here when you do.

| Component | Stated license | Notes |
|---|---|---|
| React, React DOM | MIT | |
| Vite, @vitejs/plugin-react | MIT | |
| vite-plugin-pwa, Workbox | MIT | |
| Dexie, dexie-react-hooks | Apache-2.0 | |
| lucide-react | ISC | |
| pdfjs-dist | Apache-2.0 | |
| mammoth | BSD-2-Clause | |
| JSZip | MIT or GPL-3.0 (dual) | Use under MIT. |
| @supabase/supabase-js | MIT | |
| Tesseract.js | Apache-2.0 | Language data downloads at first use. |
| @mozilla/readability | Apache-2.0 | Server-side article extraction. |
| linkedom | ISC | |
| FFmpeg (installed in the server image) | LGPL/GPL depending on build | Run as a separate program to encode MP3. Check the Debian build's terms if you redistribute the image. |
| Inter, Literata (via @fontsource-variable) | SIL OFL 1.1 | Attribution and font-file terms apply. |
| Outfit (via @fontsource-variable/outfit) | SIL OFL 1.1 | Typeface of the blue look. Attribution and font-file terms apply. The Fontsource package is MIT. |
| Barlow Condensed (via @fontsource/barlow-condensed, weights 600 and 700) | SIL OFL 1.1 | Headings and numerals of the dark look. Attribution and font-file terms apply. The Fontsource package is MIT. |

## TTS engines and voices

| Engine | Concern |
|---|---|
| Browser SpeechSynthesis | Uses voices installed on the user's device, licensed by the OS vendor. No server cost. |
| Edge TTS (`edge-tts-universal`) | Library is AGPL-3.0-or-later (v1.4.0) and Microsoft's service is an unofficial route. Kept optional and restricted to the owner's account by `EDGE_TTS_ALLOWED_USER_IDS`. Do not offer to customers. |
| ElevenLabs | Paid service. Whether you may resell audio depends on your ElevenLabs plan and its terms. Check before charging customers. |
| Kokoro-FastAPI server image | Reported Apache-2.0, running the Kokoro model (also reported Apache-2.0). Confirm both for the exact version you deploy. |
| OpenAI-compatible endpoint | The server sends text to whatever endpoint you configure. Review that provider's terms and the license of the model behind it (Kokoro: Apache-2.0 as reported). |
| Kokoro | Reported Apache-2.0 model and code. Confirm the exact weights and voice pack you download. |
| Piper | Code license changed across versions, and each voice model has its own license. Check both. |
| VoiceStudio | AGPL-3.0, and its default model may be non-commercial. Keep it as a separate internal tool. |

## Scripture translations (WellGems)

All four English translations below are distributed as public-domain text by eBible.org. WellGems imports the verse-per-line (VPL) archives, validates the complete 66-book canon before writing, preserves the source wording, and records the source/license metadata in D1.

| Translation | D1 ID | Source archive | Rights and notes |
|---|---|---|---|
| World English Bible (WEB) | `engwebp` | https://ebible.org/Scriptures/engwebp_vpl.zip | Public domain. "World English Bible" is an eBible.org trademark; if the text is changed, it must not be called WEB. |
| Berean Standard Bible (BSB) | `engbsb` | https://ebible.org/Scriptures/engbsb_vpl.zip | Dedicated to the public domain by BSB Publishing, LLC. Keep the text verbatim when using the BSB name. |
| King James Version (KJV, 1769 standardized text) | `eng-kjv2006` | https://ebible.org/Scriptures/eng-kjv2006_vpl.zip | Public domain outside the United Kingdom. UK printing is subject to the Crown's historic letters patent. Text courtesy of Crosswire Bible Society and eBible.org. |
| American Standard Version (ASV, 1901) | `eng-asv` | https://ebible.org/Scriptures/eng-asv_vpl.zip | Public domain. Text courtesy of eBible.org. |

The translations are available in the reader, offline download, side-by-side comparison and (where enabled) narration. Each translation retains its own source and copyright notice in the app. Starter-well passage lists are our own editorial selection and contain references, not copied Bible text.

## Fonts and libraries added with WellGems

| Item | License | Notes |
|---|---|---|
| Newsreader (variable) | SIL Open Font License 1.1 | Scripture and headings. `@fontsource-variable/newsreader` |
| Instrument Sans (variable) | SIL Open Font License 1.1 | Interface text. `@fontsource-variable/instrument-sans` |
| Dexie, dexie-react-hooks | Apache-2.0 | On-device database |
| fflate | MIT | Unzips the WEB download on the server |
| React, Vite, vite-plugin-pwa | MIT | Same as earshelf |

The sample verses inside the preview page (`apps/tapestry/preview/preview.tsx`) were typed by hand for demonstration only and are never used by the real app.

## Hosting and services (added with the move to Oracle Cloud)

| Service | Note |
|---|---|
| Oracle Cloud Always Free | Free allowances and idle-reclaim rules are set by Oracle and have changed before. Re-read their terms. Upgrading to Pay As You Go keeps free-tier resources free but needs a card. |
| Coolify | Open-source deployment panel. Check its license for your use. |
| sslip.io and DuckDNS | Free naming services used for HTTPS addresses. No account data is shared with them beyond the server's public IP. |
| license-checker (CI only) | Used to list dependency licenses. Not shipped in the app. |

## Outside services (not code we ship)

| Service | Used for | Concern |
|---|---|---|
| Creem (creem.io) | Payments as Merchant of Record: checkout, subscriptions, tax, refunds | Replaces Lemon Squeezy (wound down). Their terms and fees apply. The server only talks to their documented API and webhook. |
| Google Sign-In (OAuth via Supabase) | "Continue with Google" | Governed by Google's API terms. Only the person's email and basic profile are requested. The Google "G" logo follows Google's branding guidelines. |
| OpenBible.info cross-references | Related passages in WellGems Pro | Creative Commons Attribution 4.0 (CC BY 4.0). Mostly from the public domain Treasury of Scripture Knowledge. The app shows this credit next to the list: "Cross-references from OpenBible.info, used under CC BY 4.0." Data is loaded by scripts/load-cross-references.mjs. |
| STEPBible-Data (TAHOT, TAGNT) | Hebrew and Greek word study in WellGems Pro | Creative Commons Attribution 4.0 (CC BY 4.0), by STEPBible.org, from Tyndale House Cambridge. May be included in software without asking. The app shows this credit next to the words: "Hebrew and Greek word data from STEPBible.org (Tyndale House, Cambridge), CC BY 4.0. Reformatted from the original files: some columns were left out and separator marks removed; no wording was changed." The files are downloaded from STEPBible's own repository by scripts/load-original-languages.mjs and are not copied into this repo. Do NOT add STEPBible's TTESV text: it is CC BY-NC (non-commercial). |

## Open-source voices considered for the voice pool (checked December 2026)

These are for the optional extra voices (TTS_POOL_*). Nothing here is bundled: you run the server yourself, so confirm the exact weights and the server's own license for the version you deploy.

| Model | License reported | Notes |
| --- | --- | --- |
| Kokoro-82M (already used) | Apache-2.0 code and weights | Runs on a plain CPU. Still the best fit for a small free server. |
| Qwen3-TTS 0.6B and 1.7B (Alibaba Qwen) | Apache-2.0 code and weights | The strongest permissive model found for natural, expressive speech and 10 languages. Heavier than Kokoro: the 0.6B can run on CPU but slower; the 1.7B wants a GPU. Several community servers expose it in the OpenAI /audio/speech format; those servers are separate projects with their own licenses. |
| Phonon 31M (Gradium, Oct 2026) | Apache-2.0 (the 40M models are CC BY-NC, not usable) | Tiny and fast on CPU, English only. Not wired to a ready-made OpenAI-style server here. |
| Pocket TTS (Kyutai) | MIT code, CC BY 4.0 weights (attribution needed) | 100M, CPU friendly. Not wired to a ready-made server here. |
| MOSS-TTS family | Apache-2.0 | Newer, many languages; not tested here. |
| Chatterbox (Resemble AI) | MIT | Its maker has retired it (Nov 2026), so no updates. Not recommended for new work. |
| Breeze TTS 2, F5-TTS weights, Fish Speech S2-Pro, XTTS v2, IndexTTS | Non-commercial or custom licenses | Not used: this app is a paid product, so non-commercial voices are not allowed. |

## Bible Translations (WellGems)

All translation texts are downloaded at load time from eBible.org and are not copied into this repository. Loader: `scripts/load-tapestry-content.mjs` (manual workflow: `Load WellGems content`). Parser/guard: `packages/scripture/src/vpl.ts` (`parseVpl`, `looksComplete`).

### World English Bible (WEB) — `engwebp`
- Status: Public Domain.
- Notice: The World English Bible is in the public domain. "World English Bible" is a trademark of eBible.org: if the text is changed in any way, it must not be called the World English Bible.
- Source: https://ebible.org/details.php?id=engwebp

### Berean Standard Bible (BSB) — `engbsb`
- Status: Public Domain.
- Notice: The Holy Bible, Berean Standard Bible, BSB is produced in cooperation with Bible Hub, Discovery Bible, OpenBible.com, and the Berean Bible Translation Committee. This text of God's Word has been dedicated to the public domain. Apps that keep the verbatim text may use the Berean name; a changed text should not.
- Source: https://ebible.org/details.php?id=engbsb

### King James Version (KJV) — `eng-kjv2006`
- Status: Public Domain (1769 text).
- Notice: The King James Version (1769 text) is in the public domain. In the United Kingdom the Crown holds letters patent for printing it; that has no effect elsewhere. Text courtesy of the Crosswire Bible Society and eBible.org.
- Source: https://ebible.org/details.php?id=eng-kjv2006

### American Standard Version (ASV) — `eng-asv`
- Status: Public Domain (1901).
- Notice: The American Standard Version (1901) is in the public domain. Text courtesy of eBible.org.
- Source: https://ebible.org/details.php?id=eng-asv

### Young's Literal Translation (YLT) — `engylt`
- Status: Public Domain (1898).
- Notice: Young's Literal Translation (1898) is in the public domain. Text courtesy of eBible.org.
- Source: https://ebible.org/details.php?id=engylt

### Bible in Basic English (BBE) — `engBBE`
- Status: Public Domain (1949).
- Notice: The Bible in Basic English (1949) is in the public domain. Text courtesy of eBible.org.
- Source: https://ebible.org/details.php?id=engBBE

### Darby Translation (Darby) — `engdarby`
- Status: Public Domain (1890).
- Notice: The Darby Translation (1890) is in the public domain. Text courtesy of eBible.org.
- Source: https://ebible.org/details.php?id=engdarby

### Geneva Bible 1599 (Geneva) — `enggnv`
- Status: Public Domain (1599).
- Notice: The Geneva Bible (1599) is in the public domain. Text courtesy of eBible.org.
- Source: https://ebible.org/details.php?id=enggnv

### World English Bible Updated (WEBU) — `engwebu`
- Status: Public Domain.
- Notice: The World English Bible Updated is in the public domain. Text courtesy of eBible.org.
- Source: https://ebible.org/details.php?id=engwebu

### Not included: Literal Standard Version (LSV) — `englsv`
- Status: CC BY-SA 4.0 (NOT public domain) — intentionally excluded.
- Reason: `packages/scripture/src/translations.ts` header states every translation is public domain, and `NARRATION_TRANSLATIONS` is public-domain-only. LSV would break both.
- To add later: change the header in `translations.ts`, add the entry (uncommented), add it to `LICENSES.md` as CC BY-SA 4.0 with attribution to Covenant Press, and do NOT add it to `NARRATION_TRANSLATIONS` unless owner-approved for natural-voice narration.
- Source: https://ebible.org/details.php?id=englsv

---

## Hebrew and Greek Word Data (WellGems Pro)

- Source: STEPBible-Data (TAHOT + TAGNT), by STEPBible.org / Tyndale House, Cambridge.
- Licence: CC BY 4.0.
- Credit (as used in code, `STEP_CREDIT` in `packages/scripture/src/original.ts`): Hebrew and Greek word data from STEPBible.org (Tyndale House, Cambridge), CC BY 4.0. Reformatted from the original files: some columns were left out and separator marks removed; no wording was changed.
- Loader: `scripts/load-original-languages.mjs`. Files are downloaded straight from STEPBible's own repository and are not copied into this repo.
- Source: https://github.com/STEPBible/STEPBible-Data

## Strong's Lexicon (WellGems Pro word-study tap)

- Source: unfoldingWord Strong's Hebrew/Greek dictionaries + STEPBible TBESG/TBESH glosses.
- Strong's Hebrew/Greek Dictionaries (1890) — public domain. Digital JSON edition by Open Scriptures, CC BY-SA.Credit (as used in code, `LEXICON_CREDIT` in `packages/scripture/src/lexicon.ts`): Strong's lexicon data from unfoldingWord (CC BY-SA 4.0) and STEPBible (CC BY 4.0). Reformatted: columns dropped, no wording changed.
- Loader: `scripts/load-lexicons.mjs` (manual workflow: `Load Lexicons`). Files are downloaded at load time and are not copied into this repo.
- Joined in UI via Strong's number from `original.ts` (`OrigWord[3]`, e.g. `H7225`, `G25`).
- Sources:
    - https://github.com/unfoldingWord/en_strongs
    - https://github.com/STEPBible/STEPBible-Data

## Cross-References

- Source: OpenBible cross-reference votes (https://www.openbible.info/labs/cross-references/).
- Rule: Only references with votes >= 5 are shown. Implemented in `getWordStudy` in `packages/scripture/src/lexicon.ts` (`filter(c => c.votes >= 5)`).
- Loader/table: `cross_references (from_ref, to_ref, votes)`. See `packages/scripture/src/crossrefs.ts` if present for the import parser.
- Attribution: Cross-reference data from OpenBible.info, used under its stated terms. Votes are OpenBible community votes, not editorial endorsement.

## Android spike — WellGems (branch `spike/android-wellgems-cap9`, draft only)

| Component | License | Notes |
|---|---|---|
| Capacitor 9.2.0 (`@capacitor/cli`, `@capacitor/android`) | MIT | CI-only (`--no-save`); not a committed npm dependency. |
| AndroidX Media3 1.8.0, AndroidX Core/AppCompat/Activity | Apache-2.0 | Native playback session + shell (`apps/tapestry/android`). |
| JUnit 4.13.2 | EPL-1.0 | Test-only (`:app:testReleaseUnitTest`). |
