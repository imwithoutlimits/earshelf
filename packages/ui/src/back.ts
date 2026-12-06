import { useEffect, useRef } from 'react';

/**
 * Makes the phone's Back button (and a swipe back) close the top-most thing on screen instead of leaving the app.
 *
 * Anything that sits "on top" (a sheet, the full player, an opened book, a tab other than the first) registers itself with useBackLayer.
 * It adds one browser history entry while it is open. Back removes the top entry and closes the top layer. When nothing is open, there
 * are no extra entries, so Back leaves the app as usual (that is only possible from the home screen).
 * Closing a layer with its own button removes its history entry again, so the history never fills up.
 */
interface Layer { close: () => void }
const stack: Layer[] = [];
let ignore = 0; // history.back() calls that WE made, whose popstate must not close another layer
let wired = false;

function wire() {
  if (wired || typeof window === 'undefined') return;
  wired = true;
  window.addEventListener('popstate', () => {
    if (ignore > 0) { ignore--; return; }
    const top = stack.pop();
    if (top) top.close();
  });
}

/** Number of layers open right now. For tests and for screens that need to know whether Back would stay in the app. */
export const openLayers = (): number => stack.length;

export function useBackLayer(active: boolean, close: () => void): void {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    if (!active || typeof window === 'undefined') return;
    wire();
    const layer: Layer = { close: () => latest.current() };
    stack.push(layer);
    history.pushState({ layer: true }, '');
    return () => {
      const i = stack.indexOf(layer);
      if (i < 0) return; // Back already took it off the stack
      stack.splice(i, 1);
      ignore++;
      history.back();
    };
  }, [active]);
}
