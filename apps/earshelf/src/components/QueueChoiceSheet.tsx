import { X } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db';
import { queuePlayNext, queueReplaceWith } from '../queue';
import { Sheet } from './Sheet';

/** Shown when a book is started while a queue is lined up. The queue is never changed unless the person chooses to. */
export function QueueChoiceSheet({ docId, onClose, onNow }: { docId: string; onClose: () => void; onNow: () => void }) {
  const doc = useLiveQuery(() => db.docs.get(docId), [docId]);
  return (
    <Sheet onClose={onClose} label="You have a listening queue">
      <header className="sheet-head"><h2>You have a queue lined up</h2><button className="icon-btn" onClick={onClose} aria-label="Cancel"><X size={22} /></button></header>
      <p>{doc ? <>What should happen with <strong>{doc.title}</strong>?</> : 'What should happen with this one?'}</p>
      <div className="stack">
        <button className="btn primary wide" onClick={onNow}>Play it now, keep my queue</button>
        <button className="btn wide" onClick={() => { void queuePlayNext(docId); onClose(); }}>Play it next in my queue</button>
        <button className="btn wide danger" onClick={() => { void queueReplaceWith(docId); onClose(); }}>Replace my queue with it</button>
      </div>
      <p className="hint">Replacing can be undone from the queue screen.</p>
    </Sheet>
  );
}
