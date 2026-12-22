import { useEffect, useRef, type ReactNode } from 'react';
import { useBackLayer } from './back.ts';

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
const SLOP = 6;            // px of movement before we decide what the gesture is
const DISMISS_RATIO = 0.3; // close if dragged past 30% of the sheet height...
const FLICK = 0.45;        // ...or flicked down faster than this (px/ms)
const EASE = 'transform 260ms cubic-bezier(.2,.8,.2,1)';

/** True if a downward pull starting here should move the sheet rather than scroll or edit something. */
function canPull(target: Element, sheet: HTMLElement): boolean {
  if (target.closest('[data-sheet-handle]')) return true;
  if (target.closest('input, textarea, select, [data-no-sheet-drag]:not(.queue-row), [data-queue-handle]')) return false;
  for (let n: Element | null = target; n; n = n.parentElement) {
    if (n.scrollTop > 0) return false;                              // a list is mid-scroll
    if (n === sheet) return true;
    if (getComputedStyle(n).touchAction === 'none') return false;   // another drag control
  }
  return true;
}

/** Accessible bottom sheet: focus trap, Escape/backdrop close, swipe down from anywhere to dismiss, restores focus, locks background scroll. */
export function Sheet({ onClose, label, className = '', children, dismissible = true }: { onClose: () => void; label: string; className?: string; children: ReactNode; /** Allow drag-down / swipe to close (default true). */ dismissible?: boolean }) {
  const ref = useRef<HTMLElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useBackLayer(true, onClose);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const el = ref.current;
    const items = () => Array.from(el?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []).filter((n) => n.offsetParent !== null);
    (items()[0] ?? el)?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); close.current(); return; }
      if (e.key !== 'Tab') return;
      const f = items();
      if (!f.length) { e.preventDefault(); return; }
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = overflow; previous?.focus?.(); };
  }, []);

  // Gesture handling writes straight to the DOM: no React re-render per frame.
  useEffect(() => {
    const el = ref.current;
    if (!el || !dismissible) return;
    el.style.overscrollBehavior = 'contain';

    let g: { x: number; y: number; lastY: number; lastT: number; v: number; active: boolean } | null = null;
    let timer = 0;

    const start = (x: number, y: number, t: number) => { g = { x, y, lastY: y, lastT: t, v: 0, active: false }; };

    const move = (x: number, y: number, t: number): boolean => {
      if (!g) return false;
      if (!g.active) {
        const dx = x - g.x, dy = y - g.y;
        if (Math.abs(dx) < SLOP && Math.abs(dy) < SLOP) return false;
        if (dy <= 0 || Math.abs(dx) > dy) { g = null; return false; } // upward or sideways: leave it to the browser
        g.active = true;
        g.y = y; // start from here so the sheet doesn't jump
        el.style.animation = 'none'; // the entry animation would override transform
        el.style.transition = 'none';
        el.style.willChange = 'transform';
      }
      if (t > g.lastT) g.v = (y - g.lastY) / (t - g.lastT);
      g.lastY = y; g.lastT = t;
      el.style.transform = `translate3d(0, ${Math.max(0, y - g.y)}px, 0)`;
      return true;
    };

    const end = (t: number, cancelled = false) => {
      const s = g;
      g = null;
      if (!s?.active) return;
      const dy = Math.max(0, s.lastY - s.y);
      const v = t - s.lastT > 100 ? 0 : s.v; // finger rested before lifting
      el.style.transition = EASE;
      if (!cancelled && v > -0.1 && (v > FLICK || dy > el.offsetHeight * DISMISS_RATIO)) {
        el.style.transform = 'translate3d(0, 100%, 0)';
        timer = window.setTimeout(() => {
          close.current();
          // If the parent decided to keep the sheet open, bring it back.
          timer = window.setTimeout(() => { el.style.transform = ''; }, 100);
        }, 220);
      } else {
        el.style.transform = 'translate3d(0, 0, 0)';
      }
    };

    const touchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) { end(e.timeStamp, true); return; }
      const p = e.touches[0];
      if (canPull(e.target as Element, el)) start(p.clientX, p.clientY, e.timeStamp);
    };
    const touchMove = (e: TouchEvent) => {
      const p = e.touches[0];
      if (move(p.clientX, p.clientY, e.timeStamp) && e.cancelable) e.preventDefault();
    };
    const touchEnd = (e: TouchEvent) => end(e.timeStamp);
    const touchCancel = (e: TouchEvent) => end(e.timeStamp, true);

    // Mouse / pen: drag by the handle only.
    const down = (e: PointerEvent) => {
      if (e.pointerType === 'touch' || e.button !== 0) return;
      if (!(e.target as Element).closest('[data-sheet-handle]')) return;
      start(e.clientX, e.clientY, e.timeStamp);
      el.setPointerCapture?.(e.pointerId);
    };
    const pointerMove = (e: PointerEvent) => { if (e.pointerType !== 'touch') move(e.clientX, e.clientY, e.timeStamp); };
    const pointerUp = (e: PointerEvent) => { if (e.pointerType !== 'touch') end(e.timeStamp); };

    el.addEventListener('touchstart', touchStart, { passive: true });
    el.addEventListener('touchmove', touchMove, { passive: false });
    el.addEventListener('touchend', touchEnd);
    el.addEventListener('touchcancel', touchCancel);
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', pointerMove);
    el.addEventListener('pointerup', pointerUp);
    return () => {
      window.clearTimeout(timer);
      el.removeEventListener('touchstart', touchStart);
      el.removeEventListener('touchmove', touchMove);
      el.removeEventListener('touchend', touchEnd);
      el.removeEventListener('touchcancel', touchCancel);
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', pointerMove);
      el.removeEventListener('pointerup', pointerUp);
    };
  }, [dismissible]);

  return (
    <div className="sheet-backdrop wells-fade-in" onClick={onClose}>
      <section
        ref={ref}
        tabIndex={-1}
        className={`sheet wells-sheet-enter ${className}`}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        onClick={(e) => e.stopPropagation()}
      >
        {dismissible && (
          // Taller touch target than the visible bar.
          <div className="sheet-handle" data-sheet-handle aria-hidden="true" style={{ paddingTop: 12, paddingBottom: 14 }}>
            <span className="sheet-handle-bar" />
          </div>
        )}
        {children}
      </section>
    </div>
  );
}
