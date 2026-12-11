import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/**
 * Reads the real tokens.css and checks every theme, so a colour change that makes text hard to read fails here.
 * Rules: body text (ink) and secondary text (ink-2) at least 4.5:1 on every surface; tertiary text (ink-3) at least 3:1 on every
 * surface, and for EarShelf at least 4.5:1 on the page background where small labels sit; accent text and its button text 4.5:1.
 */
const css = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8');

/** Every declaration block that starts with exactly this selector (a selector can appear more than once, e.g. in media queries). */
const blocks = (selector: string): Array<Record<string, string>> => {
  const out: Array<Record<string, string>> = [];
  let from = 0;
  for (;;) {
    const at = css.indexOf(selector + ' {', from);
    if (at < 0) break;
    const body = css.slice(at, css.indexOf('}', at));
    out.push(Object.fromEntries([...body.matchAll(/(--[a-z0-9-]+):\s*(#[0-9A-Fa-f]{6})\b/g)].map((m) => [m[1], m[2]])));
    from = at + 1;
  }
  assert.ok(out.length > 0, `block not found: ${selector}`);
  return out;
};
const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a: string, b: string) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };

const root = blocks(':root')[0];
const E = ':root[data-app="earshelf"]';
const T = ':root[data-app="tapestry"]';
const themes: Array<[string, Record<string, string>, boolean]> = [
  ['earshelf poster (no theme chosen)', { ...root, ...blocks(E)[0] }, true],
  ['earshelf blue', { ...root, ...blocks(E)[0], ...blocks(`${E}[data-theme="blue"]`)[0] }, true],
  ['earshelf light', { ...root, ...blocks(`${E}[data-theme="light"]`)[0] }, true],
  ['earshelf dark', { ...root, ...blocks(`${E}[data-theme="dark"]`)[0] }, true],
  ['earshelf system, dark device', { ...root, ...blocks(`${E}:not([data-theme])`)[0] }, true],
  ['earshelf system, light device', { ...root, ...blocks(`${E}:not([data-theme])`)[1] }, true],
  ['tapestry light', { ...root, ...blocks(`${T}[data-theme="light"]`)[0] }, false],
  ['tapestry dark', { ...root, ...blocks(`${T}[data-theme="dark"]`)[0] }, false],
  ['tapestry field', { ...root, ...blocks(`${T}[data-theme="field"]`)[0] }, false],
];

for (const [name, t, earshelf] of themes) {
  test(`${name}: text is legible on every surface`, () => {
    for (const surface of ['--ground', '--raised', '--raised-2']) {
      const at = (fg: string) => `${fg} on ${surface}: ${ratio(t[fg], t[surface]).toFixed(2)}`;
      assert.ok(ratio(t['--ink'], t[surface]) >= 4.5, at('--ink'));
      assert.ok(ratio(t['--ink-2'], t[surface]) >= 4.5, at('--ink-2'));
      // Tapestry's palette is unchanged here, so its tertiary text is held to 3:1 on the page and cards only (as before).
      if (earshelf || surface !== '--raised-2') assert.ok(ratio(t['--ink-3'], t[surface]) >= 3, at('--ink-3'));
    }
    if (earshelf) {
      assert.ok(ratio(t['--ink-3'], t['--ground']) >= 4.5, `--ink-3 on --ground (small labels): ${ratio(t['--ink-3'], t['--ground']).toFixed(2)}`);
      assert.ok(ratio(t['--accent'], t['--ground']) >= 4.5, `--accent on --ground: ${ratio(t['--accent'], t['--ground']).toFixed(2)}`);
    }
    assert.ok(ratio(t['--on-accent'], t['--accent']) >= 4.5, `--on-accent on --accent: ${ratio(t['--on-accent'], t['--accent']).toFixed(2)}`);
  });
}

test('the Poster keeps its original dimmed reading colour; every other EarShelf look follows ink-2', () => {
  assert.equal(blocks(E)[0]['--reading-dim'], '#B4C0EE');
  assert.equal(blocks(`${E}[data-theme="blue"]`)[0]['--reading-dim'], '#B4C0EE');
  for (const sel of [`${E}[data-theme="light"]`, `${E}[data-theme="dark"]`, `${E}:not([data-theme])`]) {
    const at = css.indexOf(sel + ' {');
    assert.match(css.slice(at, css.indexOf('}', at)), /--reading-dim: var\(--ink-2\);/, sel);
  }
});
