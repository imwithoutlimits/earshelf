export type OriginalWordTuple = [string, string, string, string];
export interface OriginalVerseWords { ref: string; words: OriginalWordTuple[] }

/** Return sorted, unique verse references containing an exact Strong's token. */
export function findStrongOccurrenceRefs(rows: readonly OriginalVerseWords[], strongs: string): string[] {
  return [...new Set(rows
    .filter((row) => Array.isArray(row.words) && row.words.some((word) => Array.isArray(word) && word[3] === strongs))
    .map((row) => row.ref))].sort();
}
