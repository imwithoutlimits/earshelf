import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Sheet, sharedTransitionName } from '@wells/ui';
import { player, usePlayer, SPEEDS, type QItem } from '../audio';
import { Icon, PauseGlyph, PlayGlyph, fmt } from '../ui';
import { LiveWave } from '../livewave';
import { useNav } from '../nav';
import { useTranslation } from '../tr';
import { db, getSetting } from '../db';
import { uid } from '@wells/offline';
import { award } from '../activity';
import { AmbientControls } from './ambient';

/** True only once `flag` has stayed on for `ms`. A voice that is ready in a moment never shows a "getting ready" message at all. */
function useAfter(flag: boolean, ms: number): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => { if (!flag) { setOn(false); return; } const t = setTimeout(() => setOn(true), ms); return () => clearTimeout(t); }, [flag, ms]);
  return on;
}

export function MiniPlayer({ onOpen }: { onOpen: () => void }) {
  const p = usePlayer(); const it = p.queue[p.index]; const slow = useAfter(p.loading, 1200);
  const [readyPulse, setReadyPulse] = useState(false);
  useEffect(() => {
    if (!it || !p.playing || pulsedPassages.has(it.key)) return;
    if (pulsedPassages.size >= 256) pulsedPassages.clear();
    pulsedPassages.add(it.key); setReadyPulse(true);
    const timer = window.setTimeout(() => setReadyPulse(false), 950);
    return () => window.clearTimeout(timer);
  }, [it?.key, p.playing]);
  if (!it) return null;
  return (
    <div className={`mini wells-player-rise${readyPulse ? ' wells-accent-pulse' : ''}${p.loading ? ' is-preparing' : ''}${p.playing ? ' is-speaking' : ''}`}><button className="play" aria-label={p.playing ? 'Pause' : 'Play'} onClick={() => player.toggle()}>{p.playing ? <PauseGlyph /> : <PlayGlyph />}</button>
      <button className="grow" style={{ all: 'unset', cursor: 'pointer', flex: 1, minWidth: 0 }} onClick={(e) => { const title = e.currentTarget.querySelector('.b') as HTMLElement | null; if (title) title.style.viewTransitionName = sharedTransitionName('player-title', it.key); onOpen(); }} aria-label="Open player"><div className="b" style={{ fontSize: 15 }}>{it.title}</div><div className="sm mut">{slow ? 'Getting the voice ready…' : <>{it.wellName ? `${it.wellName} · ` : ''}{(p.queue[0]?.index ?? 0) + p.index + 1} of {(p.queue[0]?.index ?? 0) + p.queue.length}</>}</div></button></div>
  );
}

const pulsedPassages = new Set<string>();

type QueueWellGroup = { id: string; name: string; items: QItem[] };
function queueWellGroups(queue: QItem[]): QueueWellGroup[] {
  const groups = new Map<string, QueueWellGroup>();
  for (const item of queue) {
    const id = item.wellId ? `well:${item.wellId}` : `passage:${item.key}`;
    let group = groups.get(id);
    if (!group) {
      group = { id, name: item.wellName || item.title, items: [] };
      groups.set(id, group);
    }
    group.items.push(item);
  }
  return [...groups.values()];
}


const SLEEP_OPTIONS: Array<[string, number | null]> = [['Off', null], ['5 minutes', 5], ['10 minutes', 10], ['15 minutes', 15], ['30 minutes', 30], ['45 minutes', 45], ['60 minutes', 60]];

/** Stops the reading after the chosen time. The moon is lit and counts down while it is on. */
function SleepSheet({ onClose, current }: { onClose: () => void; current: number | null }) {
  const left = current ? Math.max(1, Math.ceil((current - Date.now()) / 60_000)) : null;
  return (
    <Sheet label="Sleep timer" onClose={onClose}>
      <h2>Sleep timer</h2>
      <p className="mut">{left ? `Stops in about ${left} minute${left === 1 ? '' : 's'}.` : 'The reading stops by itself after the time you choose.'}</p>
      <div>{SLEEP_OPTIONS.map(([label, min]) => <button key={label} type="button" className="opt" aria-pressed={min === null ? !current : false} onClick={() => { player.setSleep(min); onClose(); }}>{label}</button>)}</div>
    </Sheet>
  );
}

export function PlayerView() {
  const tr = useTranslation(); const nav = useNav(); const p = usePlayer(); const it = p.queue[p.index];
  const [readyPulse, setReadyPulse] = useState(false);
  const [draggingQueueGroup, setDraggingQueueGroup] = useState<string | null>(null);
  const [dragOverQueueGroup, setDragOverQueueGroup] = useState<string | null>(null);
  useEffect(() => {
    if (!it || !p.playing || pulsedPassages.has(it.key)) return;
    if (pulsedPassages.size >= 256) pulsedPassages.clear();
    pulsedPassages.add(it.key); setReadyPulse(true);
    const timer = window.setTimeout(() => setReadyPulse(false), 950);
    return () => window.clearTimeout(timer);
  }, [it?.key, p.playing]);
  // Dragging the grip reorders complete Wells in the listening playlist. Pointer events support mouse and touch.
  useEffect(() => {
    if (!draggingQueueGroup) return;
    const move = (event: PointerEvent) => {
      const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-queue-well]');
      setDragOverQueueGroup(target?.dataset.queueWell ?? null);
    };
    const finish = (event: PointerEvent) => {
      const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-queue-well]');
      const targetId = target?.dataset.queueWell;
      if (targetId && targetId !== draggingQueueGroup) player.moveWellGroup(draggingQueueGroup, targetId);
      setDraggingQueueGroup(null); setDragOverQueueGroup(null);
    };
    const cancel = () => { setDraggingQueueGroup(null); setDragOverQueueGroup(null); };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', finish, true);
    window.addEventListener('pointercancel', cancel, true);
    return () => {
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', finish, true);
      window.removeEventListener('pointercancel', cancel, true);
    };
  }, [draggingQueueGroup]);
  const queueGroups = queueWellGroups(p.queue.slice(p.index));
  const marked = useLiveQuery(() => (it ? db.bookmarks.where('ref').equals(it.key).count() : Promise.resolve(0)), [it?.key], 0);
  const [sleepOpen, setSleepOpen] = useState(false); const mark = useRef<HTMLElement>(null); const slow = useAfter(p.loading, 1200);
  const cut = p.charPos;
  useEffect(() => { if (p.playing) mark.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, [cut, p.playing]);
  // The beat after a passage. When "After the passage" is Reflection: the passage softens, a reflection field rises and takes focus, and the
  // queue waits for the person (it never carries on over what they are writing). Choosing Continue, or saving, carries on.
  const afterPref = useLiveQuery(() => getSetting<string>('after', 'scripture'), [], 'reflect');
  const seenEnd = useRef(p.ended);
  const field = useRef<HTMLTextAreaElement>(null);
  const [reflecting, setReflecting] = useState<{ key: string; last: boolean } | null>(null);
  const [draft, setDraft] = useState('');
  useEffect(() => {
    if (p.ended === seenEnd.current) return; // only a passage that ends while this screen is open
    seenEnd.current = p.ended;
    const done = p.queue[p.index];
    if (afterPref !== 'reflect' || p.repeat !== 'off' || !done) return;
    player.pause(); // hold the queue at the end of this passage
    setDraft(''); setReflecting({ key: done.key, last: p.index >= p.queue.length - 1 });
  }, [p.ended]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!reflecting) return;
    const id = requestAnimationFrame(() => { field.current?.focus({ preventScroll: true }); field.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); });
    return () => cancelAnimationFrame(id);
  }, [reflecting?.key]); // eslint-disable-line react-hooks/exhaustive-deps
  const finishBeat = () => { setReflecting(null); setDraft(''); player.continueAfterBeat(); };
  const saveReflection = async () => {
    const body = draft.trim();
    if (!body || !reflecting) return;
    const now = Date.now();
    await db.notes.add({ id: uid(), ref: reflecting.key, body, createdAt: now, updatedAt: now });
    await award('write_note', reflecting.key);
    nav.toast('Reflection saved');
    finishBeat();
  };
  if (!it) return <div className="screen"><button className="icon-btn plain" aria-label="Close player" onClick={nav.back}><Icon n="down" s={28} /></button><p className="mut">Nothing is playing. Choose a well or a passage to listen.</p></div>;
  const after = it.text.slice(cut); const m = /^(\s*)(\S+)/.exec(after); const word = m?.[2] ?? ''; const before = it.text.slice(0, cut) + (m?.[1] ?? ''); const rest = after.slice((m?.[0] ?? '').length); const off = p.queue[0]?.index ?? 0;
  const sleepLeft = p.sleepAt ? Math.max(1, Math.ceil((p.sleepAt - Date.now()) / 60_000)) : null;
  const passageEnded = !p.playing && p.elapsed > 0 && p.progress >= 1 && p.repeat === 'off';
  const toggleMark = async () => { if (marked) await db.bookmarks.where('ref').equals(it.key).delete(); else { await db.bookmarks.add({ id: uid(), ref: it.key, createdAt: Date.now() }); await award('save_passage', it.key); } };
  const repeatLabel = p.repeat === 'off' ? 'Repeat' : p.repeat === 'all' ? 'Repeat all' : 'Repeat one';
  const controls: Array<{ key: string; glyph: ReactNode; label: string; aria: string; on: boolean; f: () => void }> = [
    { key: 'speed', glyph: `${+p.rate.toFixed(2)}×`, label: 'Speed', aria: `Speed ${+p.rate.toFixed(2)} times. Change`, on: false, f: () => { const next = SPEEDS.find((r) => r > p.rate + 0.001); player.setRate(next ?? SPEEDS[0]); } },
    { key: 'sleep', glyph: <Icon n="moon" fill={!!p.sleepAt} />, label: sleepLeft ? `${sleepLeft} min` : 'Sleep', aria: p.sleepAt ? `Sleep timer on, about ${sleepLeft} minutes left` : 'Sleep timer', on: !!p.sleepAt, f: () => setSleepOpen(true) },
    { key: 'repeat', glyph: <Icon n={p.repeat === 'one' ? 'repeat1' : 'repeat'} />, label: repeatLabel, aria: p.repeat === 'off' ? 'Repeat is off' : p.repeat === 'all' ? 'Repeating the whole well' : 'Repeating this passage', on: p.repeat !== 'off', f: () => player.setMode({ repeat: p.repeat === 'off' ? 'all' : p.repeat === 'all' ? 'one' : 'off' }) },
    { key: 'mark', glyph: <Icon n="mark" fill={!!marked} />, label: 'Bookmark', aria: marked ? 'Remove bookmark' : 'Bookmark this passage', on: !!marked, f: () => void toggleMark() },
    { key: 'note', glyph: <Icon n="note" />, label: 'Note', aria: 'Write a note', on: false, f: () => nav.go({ t: 'passage', key: it.key }) },
  ];
  return (
    <div className="screen stack" style={{ height: '100%' }}>
      <div className="row between"><button className="icon-btn plain" aria-label="Close player" onClick={nav.back} style={{ marginLeft: -10 }}><Icon n="down" s={28} /></button><div style={{ textAlign: 'center' }}><div className="label" style={{ fontSize: 12 }}>Playing from</div><div className="b" style={{ fontSize: 15 }}>{it.wellName ?? 'Single passage'}</div></div><div style={{ width: 34 }} /></div>
      <div><div className="serif" style={{ fontSize: 34, fontWeight: 500, lineHeight: 1.1, viewTransitionName: sharedTransitionName('player-title', it.key) }}>{it.title}</div><div className="sm mut wells-tabular" style={{ marginTop: 4 }}>{tr.name} · passage {off + p.index + 1} of {off + p.queue.length}{p.engine === 'natural' && !p.loading ? ' · natural voice' : ''}{p.silence ? ' · scripture, then silence' : ''}</div></div>
      <div role="slider" aria-label="Playback position" aria-valuemin={0} aria-valuemax={Math.round(p.total)} aria-valuenow={Math.round(p.elapsed)} style={{ marginTop: 6 }}><LiveWave text={it.text} /></div>
      <div className="row between sm mut wells-tabular" style={{ marginTop: -6 }}><span>{fmt(p.elapsed)}</span><span>{slow ? 'Getting the voice ready…' : p.waiting ? 'Silence…' : `−${fmt(Math.max(0, p.total - p.elapsed))}`}</span></div>
      <p className={`read${reflecting ? ' wells-passage-done' : ''}`} style={{ margin: '4px 0 0' }} aria-live="off"><span className="said">{before}</span>{word && <mark ref={mark}>{word}</mark>}<span className="mut">{rest}</span></p>
      {reflecting && (
        <section className="tapestry-beat wells-rise-in" aria-labelledby="beat-label">
          <label id="beat-label" className="label" htmlFor="beat-field">Your reflection</label>
          <textarea id="beat-field" ref={field} className="ta" rows={4} placeholder="What would you like to carry from this passage?" value={draft} onChange={(e) => setDraft(e.target.value)} />
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <button className="btn primary" disabled={!draft.trim()} onClick={() => void saveReflection()}>{reflecting.last ? 'Save' : 'Save and continue'}</button>
            <button className="btn" onClick={finishBeat}>{reflecting.last ? 'Done' : 'Continue'}</button>
          </div>
        </section>
      )}
      {p.note && <p className="sm mut" role="status">{p.note}</p>}
      {p.voiceless && <p className="sm mut" role="status">No voice is available in this browser, so the page follows along silently. On a phone or a desktop browser with voices installed it will read aloud.</p>}
      <div className="row between" style={{ marginTop: 'auto' }}>
        <button className="icon-btn plain" aria-label="Replay sentence" onClick={() => player.replaySentence()}><Icon n="replay" s={28} /></button>
        <button className="icon-btn plain" aria-label="Back 15 seconds" onClick={() => player.skip(-15)}><Icon n="back" s={28} /></button>
        <button className={`play lg${readyPulse ? ' wells-accent-pulse' : ''}`} aria-label={p.playing ? 'Pause' : 'Play'} onClick={() => player.toggle()}>{p.playing ? <PauseGlyph s={30} /> : <PlayGlyph s={30} />}</button>
        <button className="icon-btn plain" aria-label="Forward 30 seconds" onClick={() => player.skip(30)}><Icon n="fwd" s={28} /></button>
        <button className="icon-btn plain" aria-label="Next passage" onClick={() => player.next()}><Icon n="next" s={28} /></button>
      </div>
      <div className="row hair" style={{ paddingTop: 10 }}>
        {controls.map((b) => <button key={b.key} className="grow ctl" aria-pressed={b.on} aria-label={b.aria} onClick={b.f}><span className="g wells-tabular">{b.glyph}</span>{b.label}</button>)}
      </div>
      {passageEnded && !reflecting && <button className="btn primary" onClick={() => nav.go({ t: 'passage', key: it.key, reflectOnOpen: true })}>Reflect on this passage</button>}
      <section className="sec" aria-label="Listening queue" style={{ marginTop: 18, paddingTop: 12 }}>
        <div className="row between" style={{ marginBottom: 6 }}>
          <span className="b">Listening queue</span>
          <span className="sm mut">{queueGroups.length} {queueGroups.length === 1 ? 'Well' : 'Wells'}</span>
        </div>
        {queueGroups.map((group) => {
          const active = group.items.some((item) => item === it);
          const currentPassage = active ? it.title : group.items[0]?.title;
          return (
            <div key={group.id} data-queue-well={group.id} className="item" style={{
              alignItems: 'center',
              outline: dragOverQueueGroup === group.id ? '2px solid var(--acc)' : draggingQueueGroup === group.id ? '2px dashed var(--acc)' : active ? '1px solid var(--line)' : 'none',
              opacity: draggingQueueGroup === group.id ? 0.65 : 1,
            }}>
              <span className="no" aria-hidden>{active ? <Icon n="volume" s={18} /> : <Icon n="book" s={18} />}</span>
              <span className="grow" style={{ minWidth: 0 }}>
                <span className="well-name" style={{ display: 'block' }}>{group.name}</span>
                <span className="sm mut" style={{ display: 'block' }}>
                  {active ? `Now playing · ${currentPassage}` : currentPassage}
                  {group.items.length > 1 ? ` · ${group.items.length} passages` : ''}
                </span>
              </span>
              <button
                className="icon-btn plain"
                aria-label={active ? `${group.name} is currently playing` : `Drag to reorder ${group.name} in the listening queue`}
                title={active ? "The currently playing Well stays in place" : "Drag to reorder"}
                disabled={active}
                onPointerDown={(event) => {
                  if (active || event.button !== 0) return;
                  event.preventDefault();
                  event.stopPropagation();
                  setDraggingQueueGroup(group.id);
                  setDragOverQueueGroup(group.id);
                }}
                style={{ touchAction: 'none', cursor: active ? 'default' : 'grab', opacity: active ? 0.3 : draggingQueueGroup === group.id ? 1 : 0.7, flex: 'none' }}
              ><Icon n="grip-vertical" s={22} /></button>
              {!active && <button className="icon-btn plain" aria-label={`Remove ${group.name} from listening queue`} title="Remove from queue" onClick={() => player.removeWellGroup(group.id)} style={{ flex: 'none', opacity: 0.62 }}><Icon n="trash" s={18} /></button>}
            </div>
          );
        })}
      </section>
      <AmbientControls />
      {sleepOpen && <SleepSheet current={p.sleepAt} onClose={() => setSleepOpen(false)} />}
    </div>
  );
}
