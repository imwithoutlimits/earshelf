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
