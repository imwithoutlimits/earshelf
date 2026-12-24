import { useState, type PointerEvent } from 'react';
import type { CSSProperties } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { getSetting, setSetting } from './db';

export const SKINS: Record<string, string> = {
  Plum: '#6b1e3f,#3d1025', Ocean: '#14547a,#0b2c45', Forest: '#2f6b45,#173a25', Ember: '#a4461f,#5c2411',
  Royal: '#4b3a8f,#271d55', Gold: '#8a6414,#4d3708', Slate: '#48525e,#252b33', Rose: '#a03a62,#5a1c36',
};
Object.assign(SKINS, {
  Crimson: '#b3202f,#5e0d17', Coral: '#d9604c,#8a2f22', Sunset: '#e0782f,#9c2f5c', Amber: '#d99a1e,#8a5a08', Olive: '#6f7a26,#3c430f', Emerald: '#0f8a5f,#06432f',
  Teal: '#0f7c82,#07444a', Sky: '#2a8ccf,#14507f', Cobalt: '#2450c4,#122a6e', Indigo: '#3a2f9e,#1b1552', Violet: '#7a3bb5,#3f1a63', Magenta: '#b0267f,#5f0f45',
  Blush: '#f3b6c4,#e58aa3', Peach: '#ffd0a8,#f4a574', Butter: '#fbe7a1,#efcb5c', Mint: '#bdecd2,#7fd0a8', Ice: '#c5e6fb,#8cc6ef', Lilac: '#ddcdf7,#b79fe8',
  Sand: '#e9dcc1,#c9b28a', Mocha: '#7b5a45,#43301f', Charcoal: '#33363b,#111316', Midnight: '#17213f,#070b18',
});
/** A preset name or any "#rrggbb" picked from the palette. */
const stops = (v: string) => SKINS[v] ?? (/^#[0-9a-f]{6}$/i.test(v) ? `${v},${v}` : '');
/** Black or white, whichever reads better on the colour. */
export const inkOn = (hex: string) => { const [r, g, b] = [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.19 ? '#17130f' : '#ffffff'; };
export const skinStyle = (name?: string): CSSProperties => {
  const g = name ? stops(name) : ''; if (!g) return {};
  const ink = inkOn(g.slice(0, 7));
  return { background: `linear-gradient(135deg,${g})`, color: ink, borderRadius: 14, padding: 12, ['--mut' as string]: ink, ['--ink' as string]: ink };
};
export const useWellSkins = () => useLiveQuery(() => getSetting<Record<string, string>>('wellSkins', {}), [], {} as Record<string, string>);

const toHex = (h: number, l: number) => { const f = (n: number) => { const k = (n + h / 30) % 12; return Math.round(255 * (l - 0.75 * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0'); }; return `#${f(0)}${f(8)}${f(4)}`; };

/** Drag a finger across: left to right changes the hue, top to bottom goes from light to dark. */
export function Palette({ value, onPick }: { value?: string; onPick: (hex: string) => void }) {
  const [hex, setHex] = useState(value?.startsWith('#') ? value : '#7a3bb5');
  const at = (e: PointerEvent<HTMLDivElement>) => { const r = e.currentTarget.getBoundingClientRect(); const c = (n: number) => Math.min(1, Math.max(0, n)); const next = toHex(c((e.clientX - r.left) / r.width) * 359, 0.85 - c((e.clientY - r.top) / r.height) * 0.7); setHex(next); return next; };
  return (
    <div data-no-sheet-drag>
      <div aria-label="Colour palette" onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); at(e); }} onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) at(e); }} onPointerUp={(e) => onPick(at(e))}
        style={{ height: 180, borderRadius: 16, touchAction: 'none', cursor: 'crosshair', background: 'linear-gradient(to bottom, rgba(255,255,255,.75), transparent 50%, rgba(0,0,0,.75)), linear-gradient(to right,#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00)' }} />
      <div style={{ marginTop: 8, padding: 10, borderRadius: 12, textAlign: 'center', background: hex, color: inkOn(hex) }}>Your colour</div>
    </div>
  );
}

export function Swatches({ value, onPick }: { value?: string; onPick: (name: string) => void }) {
  const [custom, setCustom] = useState(false);
  const dot = (on: boolean, background: string) => ({ width: 40, height: 40, minWidth: 40, flex: 'none', borderRadius: 99, border: on ? '3px solid var(--ink)' : '1px solid var(--line)', background });
  return (
    <div style={{ margin: '10px 0' }}>
      <div role="group" aria-label="Colour" data-no-sheet-drag style={{ display: 'flex', gap: 10, overflowX: 'auto', padding: '4px 0' }}>
        {['', ...Object.keys(SKINS)].map((n) => <button key={n} type="button" aria-label={n || 'Default'} title={n || 'Default'} aria-pressed={(value ?? '') === n} onClick={() => onPick(n)} style={dot((value ?? '') === n, n ? `linear-gradient(135deg,${SKINS[n]})` : 'var(--soft)')} />)}
        <button type="button" aria-label="Any colour" aria-expanded={custom} onClick={() => setCustom((v) => !v)} style={{ ...dot(!!value?.startsWith('#'), 'var(--soft)'), color: 'var(--ink)', fontSize: 22 }}>⋮</button>
      </div>
      {custom && <Palette value={value} onPick={onPick} />}
    </div>
  );
}
export const setWellSkin = async (id: string, name: string) => setSetting('wellSkins', { ...(await getSetting<Record<string, string>>('wellSkins', {})), [id]: name });
