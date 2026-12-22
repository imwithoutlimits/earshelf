import type { PointerEvent as ReactPointerEvent } from 'react';

const EASE = 'transform 180ms cubic-bezier(.2,.8,.2,1)';
const EDGE = 72; // px from the list edge where auto-scroll starts

function scrollParent(el: HTMLElement): HTMLElement {
  for (let n = el.parentElement; n; n = n.parentElement) {
    if (n.scrollHeight > n.clientHeight && /auto|scroll/.test(getComputedStyle(n).overflowY)) return n;
  }
  return document.scrollingElement as HTMLElement;
}

let busy = false;

/**
 * Call from a drag handle's onPointerDown. The row follows the finger, the others slide
 * out of the way, and onDrop(from, to) runs once on release.
 * Rows are siblings sharing the row's first class name; mark a row data-reorder-fixed to
 * keep it in place. The handle needs touch-action: none.
 */
export function startReorder(e: ReactPointerEvent, row: HTMLElement | null, onDrop: (from: number, to: number) => void): void {
  const list = row?.parentElement;
  if (!row || !list || busy || e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();

  const peers = () => Array.from(list.children).filter((c) => c.classList.contains(row.classList[0]) && !c.hasAttribute('data-reorder-fixed')) as HTMLElement[];
  const rows = peers();
  const from = rows.indexOf(row);
  if (from < 0) return;
  const scroller = scrollParent(list);
  const scrollStart = scroller.scrollTop;
  const rects = rows.map((r) => r.getBoundingClientRect());
  const own = rects[from];
  const gap = rows.length > 1 ? Math.max(0, rects[1].top - rects[0].bottom) : 0;
  const shift = own.height + gap;
  const startY = e.clientY;
  const pointerId = e.pointerId;
  const saved = rows.map((r) => r.style.cssText);
  let y = startY, to = from, frame = 0;
  busy = true;

  rows.forEach((r) => { if (r !== row) r.style.transition = EASE; });
  Object.assign(row.style, { position: 'relative', zIndex: '10', transition: 'none', willChange: 'transform', boxShadow: '0 8px 24px rgba(0,0,0,.35)', filter: 'brightness(1.2)', background: 'var(--bg, var(--color-background))' });
  try { navigator.vibrate?.(10); } catch { /* not supported */ }

  const paint = () => {
    const scrolled = scroller.scrollTop - scrollStart;
    const dy = y - startY + scrolled;
    row.style.transform = `translate3d(0, ${dy}px, 0)`;
    const top = own.top + dy, bottom = own.bottom + dy;
    to = from;
    rows.forEach((r, i) => {
      if (i === from) return;
      const middle = rects[i].top + rects[i].height / 2;
      let move = 0;
      if (i > from && bottom > middle) { move = -shift; to = Math.max(to, i); }
      else if (i < from && top < middle) { move = shift; to = Math.min(to, i); }
      r.style.transform = move ? `translate3d(0, ${move}px, 0)` : '';
    });
  };

  const tick = () => {
    const page = scroller === document.scrollingElement;
    const box = page ? { top: 0, bottom: window.innerHeight } : scroller.getBoundingClientRect();
    const up = box.top + EDGE - y, down = y - (box.bottom - EDGE);
    if (up > 0) scroller.scrollTop -= Math.min(14, up / 5);
    else if (down > 0) scroller.scrollTop += Math.min(14, down / 5);
    paint();
    frame = requestAnimationFrame(tick);
  };

  const reset = () => { rows.forEach((r, i) => { r.style.cssText = saved[i]; }); busy = false; };

  const finish = (cancelled: boolean) => {
    cancelAnimationFrame(frame);
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
    if (cancelled) to = from;
    // Glide into the slot.
    const target = to === from ? 0 : to > from ? rects[to].bottom - own.bottom : rects[to].top - own.top;
    row.style.transition = EASE;
    row.style.transform = `translate3d(0, ${target}px, 0)`;
    window.setTimeout(() => {
      if (to === from) { reset(); return; }
      // Hold the visual position until the app has re-rendered in the new order.
      let fallback = 0;
      const done = () => { watcher.disconnect(); window.clearTimeout(fallback); reset(); };
      const watcher = new MutationObserver(() => { if (peers().indexOf(row) === to) done(); });
      watcher.observe(list, { childList: true });
      fallback = window.setTimeout(done, 1000);
      onDrop(from, to);
    }, 190);
  };

  const onMove = (ev: PointerEvent) => { if (ev.pointerId === pointerId) y = ev.clientY; };
  const onUp = (ev: PointerEvent) => { if (ev.pointerId === pointerId) finish(false); };
  const onCancel = (ev: PointerEvent) => { if (ev.pointerId === pointerId) finish(true); };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onCancel);
  frame = requestAnimationFrame(tick);
}
