/** Native View Transitions with a safe, instant fallback for unsupported browsers. */
type TransitionDocument = Document & { startViewTransition?: (callback: () => void) => { finished: Promise<void> } };
export function withViewTransition(update: () => void): void {
  const doc = document as TransitionDocument;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || typeof doc.startViewTransition !== 'function') {
    update();
    return;
  }
  try { doc.startViewTransition(update); } catch { update(); }
}
/** A stable, CSS-safe name for a piece of content shared by two screens. */
export function sharedTransitionName(kind: string, id: string): string {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i++) { hash ^= id.charCodeAt(i); hash = Math.imul(hash, 16777619); }
  return `wells-${kind}-${(hash >>> 0).toString(36)}`;
}
