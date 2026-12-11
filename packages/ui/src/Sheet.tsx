import { useEffect, useRef, useState, type ReactNode, type PointerEvent as ReactPointerEvent } from 'react';
import { useBackLayer } from './back.ts';

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
const DISMISS_PX = 96;

/** Accessible bottom sheet: focus trap, Escape/backdrop close, optional drag-down to dismiss, restores focus, locks background scroll. */
export function Sheet({ onClose, label, className = '', children, dismissible = true }: { onClose: () => void; label: string; className?: string; children: ReactNode; /** Allow drag-down / swipe to close (default true). */ dismissible?: boolean }) {
  const ref = useRef<HTMLElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useBackLayer(true, onClose);

  const drag = useRef<{ startY: number; lastY: number; dragging: boolean } | null>(null);
  const [offset, setOffset] = useState(0);
  const [dragging, setDragging] = useState(false);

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

  const onPointerDown = (e: ReactPointerEvent) => {
    if (!dismissible) return;
    const target = e.target as HTMLElement;
    // Only start drag from the sheet chrome / handle area, not from nested scroll lists mid-scroll.
    if (target.closest('input, textarea, select, [data-no-sheet-drag]')) return;
    const sheet = ref.current;
    if (!sheet) return;
    const fromHandle = !!target.closest('[data-sheet-handle]') || target === sheet;
    const scrollTop = sheet.scrollTop;
    if (!fromHandle && scrollTop > 0) return;
    drag.current = { startY: e.clientY, lastY: e.clientY, dragging: true };
    setDragging(true);
    try { (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); } catch { /* ignore */ }
  };

  const onPointerMove = (e: ReactPointerEvent) => {
    if (!drag.current?.dragging) return;
    const dy = Math.max(0, e.clientY - drag.current.startY);
    drag.current.lastY = e.clientY;
    setOffset(dy);
  };

  const endDrag = () => {
    if (!drag.current?.dragging) return;
    const dy = offset;
    drag.current = null;
    setDragging(false);
    if (dy >= DISMISS_PX) {
      close.current();
      return;
    }
    setOffset(0);
  };

  return (
    <div className="sheet-backdrop wells-fade-in" onClick={onClose}>
      <section
        ref={ref}
        tabIndex={-1}
        className={`sheet wells-sheet-enter ${className}${dragging ? ' is-dragging' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        onClick={(e) => e.stopPropagation()}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        style={offset ? { transform: `translateY(${offset}px)`, transition: dragging ? 'none' : undefined } : undefined}
      >
        {dismissible && (
          <div className="sheet-handle" data-sheet-handle aria-hidden="true">
            <span className="sheet-handle-bar" />
          </div>
        )}
        {children}
      </section>
    </div>
  );
}
