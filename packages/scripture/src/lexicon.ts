/**
 * Strong's lexicon + word-study lookup for Tapestry Pro.
 * Lexicon source: unfoldingWord Strong's Hebrew/Greek dictionaries (CC BY-SA 4.0)
 * + STEPBible TBESG/TBESH glosses (CC BY 4.0).
 * Joined in UI via OrigWord[3] (e.g. "H7225", "G25") — original.ts is untouched.
 * Lexicon files are downloaded at load time (scripts/load-lexicons.mjs), not copied into this repo.
 */
import type { OrigVerse, OrigWord, OrigLang } from './original.ts';
import type { CrossRef } from './crossrefs.ts';

export const LEXICON_CREDIT = 'Strong\u2019s lexicon data from unfoldingWord (CC BY-SA 4.0) and STEPBible (CC BY 4.0). Reformatted: columns dropped, no wording changed.';
export const LEXICON_HE_URL = 'https://raw.githubusercontent.com/openscriptures/strongs/master/hebrew/strongs-hebrew-dictionary.js';
export const LEXICON_GR_URL = 'https://raw.githubusercontent.com/openscriptures/strongs/master/greek/strongs-greek-dictionary.js';
export interface LexiconEntry { strongs: string; lang: OrigLang; gloss: string; definition: string; }

/**
 * unfoldingWord TSV: Strong\tGloss\tDefinition
 * Example: "H7225\tbeginning\tfrom H7218; ... a beginning"
 * Skips header row. Never throws on a bad line — skips it.
 */
export function parseLexiconTsv(text: string, lang: OrigLang): LexiconEntry[] {
  const out: LexiconEntry[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const cells = line.split('\t');
    const strongs = (cells[0] ?? '').trim().toUpperCase();
    if (!/^[HG]\d{1,4}$/.test(strongs)) continue; // header + junk
    const gloss = (cells[1] ?? '').trim();
    if (!gloss) continue;
    out.push({ strongs, lang, gloss, definition: (cells[2] ?? '').trim() });
  }
  return out;
}

/** Fail closed like looksRightOriginal: Hebrew ~8,600 entries, Greek ~5,600 */
export function looksRightLexicon(entries: readonly LexiconEntry[], lang: OrigLang): boolean {
  const mine = entries.filter(e => e.lang === lang);
  const complete = mine.filter(e => e.gloss).length / Math.max(1, mine.length);
  return lang === 'he' ? mine.length > 8000 && complete > 0.97 : mine.length > 5000 && complete > 0.97;
}

export const approxBytesLexicon = (v: readonly LexiconEntry[]): number =>
  v.reduce((n, x) => n + x.strongs.length + x.gloss.length + x.definition.length + 20, 0);

// --- UI lookup ---

export interface WordStudyDeps {
  /** Fetch one OrigVerse by ref "GEN.1.1" from D1 original_verses. Null if not found. */
  fetchOriginal: (ref: string) => Promise<OrigVerse | null>;
  /** Fetch one LexiconEntry by Strong's "H7225" / "G25" from D1 lexicon_entries. */
  fetchLexicon: (strongs: string) => Promise<LexiconEntry | null>;
  /** Fetch one translation verse text by ref + translation_id from the existing D1 bible_verses table. */
  fetchTranslation: (ref: string, translationId: string) => Promise<string | null>;
  /** Fetch cross-refs for this ref from D1 cross_references. Optional — returns [] if not provided. */
  fetchCrossRefs?: (ref: string) => Promise<CrossRef[]>;
}

export interface WordStudyResult {
  ref: string;
  lang: OrigLang;
  wordIndex: number;
  word: string;
  translit: string;
  gloss: string;
  strongs: string;
  lexicon: LexiconEntry | null;
  translationText: string | null;
  /** All words in the verse, so UI can highlight the tapped word. */
  verseWords: OrigWord[];
  /** Cross-refs from crossrefs.ts — shape is { from, to, votes } */
  crossRefs: CrossRef[];
}

/**
 * Tap a word in Tapestry Pro -> getWordStudy({ ref: "GEN.1.1", wordIndex: 0 })
 * wordIndex is the position in OrigVerse.words (same order as parseStepFile / groupByVerse).
 * Returns null if verse or wordIndex does not exist — UI shows "Word study unavailable" and does not crash.
 */
export async function getWordStudy(
  deps: WordStudyDeps,
  opts: { ref: string; wordIndex: number; translationId?: string; maxCrossRefs?: number },
): Promise<WordStudyResult | null> {
  const { ref, wordIndex, translationId = 'engwebp' } = opts;
  const verse = await deps.fetchOriginal(ref);
  if (!verse) return null;
  const word = verse.words[wordIndex];
  if (!word) return null;
  const [original, translit, gloss, strongs] = word;
  const [lexicon, translationText] = await Promise.all([
    strongs ? deps.fetchLexicon(strongs) : Promise.resolve(null),
    deps.fetchTranslation(ref, translationId),
  ]);
  let crossRefs: CrossRef[] = [];
  if (deps.fetchCrossRefs) {
    const raw = await deps.fetchCrossRefs(ref);
    crossRefs = raw
      .filter((c) => c.to !== ref && c.from === ref)
      .sort((a, b) => b.votes - a.votes)
      .slice(0, opts.maxCrossRefs ?? 10);
  }
  return {
    ref, lang: verse.lang, wordIndex,
    word: original, translit, gloss, strongs,
    lexicon, translationText,
    verseWords: verse.words,
    crossRefs,
  };
}
