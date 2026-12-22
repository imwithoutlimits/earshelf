import { useState } from 'react';
import { Sheet } from '@wells/ui';
import { player, unlockAudio, usePlayer } from '../audio';
import { PauseGlyph, PlayGlyph } from '../ui';
import { useNav } from '../nav';
import type { WellView } from '../data';
import { queueFor } from './home';

/** Full-screen view: what is playing now, then the other playlists. */
export function PlaylistSheet({ wells, startId, onClose }: { wells: WellView[]; startId: string; onClose: () => void }) {
  const nav = useNav(); const p = usePlayer(); const it = p.queue[p.index];
  const [picked, setPicked] = useState(startId);
  const currentId = it?.wellId ?? picked;
  const current = wells.find((w) => w.id === currentId);
  const play = async (w: WellView) => {
    setPicked(w.id); unlockAudio();
    try { const q = await queueFor(w); if (q.length) player.play(q); else nav.toast('This Scripture is not available yet.'); }
    catch { nav.toast('Could not load the passages. Check your connection.'); }
  };
  const selected = wells.find((w) => w.id === picked);
  return (
    <Sheet label="Now playing" className="full-sheet" onClose={onClose}>
      <div className="label">{it ? 'Now playing' : 'Ready to play'}</div>
      <h2>{it ? it.title : selected?.name}</h2>
      {it && <><p className="sm mut">{it.wellName}</p><p className="read">{it.text}</p></>}
      <button className="btn primary big" onClick={() => { if (it && it.wellId === picked) player.toggle(); else if (selected) void play(selected); }}>
        {p.playing && it?.wellId === picked ? <><PauseGlyph />Pause</> : <><PlayGlyph />Play {selected?.name}</>}
      </button>
      <div className="label" style={{ margin: '22px 0 4px' }}>Your other playlists</div>
      {wells.filter((w) => w.id !== current?.id).map((w) => (
        <button key={w.id} className="item" style={{ width: '100%', textAlign: 'left' }} onClick={() => void play(w)}>
          <span className="grow"><span className="well-name" style={{ display: 'block' }}>{w.name}</span><span className="sm mut">{w.items.length} passages · {w.minutes} min</span></span><PlayGlyph />
        </button>
      ))}
      <button className="btn" onClick={() => { onClose(); nav.go({ t: 'well', id: currentId }); }}>Open this well</button>
    </Sheet>
  );
}
