import { useLayoutEffect, useRef, type ElementType } from 'react';

/**
 * A title that always fits: it starts at `max` px and shrinks, a pixel at a time, until it fits the width of its box in at most
 * `lines` lines. A long word is never cut in the middle and never runs off the screen. Re-fits when the box changes size
 * (rotating the phone, the font finishing loading).
 */
export function FitText({ text, as: Tag = 'span', className, max = 28, min = 13, lines = 2 }: { text: string; as?: ElementType; className?: string; max?: number; min?: number; lines?: number }) {
  const ref = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      el.style.fontSize = `${max}px`;
      const line = () => parseFloat(getComputedStyle(el).lineHeight) || el.clientHeight;
      let size = max;
      while (size > min && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > line() * lines + 2)) { size -= 1; el.style.fontSize = `${size}px`; }
    };
    fit();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit);
    ro?.observe(el);
    void document.fonts?.ready.then(fit);
    return () => ro?.disconnect();
  }, [text, max, min, lines]);
  return <Tag ref={ref} className={className} style={{ display: 'block', minWidth: 0, maxWidth: '100%', overflow: 'hidden', overflowWrap: 'normal', wordBreak: 'normal', lineHeight: 1.15 }}>{text}</Tag>;
}
