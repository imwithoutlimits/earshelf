import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeft, ArrowRight, Play, RotateCcw, Trash2, Undo2, X } from 'lucide-react';
import { activeItems, queueSummary, type SmartMode } from '@wells/core';
import { db } from '../db';
import { formatDuration, usePlayer } from '../hooks';
import { queueBuild, queueClear, queueMove, queueRemove, queueRestore, queueRetry, queueStart, useQueue } from '../queue';
import { ConfirmSheet } from './WellSheets';
import { DocCover } from './DocCover';
import { Sheet } from './Sheet';
import { Select } from '@wells/ui';
const MODES: Array<{ id: SmartMode; label: string; hint: string }> = [
  { id: 'mix', label: 'Pick for me', hint: 'Unfinished first, then new' },
  { id: 'continue', label: 'Continue', hint: 'Things you started' },
  { id: 'new', label: 'Something new', hint: 'Not started yet' },
  { id: 'well', label: 'From a well', hint: 'In the well’s order' },
];
const TARGETS: Array<{ min?: number; label: string }> = [{ label: 'Any' }, { min: 10, label: '10 min' }, { min: 20, label: '20 min' }, { min: 30, label: '30 min' }, { min: 45, label: '45 min' }, { min: 60, label: '60 min' }];

/** The listening queue: what plays next, in order, and a way to build one. Nothing here reorders by itself. */
export function QueueSheet({ onClose }: { onClose: () => void }) {
  const q = useQueue();
  const playback = usePlayer();
  const docs = useLiveQuery(() => db.docs.filter((doc) => !doc.ephemeral).toArray(), [], []);
  const progress = useLiveQuery(() => db.progress.toArray(), [], []);
  const wells = useLiveQuery(() => db.wells.filter((w) => w.kind !== 'smart').toArray(), [], []);
  const [mode, setMode] = useState<SmartMode>('mix');
  const [target, setTarget] = useState<number | undefined>(undefined);
  const [wellId, setWellId] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const byId = useMemo(() => new Map(docs.map((d) => [d.id, d])), [docs]);
  const pm = useMemo(() => new Map(progress.map((p) => [p.docId, p])), [progress]);
  const items = activeItems(q);
  const done = q.items.filter((i) => i.status === 'completed' || i.status === 'skipped');
  const sum = queueSummary(q, byId, pm);
  const finished = items.length === 0 && done.length > 0;
  const build = async (replace: boolean) => { setBusy(true); try { await queueBuild({ mode, targetMin: target, wellId: mode === 'well' ? wellId : undefined, replace }); } finally { setBusy(false); } };
  const canBuild = !busy && (mode !== 'well' || !!wellId);

  return (
    <Sheet onClose={onClose} label="Listening queue" className="queue-sheet">
      <header className="sheet-head"><h2>Listening queue</h2><button className="icon-btn" onClick={onClose} aria-label="Close"><X size={22} /></button></header>

      {items.length > 0 && (
        <>
          <p className="hint" role="status">{sum.count} {sum.count === 1 ? 'book' : 'books'} · about {formatDuration(sum.minutes * 60)}</p>
          <ol className="queue-grid" aria-label="Books in your listening queue">
            {items.map((it, k) => {
              const d = byId.get(it.docId);
              const playing = it.id === q.currentId && playback.documentId === it.docId && (playback.status === 'playing' || playback.status === 'loading');
              const pr = pm.get(it.docId);
              const left = d ? formatDuration(d.durationMin * 60 * (1 - (pr?.completed ? 1 : pr?.total ? pr.index / Math.max(1, pr.total - 1) : 0))) : '';
              return (
                <li key={it.id} className={playing ? 'queue-tile playing' : it.status === 'unavailable' ? 'queue-tile off' : 'queue-tile'}>
                  <button className="queue-tile-main" disabled={it.status === 'unavailable'} onClick={() => { void queueStart(it.id); onClose(); }} aria-label={d ? `Play ${d.title} now` : 'Unavailable item'}>
                    <span className="queue-tile-art">
                      {d ? <DocCover doc={d} /> : <span className="cover" aria-hidden />}
                      <span className="queue-num" aria-hidden>{k + 1}</span>
                      {playing && <span className="queue-badge">Playing</span>}
                    </span>
                    <span className="queue-tile-title">{d?.title ?? 'Removed document'}</span>
                    <span className="queue-tile-sub">{it.status === 'unavailable' ? it.note ?? 'Not available' : left ? `${left} left` : ''}</span>
                  </button>
                  <span className="queue-tile-tools">
                    <button className="icon-btn small" disabled={k === 0} onClick={() => void queueMove(it.id, -1)} aria-label={`Move ${d?.title ?? 'item'} earlier`}><ArrowLeft size={16} /></button>
                    {it.status === 'unavailable' && d ? <button className="icon-btn small" onClick={() => void queueRetry(it.id)} aria-label={`Try ${d.title} again`}><RotateCcw size={16} /></button> : null}
                    <button className="icon-btn small" onClick={() => void queueRemove(it.id)} aria-label={`Remove ${d?.title ?? 'item'} from the queue`}><X size={16} /></button>
                    <button className="icon-btn small" disabled={k === items.length - 1} onClick={() => void queueMove(it.id, 1)} aria-label={`Move ${d?.title ?? 'item'} later`}><ArrowRight size={16} /></button>
                  </span>
                </li>
              );
            })}
          </ol>
          <button className="btn primary wide" onClick={() => { void queueStart(); onClose(); }}><Play size={18} fill="currentColor" aria-hidden /> {q.currentId ? 'Continue the queue' : 'Play the queue'}</button>
          <div className="row-end"><button className="btn" onClick={() => setConfirmClear(true)}><Trash2 size={16} aria-hidden /> Clear queue</button></div>
        </>
      )}

      {finished && <div className="card"><p><strong>Your queue is finished.</strong> {done.length} {done.length === 1 ? 'item' : 'items'} played.</p><p className="hint">Build another one below, or add things from your library.</p></div>}
      {items.length === 0 && !finished && <p className="hint">Nothing is queued. Add a book from its menu (the three dots), or let Earshelf suggest some below.</p>}
      {items.length === 0 && q.previous?.items.length ? <button className="btn" onClick={() => void queueRestore()}><Undo2 size={16} aria-hidden /> Put back the queue I cleared</button> : null}

      <h3 className="sub">Build me a queue</h3>
      <div className="stack">
        <div className="seg-row fit" role="group" aria-label="What to include">
          {MODES.map((m) => <button key={m.id} className="chip-pill" aria-pressed={mode === m.id} title={m.hint} onClick={() => setMode(m.id)}>{m.label}</button>)}
        </div>
        {mode === 'well' && (
          <label className="field">Which well
            <Select value={wellId} onChange={(e) => setWellId(e.target.value)}><option value="">Choose a well…</option>{wells.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select>
          </label>
        )}
        <div className="seg-row fit" role="group" aria-label="How long">
          {TARGETS.map((t) => <button key={t.label} className="chip-pill" aria-pressed={target === t.min} aria-label={t.min ? `${t.min} minutes` : 'Any length'} onClick={() => setTarget(t.min)}>{t.label}</button>)}
        </div>
        <p className="hint">{MODES.find((m) => m.id === mode)?.hint}. Your own order is never changed unless you choose Replace.</p>
        <div className="row-center">
          {items.length > 0 && <button className="btn" disabled={!canBuild} onClick={() => void build(false)}>Add to my queue</button>}
          <button className="btn primary" disabled={!canBuild} onClick={() => void build(true)}>{items.length > 0 ? 'Replace my queue' : 'Build queue'}</button>
        </div>
      </div>

      {confirmClear && <ConfirmSheet title="Clear the queue?" body="The documents stay in your library. You can put the queue back right after." action="Clear" onClose={() => setConfirmClear(false)} onYes={() => { void queueClear(); setConfirmClear(false); }} />}
    </Sheet>
  );
}
