import { useEffect } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { SOUNDSCAPES, DEFAULT_VOLUME, clampVolume, isSoundscape, shouldPlayAmbient, type Soundscape as Mode } from '@wells/scripture';
import { hasFeature } from '@wells/billing/src/plans.ts';
import { getSetting, setSetting } from '../db';
import { usePlan, usePlayer } from '../hooks';
import { ambient } from '../ambient';
import { UpgradeNote } from './UpgradeNote';

const useMode = (): Mode => { const m = useLiveQuery(() => getSetting<string>('ambient', 'off'), [], 'off'); return isSoundscape(m) ? m : 'off'; };
const useVolume = (): number => clampVolume(useLiveQuery(() => getSetting<number>('ambientVol', DEFAULT_VOLUME), [], DEFAULT_VOLUME));

/** Mount once in the app shell. The soundscape follows the listening: it fades in when a book is playing and out when it pauses. */
export function SoundscapeHost() {
  const pl = usePlayer(); const plan = usePlan(); const mode = useMode(); const vol = useVolume();
  const on = shouldPlayAmbient({ mode, allowed: hasFeature(plan, 'soundscapes'), playing: pl.status === 'playing' });
  useEffect(() => { if (on) ambient.start(mode, vol); else ambient.stop(); }, [on, mode]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (on) ambient.setVolume(vol); }, [vol, on]);
  useEffect(() => () => ambient.stop(), []);
  return null;
}

/** The soundscape choice and its volume. Shown in You, and in a compact form in the full player. */
export function SoundscapeControls({ compact = false }: { compact?: boolean }) {
  const plan = usePlan(); const mode = useMode(); const vol = useVolume();
  if (!hasFeature(plan, 'soundscapes')) return <UpgradeNote>Soft rain and a calm pad under the reading are included with Plus.</UpgradeNote>;
  const label = (id: string) => (id === 'off' ? 'Off' : id === 'rain' ? 'Rain' : id === 'pad' ? 'Pad' : 'Both');
  return (
    <div className="stack">
      <div className="seg-row" role="group" aria-label="Soundscape">
        {SOUNDSCAPES.map((s) => <button key={s.id} type="button" className="chip-pill" aria-pressed={mode === s.id} aria-label={s.label} onClick={() => void setSetting('ambient', s.id)}>{label(s.id)}</button>)}
      </div>
      {mode !== 'off' && (
        <label className="field centered">Soundscape volume
          <input type="range" min={0} max={100} value={Math.round(vol * 100)} onChange={(e) => void setSetting('ambientVol', Number(e.target.value) / 100)} aria-label="Soundscape volume" />
        </label>
      )}
      {!compact && <p className="hint">Made on your device, so there is nothing to download. It plays while a book is being read.</p>}
    </div>
  );
}
