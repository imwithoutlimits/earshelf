import { X } from 'lucide-react';
import { addDocToQueue, playDocNext, playNowInQueue, replaceQueueWith } from '../queueStore';
import { db } from '../db';
import { useLiveQuery } from 'dexie-react-hooks';
import { Sheet } from './Sheet';

/** Shown when something else is started while a queue is playing: the queue is never changed without being asked. */
export function StartChoice({ docId, onClose }: { docId: string; onClose: () => void }) {
  const doc = useLiveQuery(() => db.docs.get(docId), [docId]);
  const go = (f: () => Promise<unknown>) => () => { void f(); onClose(); };
  return (
    <Sheet onClose={onClose} label="What should happen to your queue?">
      <header className="sheet-head"><h2>{doc?.title ?? 'Play this'}</h2><button className="icon-btn" onClick={onClose} aria-label="Cancel"><X size={22} /></button></header>
      <p className="hint">Your listening queue is playing. What would you like to do?</p>
      <div className="queue-menu">
        <button className="btn wide primary" onClick={go(() => playNowInQueue(docId))}>Play now, keep my queue</button>
        <button className="btn wide" onClick={go(() => playDocNext(docId))}>Play it next</button>
        <button className="btn wide" onClick={go(() => addDocToQueue(docId))}>Add to the end of my queue</button>
        <button className="btn wide danger" onClick={go(() => replaceQueueWith(docId))}>Replace my queue with this</button>
      </div>
    </Sheet>
  );
}
