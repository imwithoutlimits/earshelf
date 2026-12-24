// Small helpers for building the page. Everything that comes from the database is put in as TEXT, never as HTML, so a name or email cannot add markup.
const SVG = 'http://www.w3.org/2000/svg';

export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null) continue;
    if (k.startsWith('aria-')) { el.setAttribute(k, String(v)); continue; } // aria values are the words "true" and "false", never empty
    if (v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'style' && typeof v === 'object') for (const [a, b] of Object.entries(v)) el.style.setProperty(a, b);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
  add(el, kids);
  return el;
}
function add(el, kids) {
  for (const k of kids.flat(Infinity)) {
    if (k === null || k === undefined || k === false) continue;
    el.appendChild(k instanceof Node ? k : document.createTextNode(String(k)));
  }
}
export function s(tag, attrs, ...kids) {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === undefined || v === null) continue;
    if (k === 'style' && typeof v === 'object') for (const [a, b] of Object.entries(v)) el.style.setProperty(a, b);
    else el.setAttribute(k, String(v));
  }
  add(el, kids);
  return el;
}
/** Empties an element. Afterwards `append` skips null and false (the browser's own append would write the word "null"). */
export const clear = (el) => { while (el.firstChild) el.removeChild(el.firstChild); el.append = (...kids) => add(el, kids); return el; };

const ICONS = {
  home: 'M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10',
  users: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8',
  money: 'M12 2v20M17 6.5C16 5 14.3 4 12 4 9.2 4 7.5 5.3 7.5 7.2c0 4.6 9 2.4 9 7.1 0 2-1.9 3.7-4.5 3.7-2.4 0-4.2-1-5.2-2.8',
  bolt: 'M13 2L4 14h7l-1 8 9-12h-7z',
  globe: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20M2 12h20M12 2a15 15 0 0 1 0 20M12 2a15 15 0 0 0 0 20',
  bell: 'M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0',
  gauge: 'M12 14l4-4M3.3 17a9 9 0 1 1 17.4 0',
  team: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1',
  chev: 'M6 9l6 6 6-6', menu: 'M4 6h16M4 12h16M4 18h16', x: 'M6 6l12 12M18 6L6 18', mail: 'M3 6h18v12H3zM3 7l9 7 9-7', check: 'M5 13l4 4L19 7',
  down: 'M12 5v14M5 12l7 7 7-7', up: 'M12 19V5M5 12l7-7 7 7', out: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9', dl: 'M12 3v12M7 10l5 5 5-5M4 21h16', send: 'M22 2L11 13M22 2l-7 20-4-9-9-4z', tag: 'M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8M7.5 7.5h.01',
};
export function icon(name, size = 20) {
  return s('svg', { viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.9, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, s('path', { d: ICONS[name] ?? ICONS.home }));
}

// ---- formatting ----
export const num = (n) => (n === null || n === undefined ? '–' : Math.abs(n) >= 10000 ? new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n) : new Intl.NumberFormat('en').format(Math.round(n * 10) / 10));
export const money = (n, d = 2) => (n === null || n === undefined ? '–' : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: n % 1 === 0 && Math.abs(n) >= 100 ? 0 : d, maximumFractionDigits: d }).format(n));
export const pct = (n) => (n === null || n === undefined ? '–' : `${Math.round(n * 10) / 10}%`);
export const dateShort = (t) => (t ? new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '–');
export const dateTime = (t) => (t ? new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '–');
export function rel(t, now = Date.now()) {
  if (!t) return 'never';
  const d = now - new Date(t).getTime(), a = Math.abs(d), m = 60e3, hr = 60 * m, day = 24 * hr;
  const txt = a < m ? 'just now' : a < hr ? `${Math.round(a / m)} min` : a < day ? `${Math.round(a / hr)} h` : a < 60 * day ? `${Math.round(a / day)} d` : `${Math.round(a / (30 * day))} mo`;
  return txt === 'just now' ? txt : d >= 0 ? `${txt} ago` : `in ${txt}`;
}
export const flag = (code) => (/^[A-Z]{2}$/.test(code || '') ? String.fromCodePoint(...[...code].map((c) => 127397 + c.charCodeAt(0))) : '🌐');
export const cap = (t) => (t ? t[0].toUpperCase() + t.slice(1) : t);

// ---- toasts and overlays ----
let toastTimer;
export function toast(msg) {
  document.querySelectorAll('.toast').forEach((t) => t.remove());
  const t = h('div', { class: 'toast', role: 'status' }, msg); document.body.append(t);
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.remove(), 3600);
}
/** Opens a modal or a side drawer. Escape and a click outside close it; focus returns to where it was. */
const openClosers = new Set();
/** Closes every open dialog and side panel (used when the person moves to another page). */
export const closeAllOverlays = () => [...openClosers].forEach((c) => c());
export function openOverlay(build, { drawer = false, label = 'Dialog' } = {}) {
  const before = document.activeElement;
  const box = h('div', { class: drawer ? 'drawer' : 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': label, tabindex: '-1' });
  const wrap = h('div', { class: `overlay${drawer ? ' drawer-o' : ''}` }, box);
  const close = () => { openClosers.delete(close); wrap.remove(); document.removeEventListener('keydown', onKey); before?.focus?.(); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) close(); });
  document.addEventListener('keydown', onKey);
  openClosers.add(close); build(box, close); document.body.append(wrap); box.focus();
  return close;
}
export function download(name, text, type = 'text/csv') {
  const url = URL.createObjectURL(new Blob([text], { type })); const a = h('a', { href: url, download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
}
/** A CSV cell that cannot run a formula when opened in a spreadsheet (a leading = + - @ is neutralised). */
export const csvCell = (v) => { let t = String(v ?? ''); if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`; return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };

// App-styled dropdowns: every <select> is hidden behind a button that opens our own list.
function enhanceSelect(sel) {
  if (sel.dataset.styled) return; sel.dataset.styled = '1';
  const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'dd-btn'; btn.setAttribute('aria-label', sel.getAttribute('aria-label') || 'Choose');
  const label = () => { btn.textContent = (sel.selectedOptions[0]?.textContent || 'Choose') + ' \u25be'; };
  btn.onclick = () => {
    const dlg = document.createElement('dialog'); dlg.className = 'dd-list';
    for (const o of sel.options) { const b = document.createElement('button'); b.type = 'button'; b.textContent = o.textContent; b.disabled = o.disabled; b.setAttribute('aria-pressed', String(o.selected));
      b.onclick = () => { sel.value = o.value; sel.dispatchEvent(new Event('change', { bubbles: true })); label(); dlg.close(); }; dlg.append(b); }
    dlg.onclose = () => dlg.remove(); dlg.onclick = (e) => { if (e.target === dlg) dlg.close(); };
    document.body.append(dlg); dlg.showModal();
  };
  sel.style.display = 'none'; sel.after(btn); label();
  sel.addEventListener('change', label); new MutationObserver(label).observe(sel, { childList: true, subtree: true });
}
new MutationObserver(() => document.querySelectorAll('select:not([data-styled])').forEach(enhanceSelect)).observe(document.documentElement, { childList: true, subtree: true });

/** App-styled replacements for the browser's confirm() and prompt() boxes. */
function open(message, input, done) {
  const v = 'var(--surf, var(--color-surface, #fff))', ink = 'var(--ink, var(--color-text, #111))', line = 'var(--line, var(--color-border, #ddd))', acc = 'var(--acc, var(--color-accent, #6b4fd8))', on = 'var(--fg, var(--color-background, #fff))';
  const dlg = document.createElement('dialog');
  dlg.style.cssText = `border:1px solid ${line};border-radius:22px;padding:22px;width:min(88vw,360px);background:${v};color:${ink};font:inherit;box-shadow:0 24px 60px rgba(0,0,0,.4)`;
  const text = document.createElement('p'); text.textContent = message; text.style.cssText = 'margin:0 0 16px;line-height:1.45;font-weight:600';
  const field = document.createElement('input'); field.value = input ?? ''; field.maxLength = 5000; field.setAttribute('aria-label', message);
  field.style.cssText = `display:block;width:100%;box-sizing:border-box;margin:0 0 16px;padding:12px 14px;border-radius:14px;border:1px solid ${line};background:transparent;color:inherit;font:inherit`;
  const row = document.createElement('div'); row.style.cssText = 'display:flex;justify-content:flex-end;gap:10px';
  const button = (label, main, act) => {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.onclick = act;
    b.style.cssText = `min-height:44px;padding:0 20px;border-radius:99px;font:inherit;font-weight:700;border:1px solid ${main ? acc : line};background:${main ? acc : 'transparent'};color:${main ? on : 'inherit'}`;
    row.append(b); return b;
  };
  let result = null;
  const accept = () => { result = input === null ? '' : field.value; dlg.close(); };
  button('Cancel', false, () => dlg.close());
  const ok = button('OK', true, accept);
  field.onkeydown = (e) => { if (e.key === 'Enter') accept(); };
  dlg.onkeydown = (e) => e.stopPropagation(); // Escape closes this box, not the sheet underneath
  dlg.onclose = () => { dlg.remove(); done(result); };
  dlg.append(text, ...(input === null ? [] : [field]), row);
  document.body.append(dlg); dlg.showModal();
  (input === null ? ok : field).focus();
}
export const askConfirm = (message) => new Promise((done) => open(message, null, (v) => done(v !== null)));

export const askText = (message, value = '') => new Promise((done) => open(message, value, done));
