import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowDown, ArrowUp, ListMusic, Play, Sparkles, X } from 'lucide-react';
import { DURATION_TARGETS } from '@wells/core';
import { db } from '../db';
import { formatDuration, player } from '../hooks';
import { buildSmart, clearFinishedItems, clearTheQueue, closeQueueSheet, dropQueueBackup, moveQueueItem, playQueueItem, removeQueueItem, restoreQueueBackup, skipCurrent, startQueue, useQueueSheetOpen, useQueueView } from '../queueStore';
import { Sheet } from './Sheet';

/** Mounted once in the app; opens from the Home card, the full player, or anywhere that calls openQueueSheet(). */
export function QueueSheetHost() {
  const open = useQueueSheetOpen();
  return open ? <QueueSheet onClose={closeQueueSheet} /> : null;
}

const STATUS_WORDS: Record<string, string> = { completed: 'Done', skipped: 'Skipped', unavailable: 'Not on this device' };

function QueueSheet({ onClose }: { onClose: () => void }) {
  const v = useQueueView();
  const wells = useLiveQuery(() => db.wells.toArray(), [], []);
  const [target, setTarget] = useState<number | undefined>(undefined);
  const [wellId, setWellId] = useState('');
  const [askReplace, setAskReplace] = useState(false);
  const [askClear, setAskClear] = useState(false);
  const [result, setResult] = useState('');
  const { summary, rows } = v;

  const build = async () => {
    const r = await buildSmart({ durationTargetMin: target, wellId: wellId || undefined });
    setAskReplace(false);
    setResult(r.count === 0 ? 'Nothing unfinished matched. Try a different time or well.' : r.overTarget ? `Nothing fits that time, so this is the shortest first pick: about ${r.totalMin} min.` : `Queued ${r.count} ${r.count === 1 ? 'item' : 'items'}, about ${r.totalMin} min.`);
  };

  return (
    <Sheet onClose={onClose} label="Listening queue" className="queue-sheet">
      <header className="sheet-head"><h2>Listening queue</h2><button className="icon-btn" onClick={onClose} aria-label="Close"><X size={22} /></button></header>

      {v.hasBackup && (
        <div className="queue-note" role="status">
          <p>Your queue was changed on another device, so this device now shows that one. Want the previous list back?</p>
          <div className="row-end"><button className="btn small" onClick={() => void dropQueueBackup()}>Keep this one</button><button className="btn small primary" onClick={() => void restoreQueueBackup()}>Restore previous</button></div>
        </div>
      )}

      {summary.total === 0 ? (
        <p className="hint">Nothing is queued yet. Use “Add to queue” on a document’s options, or let earshelf pick for you below.</p>
      ) : (
        <>
          <p className="queue-summary" aria-live="polite">
            {summary.allDone ? 'You have been through everything in your queue.' : `${summary.waiting} to go${summary.remainingSec > 0 ? ` · about ${formatDuration(summary.remainingSec)}` : ''}`}
          </p>
          {summary.waiting > 0 && (
            <div className="row-end queue-actions">
              {v.current && v.current.item.status === 'playing' && <button className="btn" onClick={() => void skipCurrent()}>Skip current</button>}
              <button className="btn primary" onClick={() => { player.prime(); void startQueue(true); onClose(); }}><Play size={16} fill="currentColor" aria-hidden /> {v.current ? 'Play queue' : 'Play from the top'}</button>
            </div>
          )}
          <ol className="queue-list" aria-label="Queue, in listening order">
            {rows.map((r, n) => {
              const st = r.item.status;
              const live = st === 'queued' || st === 'playing';
              return (
                <li key={r.item.id} className={`queue-row ${st}`}>
                  <button className="queue-main" disabled={!live || !r.present} onClick={() => { player.prime(); void playQueueItem(r.item.id); onClose(); }} aria-label={live && r.present ? `Play ${r.title}` : r.title}>
                    <span className="queue-title">{st === 'playing' && <span className="queue-now">Now</span>}{r.title}</span>
                    <span className="queue-meta">{STATUS_WORDS[st] ?? (r.remainingSec > 0 ? `${formatDuration(r.remainingSec)} left` : '')}</span>
                  </button>
                  {live && (
                    <span className="queue-tools">
                      <button className="icon-btn" disabled={n === 0} onClick={() => void moveQueueItem(r.item.id, -1)} aria-label={`Move ${r.title} up`}><ArrowUp size={18} aria-hidden /></button>
                      <button className="icon-btn" disabled={n === rows.length - 1} onClick={() => void moveQueueItem(r.item.id, 1)} aria-label={`Move ${r.title} down`}><ArrowDown size={18} aria-hidden /></button>
                    </span>
                  )}
                  <button className="icon-btn" onClick={() => void removeQueueItem(r.item.id)} aria-label={`Remove ${r.title} from the queue`}><X size={18} aria-hidden /></button>
                </li>
              );
            })}
          </ol>
          <div className="row-end">
            {rows.some((r) => r.item.status === 'completed' || r.item.status === 'skipped') && <button className="link-btn" onClick={() => void clearFinishedItems()}>Clear finished</button>}
            {!askClear ? <button className="link-btn" onClick={() => setAskClear(true)}>Clear queue</button> : (
              <span className="inline-confirm">Clear the whole queue? <button className="link-btn inline" onClick={() => { void clearTheQueue(); setAskClear(false); }}>Clear</button> <button className="link-btn inline" onClick={() => setAskClear(false)}>Keep</button></span>
            )}
          </div>
        </>
      )}

      <h3 className="sub"><Sparkles size={16} aria-hidden /> Pick for me</h3>
      <p className="hint">Unfinished items first, then the newest you have not started. Finished items are left out.</p>
      <div className="chip-row" role="group" aria-label="How long">
        {[undefined, ...DURATION_TARGETS].map((m) => (
          <button key={m ?? 'any'} className="chip-pill" aria-pressed={target === m} onClick={() => setTarget(m)}>{m ? `${m} min` : 'Any length'}</button>
        ))}
      </div>
      {wells.length > 0 && (
        <label className="queue-well">From
          <select value={wellId} onChange={(e) => setWellId(e.target.value)}>
            <option value="">My whole library</option>
            {wells.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        </label>
      )}
      {askReplace ? (
        <div className="queue-note"><p>This replaces the {summary.waiting} {summary.waiting === 1 ? 'item' : 'items'} still waiting in your queue.</p>
          <div className="row-end"><button className="btn small" onClick={() => setAskReplace(false)}>Keep my queue</button><button className="btn small primary" onClick={() => void build()}>Replace</button></div></div>
      ) : (
        <button className="btn wide" onClick={() => (summary.waiting > 0 ? setAskReplace(true) : void build())}><ListMusic size={16} aria-hidden /> Build a queue</button>
      )}
      {result && <p className="hint" role="status">{result}</p>}
    </Sheet>
  );
}
