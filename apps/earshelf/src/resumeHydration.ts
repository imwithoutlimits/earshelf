/**
 * Shared, idempotent document hydration for ResumeLoader.
 *
 * React Strict Mode mounts, cleans up, and replays effects in development,
 * and a parent rerender can replace inline callbacks while a download is in
 * flight. Neither must strand the loader: concurrent callers for the same
 * document join one in-flight attempt, and every caller still receives the
 * settled result. Once an attempt settles it is forgotten, so a later mount
 * (for example tapping Play again after a failure) retries instead of
 * replaying a stale failure forever.
 */
const inFlight = new Map<string, Promise<boolean>>();

export function joinHydration(docId: string, attempt: () => Promise<boolean>): Promise<boolean> {
  const existing = inFlight.get(docId);
  if (existing) return existing;
  let promise: Promise<boolean>;
  promise = (async () => {
    try {
      return await attempt();
    } catch {
      return false;
    } finally {
      // Only forget our own attempt; a retry may already have replaced it.
      if (inFlight.get(docId) === promise) inFlight.delete(docId);
    }
  })();
  inFlight.set(docId, promise);
  return promise;
}

/** Test seam: forget in-flight attempts without touching settled results. */
export function resetHydrationForTests(): void {
  inFlight.clear();
}
