import type { CSSProperties } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { getSetting, setSetting } from './db';

export const SKINS: Record<string, string> = {
  Plum: '#6b1e3f,#3d1025', Ocean: '#14547a,#0b2c45', Forest: '#2f6b45,#173a25', Ember: '#a4461f,#5c2411',
  Royal: '#4b3a8f,#271d55', Gold: '#8a6414,#4d3708', Slate: '#48525e,#252b33', Rose: '#a03a62,#5a1c36',
};
export const skinStyle = (name?: string): CSSProperties => (name && SKINS[name] ? { background: `linear-gradient(135deg,${SKINS[name]})`, color: '#fff', borderRadius: 14, padding: 12, ['--mut' as string]: '#eee', ['--ink' as string]: '#fff' } : {});
export const useWellSkins = () => useLiveQuery(() => getSetting<Record<string, string>>('wellSkins', {}), [], {} as Record<string, string>);

export function Swatches({ value, onPick }: { value?: string; onPick: (name: string) => void }) {
  return (
    <div role="group" aria-label="Colour" style={{ display: 'flex', flexWrap: 'wrap', gap: 10, margin: '10px 0' }}>
      {['', ...Object.keys(SKINS)].map((n) => <button key={n} type="button" aria-label={n || 'Default'} title={n || 'Default'} aria-pressed={(value ?? '') === n} onClick={() => onPick(n)}
        style={{ width: 40, height: 40, borderRadius: 99, border: (value ?? '') === n ? '3px solid var(--ink)' : '1px solid var(--line)', background: n ? `linear-gradient(135deg,${SKINS[n]})` : 'var(--soft)' }} />)}
    </div>
  );
}
export const setWellSkin = async (id: string, name: string) => setSetting('wellSkins', { ...(await getSetting<Record<string, string>>('wellSkins', {})), [id]: name });
