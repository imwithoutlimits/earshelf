/** App-styled replacements for the browser's confirm() and prompt() boxes. */
function open(message: string, input: string | null, done: (value: string | null) => void) {
  const v = 'var(--surf, var(--color-surface, #fff))', ink = 'var(--ink, var(--color-text, #111))', line = 'var(--line, var(--color-border, #ddd))', acc = 'var(--acc, var(--color-accent, #6b4fd8))', on = 'var(--fg, var(--color-background, #fff))';
  const dlg = document.createElement('dialog');
  dlg.style.cssText = `border:1px solid ${line};border-radius:22px;padding:22px;width:min(88vw,360px);background:${v};color:${ink};font:inherit;box-shadow:0 24px 60px rgba(0,0,0,.4)`;
  const text = document.createElement('p'); text.textContent = message; text.style.cssText = 'margin:0 0 16px;line-height:1.45;font-weight:600';
  const field = document.createElement('input'); field.value = input ?? ''; field.maxLength = 60; field.setAttribute('aria-label', message);
  field.style.cssText = `display:block;width:100%;box-sizing:border-box;margin:0 0 16px;padding:12px 14px;border-radius:14px;border:1px solid ${line};background:transparent;color:inherit;font:inherit`;
  const row = document.createElement('div'); row.style.cssText = 'display:flex;justify-content:flex-end;gap:10px';
  const button = (label: string, main: boolean, act: () => void) => {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.onclick = act;
    b.style.cssText = `min-height:44px;padding:0 20px;border-radius:99px;font:inherit;font-weight:700;border:1px solid ${main ? acc : line};background:${main ? acc : 'transparent'};color:${main ? on : 'inherit'}`;
    row.append(b); return b;
  };
  let result: string | null = null;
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
export const askConfirm = (message: string) => new Promise<boolean>((done) => open(message, null, (v) => done(v !== null)));
export const askText = (message: string, initial = '') => new Promise<string | null>((done) => open(message, initial, done));
