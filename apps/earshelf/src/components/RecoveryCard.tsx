import { useState } from 'react';
import { MoreHorizontal, Play, X } from 'lucide-react';
import { SNOOZE_CHOICES, filterRecovery, sortRecovery, type RecoveryFilter, type RecoveryItem, type RecoverySort } from '@wells/core';
import { player } from '../hooks';
import { addDocToQueue, dismissRecovery, playDocNext, restoreRecovery, snoozeRecovery, useQueueView, useRecovery } from '../queueStore';
import { Sheet } from './Sheet';

type Docs = ReturnType<typeof useRecovery>['docs'];

function Actions({ item, docs, queued, onResume, onClose }: { item: RecoveryItem; docs: Docs; queued: boolean; onResume: (id: string) => void; onClose: () => void }) {
  const title = docs.get(item.docId)?.title ?? 'This document';
  const done = (f: () => Promise<unknown>) => () => { void f(); onClose(); };
  return (
    <Sheet onClose={onClose} label={`Options for ${title}`}>
      <header className="sheet-head"><h2>{title}</h2><button className="icon-btn" onClick={onClose} aria-label="Close"><X size={22} /></button></header>
      <p className="hint">{item.reason}</p>
      <div className="queue-menu">
        <button className="btn wide primary" onClick={() => { player.prime(); onClose(); onResume(item.docId); }}><Play size={16} fill="currentColor" aria-hidden /> {item.started ? 'Continue' : 'Start listening'}</button>
        <button className="btn wide" disabled={queued} onClick={done(() => addDocToQueue(item.docId))}>{queued ? 'Already in your queue' : 'Add to queue'}</button>
        <button className="btn wide" onClick={done(() => playDocNext(item.docId))}>Play next</button>
        {SNOOZE_CHOICES.map((c) => <button key={c.id} className="btn wide" onClick={done(() => snoozeRecovery(item.docId, c.days))}>Remind me in {c.label.toLowerCase()}</button>)}
        <button className="btn wide danger" onClick={done(() => dismissRecovery(item.docId))}>Not interested</button>
      </div>
      <p className="hint">“Not interested” only hides it from this list. The document stays in your library, and you can bring it back under “Hidden”.</p>
    </Sheet>
  );
}

function Row({ item, docs, onResume, onMenu }: { item: RecoveryItem; docs: Docs; onResume: (id: string) => void; onMenu: () => void }) {
  const title = docs.get(item.docId)?.title ?? '';
  return (
    <li className="recovery-row">
      <button className="recovery-main" onClick={() => { player.prime(); onResume(item.docId); }} aria-label={`${item.started ? 'Continue' : 'Start'} ${title}. ${item.reason}`}>
        <span className="recovery-title">{title}</span>
        <span className="recovery-why">{item.reason}</span>
        {item.started && <span className="bar" aria-hidden><span style={{ width: `${item.fraction * 100}%` }} /></span>}
      </button>
      <button className="icon-btn" onClick={onMenu} aria-label={`Options for ${title}`}><MoreHorizontal size={20} aria-hidden /></button>
    </li>
  );
}

/** Home: a few things worth coming back to, each with the reason it is suggested. Hidden when there is nothing to suggest. */
export function RecoveryCard({ excludeDocId, onResume }: { excludeDocId?: string; onResume: (docId: string) => void }) {
  const rec = useRecovery();
  const q = useQueueView();
  const [menu, setMenu] = useState<RecoveryItem | null>(null);
  const [all, setAll] = useState(false);
  const items = rec.result.items.filter((i) => i.docId !== excludeDocId);
  const hidden = rec.result.snoozed.length + rec.result.dismissed.length;
  if (!rec.ready || (items.length === 0 && hidden === 0)) return null;
  return (
    <section className="recovery" aria-label="Worth coming back to">
      <div className="shelf-head"><h2 className="eyebrow">Worth coming back to</h2>{(items.length > 3 || hidden > 0) && <button className="link-btn" onClick={() => setAll(true)}>See all</button>}</div>
      <ul className="recovery-list">{items.slice(0, 3).map((i) => <Row key={i.docId} item={i} docs={rec.docs} onResume={onResume} onMenu={() => setMenu(i)} />)}</ul>
      {menu && <Actions item={menu} docs={rec.docs} queued={q.live.has(menu.docId)} onResume={onResume} onClose={() => setMenu(null)} />}
      {all && <RecoverySheet items={items} docs={rec.docs} snoozed={rec.result.snoozed} dismissed={rec.result.dismissed} queued={q.live} onResume={(id) => { setAll(false); onResume(id); }} onClose={() => setAll(false)} />}
    </section>
  );
}

const TABS: Array<{ id: RecoveryFilter | 'hidden'; label: string }> = [
  { id: 'in-progress', label: 'In progress' }, { id: 'almost', label: 'Almost done' }, { id: 'not-started', label: 'Not started' }, { id: 'hidden', label: 'Hidden' },
];

function RecoverySheet({ items, docs, snoozed, dismissed, queued, onResume, onClose }: { items: RecoveryItem[]; docs: Docs; snoozed: Array<{ docId: string; until: number }>; dismissed: string[]; queued: Set<string>; onResume: (id: string) => void; onClose: () => void }) {
  const [tab, setTab] = useState<RecoveryFilter | 'hidden'>('in-progress');
  const [sort, setSort] = useState<RecoverySort>('activity');
  const [menu, setMenu] = useState<RecoveryItem | null>(null);
  const shown = tab === 'hidden' ? [] : sortRecovery(filterRecovery(items, tab), sort, (id) => docs.get(id)?.createdAt ?? 0);
  const hiddenIds = [...snoozed.map((s) => s.docId), ...dismissed];
  return (
    <Sheet onClose={onClose} label="Unfinished library" className="queue-sheet">
      <header className="sheet-head"><h2>Unfinished library</h2><button className="icon-btn" onClick={onClose} aria-label="Close"><X size={22} /></button></header>
      <div className="chip-row" role="tablist" aria-label="Show">
        {TABS.map((t) => <button key={t.id} role="tab" aria-selected={tab === t.id} className="chip-pill" data-on={tab === t.id} onClick={() => setTab(t.id)}>{t.label}</button>)}
      </div>
      {tab !== 'hidden' && (
        <label className="queue-well">Sort by
          <select value={sort} onChange={(e) => setSort(e.target.value as RecoverySort)}>
            <option value="activity">Last listened</option><option value="progress">Most listened</option><option value="added">Recently added</option>
          </select>
        </label>
      )}
      {tab === 'hidden' ? (
        hiddenIds.length === 0 ? <p className="hint">Nothing is hidden.</p> : (
          <ul className="recovery-list">{hiddenIds.map((id) => (
            <li key={id} className="recovery-row">
              <span className="recovery-main"><span className="recovery-title">{docs.get(id)?.title ?? 'Document'}</span><span className="recovery-why">{dismissed.includes(id) ? 'Hidden by you' : 'Snoozed'}</span></span>
              <button className="btn small" onClick={() => void restoreRecovery(id)}>Bring back</button>
            </li>))}
          </ul>)
      ) : shown.length === 0 ? <p className="hint">Nothing here right now.</p> : (
        <ul className="recovery-list">{shown.map((i) => <Row key={i.docId} item={i} docs={docs} onResume={onResume} onMenu={() => setMenu(i)} />)}</ul>
      )}
      {menu && <Actions item={menu} docs={docs} queued={queued.has(menu.docId)} onResume={(id) => { setMenu(null); onResume(id); }} onClose={() => setMenu(null)} />}
    </Sheet>
  );
}
