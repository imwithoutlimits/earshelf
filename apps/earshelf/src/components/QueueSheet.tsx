import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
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
const LONG_PRESS_MS = 450;
const PRESS_SLOP_PX = 10;

function QueueRow({
  it, index, total, doc, playing, left, armed, onArm, onPlay, onRemove, onRetry, onMove,
}: {
  it: { id: string; docId: string; status: string; note?: string | null };
  index: number; total: number;
  doc: { id: string; title: string; author?: string | null } | undefined;
  playing: boolean; left: string;
  /** True after a long press: a tiny X shows at the top left of this row. */
  armed: boolean; onArm: (id: string | null) => void;
  onPlay: () => void; onRemove: () => void; onRetry?: () => void;
  onMove: (delta: number) => void;
}) {
  const rowRef = useRef<HTMLLIElement>(null);
  const [dragging, setDragging] = useState(false);
  const ptr = useRef<{ x: number; y: number; reorder: boolean } | null>(null);
  const timer = useRef<number | null>(null);
  const longFired = useRef(false);

  const stopTimer = () => { if (timer.current !== null) { window.clearTimeout(timer.current); timer.current = null; } };
  useEffect(() => stopTimer, []);

  const onPointerDown = (e: ReactPointerEvent) => {
    if ((e.target as HTMLElement).closest('[data-queue-x]')) return;
    const handle = (e.target as HTMLElement).closest('[data-queue-handle]');
    ptr.current = { x: e.clientX, y: e.clientY, reorder: !!handle };
    longFired.current = false;
    if (handle) {
      try { (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); } catch { /* */ }
      return;
    }
    stopTimer();
    timer.current = window.setTimeout(() => {
      timer.current = null;
      longFired.current = true;
      onArm(it.id);
      try { navigator.vibrate?.(12); } catch { /* */ }
    }, LONG_PRESS_MS);
  };
  const onPointerMove = (e: ReactPointerEvent) => {
    const p = ptr.current;
    if (!p) return;
    const ady = e.clientY - p.y;
    if (!p.reorder) {
      // Scrolling the list or moving the finger away cancels the long press.
      if (Math.abs(e.clientX - p.x) > PRESS_SLOP_PX || Math.abs(ady) > PRESS_SLOP_PX) { stopTimer(); ptr.current = null; }
      return;
    }
    setDragging(true);
    const rowH = rowRef.current?.offsetHeight ?? 64;
    const steps = Math.round(ady / rowH);
    if (steps !== 0) {
      const target = Math.max(0, Math.min(total - 1, index + steps));
      if (target !== index) {
        onMove(target - index);
        p.y = e.clientY;
      }
    }
  };
  const onPointerEnd = () => {
    stopTimer();
    ptr.current = null;
    setDragging(false);
  };
  const onMainClick = () => {
    // The finger lifting after a long press must not also start playback.
    if (longFired.current) { longFired.current = false; return; }
    if (armed) { onArm(null); return; }
    onPlay();
  };
  const onMainKeyDown = (e: ReactKeyboardEvent) => {
    // Keyboard route to the same action as a long press.
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); onArm(it.id); }
    else if (e.key === 'Escape' && armed) { e.stopPropagation(); onArm(null); }
  };

  return (
    <li
      ref={rowRef}
      className={`queue-row${playing ? ' playing' : ''}${it.status === 'unavailable' ? ' off' : ''}${dragging ? ' is-dragging' : ''}`}
      data-no-sheet-drag
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onContextMenu={(e) => e.preventDefault()}
    >
      {armed && (
        <button
          type="button"
          className="queue-row-x"
          data-queue-x
          autoFocus
          onClick={(e) => { e.stopPropagation(); onArm(null); onRemove(); }}
          aria-label={`Remove ${doc?.title ?? 'item'} from the queue`}
          title="Remove from queue"
        >
          <X size={11} strokeWidth={3} />
        </button>
      )}
      <button type="button" className="queue-handle" data-queue-handle aria-label={`Reorder ${doc?.title ?? 'item'}`}>
        <GripVertical size={18} />
      </button>
      <button
        type="button"
        className="queue-row-main"
        disabled={it.status === 'unavailable'}
        onClick={onMainClick}
        onKeyDown={onMainKeyDown}
        aria-label={doc ? `Play ${doc.title} now. Long press to remove.` : 'Unavailable item'}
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
      {it.status === 'unavailable' && doc ? (
        <div className="queue-row-tools">
          <button type="button" className="icon-btn small" onClick={onRetry} aria-label={`Try ${doc.title} again`}><RotateCcw size={16} /></button>
        </div>
      ) : null}
    </li>
  );
}

/** The listening queue: list of what plays next. Long press a book to show a tiny X that removes it; drag the handle to reorder. */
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
  const [armedId, setArmedId] = useState<string | null>(null);
  const byId = useMemo(() => new Map(docs.map((d) => [d.id, d])), [docs]);
  const pm = useMemo(() => new Map(progress.map((p) => [p.docId, p])), [progress]);
  const items = activeItems(q);
  const done = q.items.filter((i) => i.status === 'completed' || i.status === 'skipped');
  const sum = queueSummary(q, byId, pm);
  const finished = items.length === 0 && done.length > 0;
  const build = async (replace: boolean) => { setBusy(true); try { await queueBuild({ mode, targetMin: target, wellId: mode === 'well' ? wellId : undefined, replace }); } finally { setBusy(false); } };
  const canBuild = !busy && (mode !== 'well' || !!wellId);
  // A tap anywhere else puts the X away again.
  useEffect(() => {
    if (!armedId) return;
    const away = (e: PointerEvent) => { if (!(e.target as HTMLElement | null)?.closest?.('[data-queue-x]')) setArmedId(null); };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, [armedId]);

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
                  armed={armedId === it.id}
                  onArm={setArmedId}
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
