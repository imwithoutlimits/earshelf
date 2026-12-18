import { useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { GripVertical, Play, RotateCcw, Trash2, Undo2, WandSparkles, X } from 'lucide-react';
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
const SWIPE_DELETE_PX = 88;

function QueueRow({
  it, index, total, doc, playing, left, onPlay, onRemove, onRetry, onMove,
}: {
  it: { id: string; docId: string; status: string; note?: string | null };
  index: number; total: number;
  doc: { id: string; title: string; author?: string | null } | undefined;
  playing: boolean; left: string;
  onPlay: () => void; onRemove: () => void; onRetry?: () => void;
  onMove: (delta: number) => void;
}) {
  const rowRef = useRef<HTMLLIElement>(null);
  const [dx, setDx] = useState(0);
  const [dragging, setDragging] = useState(false);
  const ptr = useRef<{ x: number; y: number; mode: 'none' | 'swipe' | 'reorder'; startIndex: number } | null>(null);

  const onPointerDown = (e: ReactPointerEvent) => {
    const handle = (e.target as HTMLElement).closest('[data-queue-handle]');
    ptr.current = { x: e.clientX, y: e.clientY, mode: handle ? 'reorder' : 'none', startIndex: index };
    try { (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); } catch { /* */ }
  };
  const onPointerMove = (e: ReactPointerEvent) => {
    if (!ptr.current) return;
    const adx = e.clientX - ptr.current.x;
    const ady = e.clientY - ptr.current.y;
    if (ptr.current.mode === 'none') {
      if (Math.abs(adx) > 12 && Math.abs(adx) > Math.abs(ady)) ptr.current.mode = 'swipe';
      else if (Math.abs(ady) > 12) { ptr.current = null; return; }
      else return;
    }
    if (ptr.current.mode === 'swipe') {
      setDragging(true);
      setDx(Math.min(0, adx));
    } else if (ptr.current.mode === 'reorder') {
      setDragging(true);
      const rowH = rowRef.current?.offsetHeight ?? 64;
      const steps = Math.round(ady / rowH);
      if (steps !== 0) {
        const target = Math.max(0, Math.min(total - 1, index + steps));
        if (target !== index) {
          onMove(target - index);
          ptr.current.y = e.clientY;
          ptr.current.startIndex = target;
        }
      }
    }
  };
  const onPointerUp = () => {
    if (ptr.current?.mode === 'swipe' && dx <= -SWIPE_DELETE_PX) onRemove();
    ptr.current = null;
    setDx(0);
    setDragging(false);
  };

  return (
    <li
      ref={rowRef}
      className={`queue-row${playing ? ' playing' : ''}${it.status === 'unavailable' ? ' off' : ''}${dragging ? ' is-dragging' : ''}`}
      data-no-sheet-drag
      style={dx ? { transform: `translateX(${dx}px)` } : undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      <div className="queue-row-delete" aria-hidden><Trash2 size={18} /></div>
      <button type="button" className="queue-handle" data-queue-handle aria-label={`Reorder ${doc?.title ?? 'item'}`}>
        <GripVertical size={18} />
      </button>
      <button
        type="button"
        className="queue-row-main"
        disabled={it.status === 'unavailable'}
        onClick={onPlay}
        aria-label={doc ? `Play ${doc.title} now` : 'Unavailable item'}
      >
        <span className="queue-row-art">{doc ? <DocCover doc={doc as never} /> : <span className="cover" aria-hidden />}</span>
        <span className="queue-row-text">
          <span className="queue-row-title">{doc?.title ?? 'Removed document'}</span>
          <span className="queue-row-sub">
            {playing ? 'Playing now' : it.status === 'unavailable' ? (it.note ?? 'Not available') : left ? `${left} left` : `Position ${index + 1}`}
          </span>
        </span>
        <span className="queue-row-num" aria-hidden>{index + 1}</span>
      </button>
      <div className="queue-row-tools">
        {it.status === 'unavailable' && doc ? (
          <button type="button" className="icon-btn small" onClick={onRetry} aria-label={`Try ${doc.title} again`}><RotateCcw size={16} /></button>
        ) : null}
        <button type="button" className="icon-btn small" onClick={onRemove} aria-label={`Remove ${doc?.title ?? 'item'} from the queue`} title="Remove from queue"><Trash2 size={15} /></button>
      </div>
    </li>
  );
}

/** The listening queue: list of what plays next, swipe to remove, drag handle to reorder. */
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
  const [showBuilder, setShowBuilder] = useState(false);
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
          <ol className="queue-list" aria-label="Books in your listening queue">
            {items.map((it, k) => {
              const d = byId.get(it.docId);
              const playing = it.id === q.currentId && playback.documentId === it.docId && (playback.status === 'playing' || playback.status === 'loading');
              const pr = pm.get(it.docId);
              const left = d ? formatDuration(d.durationMin * 60 * (1 - (pr?.completed ? 1 : pr?.total ? pr.index / Math.max(1, pr.total - 1) : 0))) : '';
              return (
                <QueueRow
                  key={it.id}
                  it={it}
                  index={k}
                  total={items.length}
                  doc={d}
                  playing={playing}
                  left={left}
                  onPlay={() => { void queueStart(it.id); onClose(); }}
                  onRemove={() => void queueRemove(it.id)}
                  onRetry={d ? () => void queueRetry(it.id) : undefined}
                  onMove={(delta) => {
                    const step = delta > 0 ? 1 : -1;
                    const times = Math.abs(delta);
                    void (async () => { for (let i = 0; i < times; i++) await queueMove(it.id, step); })();
                  }}
                />
              );
            })}
          </ol>
          <div className="row-center" role="group" aria-label="Queue actions" style={{ gap: 12, marginTop: 10 }}>
            <button type="button" className="icon-btn small" title={q.currentId ? 'Continue the queue' : 'Play the queue'} aria-label={q.currentId ? 'Continue the queue' : 'Play the queue'} onClick={() => { void queueStart(); onClose(); }}><Play size={18} fill="currentColor" /></button>
            <button type="button" className="icon-btn small" title="Build a queue from the selected options" aria-label="Build a queue from the selected options" aria-expanded={showBuilder} onClick={() => setShowBuilder((value) => !value)}><WandSparkles size={18} /></button>
            <button type="button" className="icon-btn small" title="Clear queue" aria-label="Clear queue" onClick={() => setConfirmClear(true)}><Trash2 size={18} /></button>
          </div>
        </>
      )}

      {finished && <div className="card"><p><strong>Your queue is finished.</strong> {done.length} {done.length === 1 ? 'item' : 'items'} played.</p><p className="hint">Build another one below, or add things from your library.</p></div>}
      {items.length === 0 && !finished && <p className="hint">Nothing is queued. Add a book from its menu (the three dots), or let Earshelf suggest some below.</p>}
      {items.length === 0 && q.previous?.items.length ? <button className="btn" onClick={() => void queueRestore()}><Undo2 size={16} aria-hidden /> Put back the queue I cleared</button> : null}

      {items.length === 0 && <div className="row-end"><button type="button" className="icon-btn small" title="Build a queue" aria-label="Show queue builder" aria-expanded={showBuilder} onClick={() => setShowBuilder((value) => !value)}><WandSparkles size={18} /></button></div>}
      {showBuilder && <section className="queue-builder-inline" aria-label="Build a queue"><div className="queue-builder-controls"><label><span className="sr-only">Queue type</span><Select value={mode} onChange={(e) => setMode(e.target.value as SmartMode)}><option value="mix">Pick for me</option><option value="continue">Continue</option><option value="new">Something new</option><option value="well">From a well</option></Select></label><label><span className="sr-only">Duration</span><Select value={target === undefined ? "" : String(target)} onChange={(e) => setTarget(e.target.value ? Number(e.target.value) : undefined)}><option value="">Any length</option>{TARGETS.filter((t) => t.min !== undefined).map((t) => <option key={t.min} value={String(t.min)}>{t.label}</option>)}</Select></label>{mode === "well" && <label><span className="sr-only">Choose a well</span><Select value={wellId} onChange={(e) => setWellId(e.target.value)}><option value="">Choose a well…</option>{wells.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select></label>}<button type="button" className="icon-btn small" title="Replace queue" aria-label="Replace queue" disabled={!canBuild} onClick={() => { void build(true); setShowBuilder(false); }}><WandSparkles size={18} /></button>{items.length > 0 && <button type="button" className="icon-btn small" title="Add to queue" aria-label="Add to queue" disabled={!canBuild} onClick={() => { void build(false); setShowBuilder(false); }}>＋</button>}</div></section>}

      {confirmClear && (
        <ConfirmSheet
          title="Clear the queue?"
          body="This removes every book still waiting. Books you already finished stay in your history."
          action="Clear queue"
          onClose={() => setConfirmClear(false)}
          onYes={() => { void queueClear(); setConfirmClear(false); }}
        />
      )}
    </Sheet>
  );
}
