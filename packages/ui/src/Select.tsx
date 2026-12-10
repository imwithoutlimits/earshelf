import { Children, isValidElement, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactElement, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/**
 * A dropdown that looks like the rest of the app on every phone and browser.
 *
 * The phone's own picker (the plain dark list that appears from a native <select>) cannot be styled, so this draws the list itself.
 * It takes the same props and `<option>` children as <select> and calls `onChange` with `{ target: { value } }`, so using it is a rename.
 * Styling lives in each app's CSS (`.ui-select-*`), which reads that app's own colours, so every theme is followed.
 */
export interface SelectChange { target: { value: string }; currentTarget: { value: string } }
interface Opt { value: string; label: ReactNode; text: string; disabled: boolean }

function collect(children: ReactNode, out: Opt[] = []): Opt[] {
  Children.forEach(children, (c) => {
    if (!isValidElement(c)) return;
    const el = c as ReactElement<{ value?: string | number; disabled?: boolean; children?: ReactNode }>;
    if (el.type === 'option') {
      const text = Children.toArray(el.props.children).filter((x) => typeof x === 'string' || typeof x === 'number').join('');
      out.push({ value: el.props.value !== undefined ? String(el.props.value) : text, label: el.props.children, text, disabled: !!el.props.disabled });
    } else if (el.props?.children) collect(el.props.children, out); // <optgroup>, fragments, and lists built with map
  });
  return out;
}

export function Select({ value, onChange, children, disabled = false, className = '', id, 'aria-label': ariaLabel }: {
  value: string | number; onChange?: (e: SelectChange) => void; children: ReactNode; disabled?: boolean; className?: string; id?: string; 'aria-label'?: string;
}) {
  const options = useMemo(() => collect(children), [children]);
  const current = String(value);
  const selectedAt = options.findIndex((o) => o.value === current);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState<{ left: number; width: number; top?: number; bottom?: number; maxHeight: number } | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const typed = useRef({ text: '', at: 0 });
  const listId = useId();
  const optId = (n: number) => `${listId}-o${n}`;

  const place = () => {
    const r = trigger.current?.getBoundingClientRect();
    if (!r) return;
    const vh = window.visualViewport?.height ?? window.innerHeight, vw = window.innerWidth;
    const below = vh - r.bottom - 12, above = r.top - 12;
    const wide = Math.min(Math.max(r.width, 200), vw - 16);
    const left = Math.min(Math.max(8, r.left), vw - wide - 8);
    const up = below < 200 && above > below;
    setPos(up ? { left, width: wide, bottom: vh - r.top + 6, maxHeight: Math.min(360, above) } : { left, width: wide, top: r.bottom + 6, maxHeight: Math.min(360, Math.max(140, below)) });
  };

  const show = () => { if (disabled) return; setActive(Math.max(0, selectedAt)); place(); setOpen(true); };
  const hide = (refocus = true) => { setOpen(false); if (refocus) trigger.current?.focus(); };
  const choose = (n: number) => {
    const o = options[n];
    if (!o || o.disabled) return;
    hide();
    if (o.value !== current) onChange?.({ target: { value: o.value }, currentTarget: { value: o.value } });
  };

  // Put the keyboard on the list while it is open, and show the chosen item.
  useLayoutEffect(() => { if (open) { list.current?.focus({ preventScroll: true }); list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); } }, [open]);
  useLayoutEffect(() => { if (open) document.getElementById(optId(active))?.scrollIntoView({ block: 'nearest' }); }, [active, open]); // eslint-disable-line react-hooks/exhaustive-deps

  // Tapping elsewhere, or the page moving, closes it.
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { const t = e.target as Node; if (list.current?.contains(t) || trigger.current?.contains(t)) return; setOpen(false); };
    const move = (e: Event) => { if (list.current?.contains(e.target as Node)) return; setOpen(false); };
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('scroll', move, true);
    window.addEventListener('resize', move);
    return () => { document.removeEventListener('pointerdown', away, true); document.removeEventListener('scroll', move, true); window.removeEventListener('resize', move); };
  }, [open]);

  const step = (from: number, dir: 1 | -1) => { for (let n = from + dir; n >= 0 && n < options.length; n += dir) if (!options[n].disabled) return n; return from; };
  const onListKey = (e: KeyboardEvent) => {
    const k = e.key;
    const handled = ['ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter', ' ', 'Escape', 'Tab'].includes(k) || (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey);
    if (!handled) return;
    e.stopPropagation(); // the sheet this sits in must not also react to Escape or Tab
    if (k === 'Escape') { e.preventDefault(); hide(); return; }
    if (k === 'Tab') { e.preventDefault(); hide(); return; }
    e.preventDefault();
    if (k === 'ArrowDown') setActive((a) => step(a, 1));
    else if (k === 'ArrowUp') setActive((a) => step(a, -1));
    else if (k === 'Home') setActive(step(-1, 1));
    else if (k === 'End') setActive(step(options.length, -1));
    else if (k === 'Enter' || k === ' ') choose(active);
    else { // type the first letters of an item to jump to it
      const now = Date.now();
      typed.current = { text: (now - typed.current.at > 600 ? '' : typed.current.text) + k.toLowerCase(), at: now };
      const hit = options.findIndex((o) => !o.disabled && o.text.toLowerCase().startsWith(typed.current.text));
      if (hit >= 0) setActive(hit);
    }
  };

  return (
    <>
      <button ref={trigger} type="button" id={id} className={`ui-select-trigger ${className}`.trim()} role="combobox" aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? listId : undefined} aria-label={ariaLabel} disabled={disabled}
        onClick={() => (open ? hide(false) : show())}
        onKeyDown={(e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); show(); } }}>
        <span className="ui-select-value">{selectedAt >= 0 ? options[selectedAt].label : ''}</span>
        <svg className="ui-select-chevron" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
      </button>
      {open && pos && createPortal(
        <div className="ui-select-pop" style={{ left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom, maxHeight: pos.maxHeight }}>
          <ul ref={list} id={listId} className="ui-select-list" role="listbox" tabIndex={-1} aria-label={ariaLabel} aria-activedescendant={optId(active)} onKeyDown={onListKey} style={{ maxHeight: pos.maxHeight }}>
            {options.map((o, n) => (
              <li key={`${o.value}-${n}`} id={optId(n)} role="option" aria-selected={n === selectedAt} aria-disabled={o.disabled || undefined} className={`ui-select-option${n === active ? ' active' : ''}${n === selectedAt ? ' selected' : ''}`}
                onPointerMove={() => n !== active && !o.disabled && setActive(n)} onClick={() => choose(n)}>
                <span className="ui-select-label">{o.label}</span>
                {n === selectedAt && <svg className="ui-select-check" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>}
              </li>
            ))}
          </ul>
        </div>,
        document.body,
      )}
    </>
  );
}
