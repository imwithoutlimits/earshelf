/**
 * Opening a research article in the Reader should land on its title.
 * Playback may already be running (or restore its saved position) at the
 * Introduction, so follow-along must not immediately chase that position
 * and scroll the title away. It takes over once narration has moved a
 * few utterances past where it was when the article opened.
 */
export function shouldChasePlayback(openingIndex: number | null, index: number): boolean {
  return openingIndex === null || Math.abs(index - openingIndex) > 2;
}

/**
 * The player loads/restores its saved position asynchronously after the
 * Reader opens, which can look like a large jump. Within a short settle
 * window that jump re-baselines the opening position instead of being
 * chased; after the window, jumps are real narration movement.
 */
export function shouldRebaselineOpening(openedAt: number | null, now: number): boolean {
  return openedAt !== null && now - openedAt <= 2000;
}

export interface ReaderLandingInput {
  /** The document record has loaded and rendered (async hydration done). */
  docLoaded: boolean;
  /** Only research articles land on their title; ordinary documents keep prior behaviour. */
  research: boolean;
  /** A focus block (search/activity jump) owns the scroll position. */
  focusBlockId?: string;
  /**
   * Saved playback/reading progress: undefined while still loading,
   * null when there is none, otherwise the saved utterance index.
   */
  savedIndex: number | null | undefined;
  /** A completed article restarts at its title. */
  completed?: boolean;
  /** Live player index when this document is already loaded in the player. */
  currentIndex?: number | null;
}

export type ReaderLandingDecision = 'wait' | 'land' | 'skip';

/**
 * Decide whether opening the Reader should scroll to the title.
 * 'wait' while hydration/progress is still resolving — deciding early is
 * what let a late async load override a restored mid-article position.
 * A saved position past the opening utterances is preserved ('skip');
 * the opening itself (Introduction) still lands on the title.
 */
export function readerLandingDecision(input: ReaderLandingInput): ReaderLandingDecision {
  if (!input.docLoaded) return 'wait';
  if (!input.research || input.focusBlockId) return 'skip';
  if (input.savedIndex === undefined) return 'wait';
  if (input.completed) return 'land';
  const position = Math.max(input.savedIndex ?? 0, input.currentIndex ?? 0);
  return position > 2 ? 'skip' : 'land';
}

/**
 * One-shot gate for a single Reader mount/document: returns true exactly
 * once, when the title landing should scroll now. 'wait' does not settle
 * the gate; 'land'/'skip' settle it so later progress or playback updates
 * can never yank the reader back to the top.
 */
export function createReaderLandingGate(): { decide(input: ReaderLandingInput): boolean } {
  let settled = false;
  return {
    decide(input) {
      if (settled) return false;
      const decision = readerLandingDecision(input);
      if (decision === 'wait') return false;
      settled = true;
      return decision === 'land';
    },
  };
}
