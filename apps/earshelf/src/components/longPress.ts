import { useRef } from 'react';

/**
 * Press and hold (about half a second) on touch or mouse. Moving the finger more than a few pixels (a scroll) cancels it, and the tap
 * that ends a long press is swallowed so it does not also open the item. It also stops the phone's own "hold" menu from popping up.
 */
export function useLongPress(onLong: () => void, ms = 450) {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const fired = useRef(false);
  const origin = useRef<{ x: number; y: number } | null>(null);
  const clear = () => { if (timer.current) clearTimeout(timer.current); timer.current = undefined; };
  return {
    onPointerDown: (e: React.PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      fired.current = false; origin.current = { x: e.clientX, y: e.clientY }; clear();
      timer.current = setTimeout(() => { fired.current = true; try { navigator.vibrate?.(15); } catch { /* not supported */ } onLong(); }, ms);
    },
    onPointerMove: (e: React.PointerEvent) => { if (origin.current && Math.hypot(e.clientX - origin.current.x, e.clientY - origin.current.y) > 10) clear(); },
    onPointerUp: clear, onPointerLeave: clear, onPointerCancel: clear,
    onContextMenu: (e: React.MouseEvent) => { e.preventDefault(); },
    onClickCapture: (e: React.MouseEvent) => { if (fired.current) { e.preventDefault(); e.stopPropagation(); fired.current = false; } },
  };
}
