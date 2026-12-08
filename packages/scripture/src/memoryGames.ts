/**
 * Memorisation games. Pure: given the passage text (already loaded from the translation) they make a puzzle and check answers.
 * Nothing here writes or invents Scripture. A "seed" makes a puzzle repeatable (and testable); the app picks a new one each time.
 */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const shuffle = <T,>(items: readonly T[], r: () => number): T[] => { const a = [...items]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

/** Words for comparing: no capitals, no punctuation, no curly quotes. */
export const plainWord = (w: string) => w.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9']/g, '').replace(/^'+|'+$/g, '');
const wordsOf = (text: string) => text.split(/\s+/).filter(Boolean);
const SMALL = new Set(['a', 'an', 'the', 'and', 'of', 'to', 'in', 'is', 'it', 'he', 'his', 'for', 'be', 'by', 'on', 'or', 'as']);

/** How many words are hidden at each level of difficulty (a share of the words that carry meaning). */
export const LEVELS = [0.15, 0.3, 0.5, 0.75] as const;

export interface ClozeToken { text: string; blank: boolean; answer: string }
/** Fill in the blanks: hides a share of the words, preferring ones that carry meaning. The same seed gives the same blanks. */
export function makeCloze(text: string, level: 1 | 2 | 3 | 4, seed: number): ClozeToken[] {
  const words = wordsOf(text);
  const r = rng(seed);
  const candidates = words.map((w, i) => ({ w, i, p: plainWord(w) })).filter((x) => x.p.length > 0);
  const strong = candidates.filter((x) => !SMALL.has(x.p) && x.p.length > 2);
  const pool = strong.length >= 2 ? strong : candidates;
  const want = Math.max(1, Math.min(pool.length, Math.round(pool.length * LEVELS[level - 1])));
  const hide = new Set(shuffle(pool, r).slice(0, want).map((x) => x.i));
  return words.map((w, i) => ({ text: w, blank: hide.has(i), answer: plainWord(w) }));
}
/** Is the typed word right? Capitals and punctuation do not matter. */
export const checkWord = (answer: string, typed: string) => plainWord(typed) === plainWord(answer) && plainWord(answer).length > 0;
export function scoreCloze(tokens: readonly ClozeToken[], typed: Record<number, string>): { correct: number; total: number; fraction: number } {
  let total = 0, correct = 0;
  tokens.forEach((t, i) => { if (!t.blank) return; total++; if (checkWord(t.answer, typed[i] ?? '')) correct++; });
  return { correct, total, fraction: total ? correct / total : 1 };
}
/** A one-letter nudge for a blank. */
export const hintFor = (t: ClozeToken) => (t.answer ? `${t.answer[0]}…` : '');

export interface FinishPuzzle { shown: string; expected: string[]; total: number }
/** Finish the verse: the first part is shown, the rest is for the listener to write. */
export function makeFinish(text: string, share = 0.5): FinishPuzzle | null {
  const words = wordsOf(text);
  if (words.length < 4) return null;
  const cut = Math.max(2, Math.min(words.length - 2, Math.round(words.length * share)));
  return { shown: words.slice(0, cut).join(' '), expected: words.slice(cut), total: words.length - cut };
}
/** How much of the ending was recalled, in order. Order matters, spelling of capitals and punctuation does not. */
export function scoreFinish(expected: readonly string[], typed: string): { fraction: number; matched: number } {
  const a = expected.map(plainWord).filter(Boolean), b = wordsOf(typed).map(plainWord).filter(Boolean);
  if (!a.length) return { fraction: 1, matched: 0 };
  // Longest common subsequence: words in the right order, even if one was missed.
  const dp: number[][] = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) dp[i][j] = a[i - 1] === b[j - 1] ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1]);
  const matched = dp[a.length][b.length];
  return { fraction: matched / a.length, matched };
}

export interface ArrangePuzzle { pieces: string[]; correct: string[] }
/** Arrange the verse: the text is cut into short pieces (about 3 words, fewer for a short verse) and shuffled. It is never handed back in the right order. */
export function makeArrange(text: string, seed: number, maxPieces = 8): ArrangePuzzle | null {
  const words = wordsOf(text);
  if (words.length < 4) return null;
  const n = Math.min(maxPieces, Math.max(3, Math.ceil(words.length / 3)));
  const size = Math.ceil(words.length / n);
  const correct: string[] = [];
  for (let i = 0; i < words.length; i += size) correct.push(words.slice(i, i + size).join(' '));
  const r = rng(seed);
  let pieces = shuffle(correct, r);
  for (let k = 0; k < 8 && pieces.every((p, i) => p === correct[i]); k++) pieces = shuffle(correct, r);
  return { pieces, correct };
}
export const checkArrange = (chosen: readonly string[], correct: readonly string[]) => chosen.length === correct.length && chosen.every((p, i) => p === correct[i]);

/** Which reference? The right one and three others, in a mixed order. Distractors come from the reader's own list, never invented. */
export function referenceChoices(correct: string, pool: readonly string[], seed: number, count = 4): string[] {
  const others = [...new Set(pool)].filter((p) => p !== correct);
  const r = rng(seed);
  return shuffle([correct, ...shuffle(others, r).slice(0, Math.max(0, count - 1))], r);
}

/** A confidence from 1 to 5 to suggest after a game (the existing "how well did you recall it" scale). The listener always chooses whether to save it. */
export function confidenceFromScore(fraction: number): 1 | 2 | 3 | 4 | 5 {
  return fraction >= 0.95 ? 5 : fraction >= 0.8 ? 4 : fraction >= 0.6 ? 3 : fraction >= 0.35 ? 2 : 1;
}
