import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { X } from 'lucide-react';
import { rankRecovery } from '@wells/core';
import { db } from '../db';
import { queueAdd, useRecoveryState } from '../queue';
import { closeRecap } from '../recap';
import { HelpSheet, type HelpAction } from './HelpSheet';
import { Sheet } from './Sheet';

/** "You finished this." A short, optional offer: nothing is made until you pick something. */
export function RecapSheet({ docId }: { docId: string }) {
  const doc = useLiveQuery(() => db.docs.get(docId), [docId]);
  const docs = useLiveQuery(() => db.docs.filter((doc) => !doc.ephemeral).toArray(), [], []);
  const progress = useLiveQuery(() => db.progress.toArray(), [], []);
  const rs = useRecoveryState();
  const [help, setHelp] = useState<HelpAction | null>(null);
  const next = rankRecovery(docs, progress, rs, Date.now(), { exclude: new Set([docId]), max: 1 })[0];
  const nextDoc = next ? docs.find((d) => d.id === next.docId) : undefined;
  if (help) return <HelpSheet docId={docId} initial={help} onClose={() => { setHelp(null); closeRecap(); }} />;
  if (!doc) return null;
  return (
    <Sheet onClose={closeRecap} label="You finished a book">
      <header className="sheet-head"><h2>You finished it</h2><button className="icon-btn" onClick={closeRecap} aria-label="Close"><X size={22} /></button></header>
      <p><strong>{doc.title}</strong></p>
      <p className="hint">Want to lock in what you heard? Pick what helps. Nothing is made until you choose.</p>
      <div className="stack">
        <button className="btn wide" onClick={() => setHelp('keypoints')}>Key takeaways</button>
        <button className="btn wide" onClick={() => setHelp('questions')}>Test my understanding</button>
        <button className="btn wide" onClick={() => setHelp('concepts')}>Save what to remember for review</button>
        {nextDoc && <button className="btn wide" onClick={() => { void queueAdd(nextDoc.id); closeRecap(); }}>Add “{nextDoc.title}” to my queue</button>}
        <button className="btn" onClick={closeRecap}>Not now</button>
      </div>
    </Sheet>
  );
}
