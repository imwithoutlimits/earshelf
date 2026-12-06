import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Check, Plus, Search as SearchIcon, X } from 'lucide-react';
import { db, uid, type WellRecord } from '../db';
import { DocCover } from './DocCover';
import { Sheet } from './Sheet';

/** Puts documents into a well, skipping the ones already there. Returns how many were really added. */
export async function addDocsToWell(wellId: string, docIds: string[]): Promise<number> {
  const have = new Set((await db.wellItems.where('wellId').equals(wellId).toArray()).map((i) => i.docId));
  const fresh = [...new Set(docIds)].filter((d) => !have.has(d));
  const now = Date.now();
  if (fresh.length) await db.wellItems.bulkAdd(fresh.map((docId, k) => ({ id: uid(), wellId, docId, position: now + k })));
  return fresh.length;
}

/** Inside a well: tick as many books as you like from the library. Ticking adds at once and unticking removes, so there is nothing to confirm. */
export function AddBooksSheet({ well, onClose }: { well: WellRecord; onClose: () => void }) {
  const docs = useLiveQuery(() => db.docs.orderBy('createdAt').reverse().toArray(), [], []);
  const items = useLiveQuery(() => db.wellItems.where('wellId').equals(well.id).toArray(), [well.id], []);
  const [q, setQ] = useState('');
  const inWell = useMemo(() => new Map(items.map((i) => [i.docId, i.id])), [items]);
  const shown = useMemo(() => { const t = q.trim().toLowerCase(); return t ? docs.filter((d) => `${d.title} ${d.author ?? ''}`.toLowerCase().includes(t)) : docs; }, [docs, q]);
  const toggle = async (docId: string) => {
    const id = inWell.get(docId);
    if (id) await db.wellItems.delete(id); else await addDocsToWell(well.id, [docId]);
  };
  const addAll = async () => { await addDocsToWell(well.id, shown.map((d) => d.id)); };
  return (
    <Sheet onClose={onClose} label={`Add books to ${well.name}`} className="pick-sheet">
      <header className="sheet-head"><h2>Add to {well.name}</h2><button className="icon-btn" onClick={onClose} aria-label="Done"><X size={22} /></button></header>
      {docs.length === 0 ? <p className="hint">Your library is empty. Add a document first, then come back.</p> : (
        <>
          <label className="search-field"><SearchIcon size={18} aria-hidden /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search your library" aria-label="Search your library" /></label>
          <div className="pick-bar"><span className="hint">{items.length} in this well</span>{shown.length > 0 && <button className="link-btn" onClick={() => void addAll()}>Add all {q ? 'shown' : ''}</button>}</div>
          <ul className="pick-list">
            {shown.map((d) => {
              const on = inWell.has(d.id);
              return (
                <li key={d.id}>
                  <button className={on ? 'pick-row on' : 'pick-row'} role="checkbox" aria-checked={on} onClick={() => void toggle(d.id)}>
                    <DocCover doc={d} className="pick-cover" />
                    <span className="pick-text"><span className="pick-title">{d.title}</span>{d.author && <span className="pick-sub">{d.author}</span>}</span>
                    <span className="pick-tick" aria-hidden>{on ? <Check size={18} /> : <Plus size={18} />}</span>
                  </button>
                </li>
              );
            })}
            {shown.length === 0 && <li className="hint">Nothing matches.</li>}
          </ul>
        </>
      )}
      <div className="row-end"><button className="btn primary" onClick={onClose}>Done</button></div>
    </Sheet>
  );
}

/** From the library: choose the well that all the selected books go into, or make a new one right here. */
export function ChooseWellSheet({ docIds, onClose, onDone }: { docIds: string[]; onClose: () => void; onDone: (message: string) => void }) {
  const wells = useLiveQuery(() => db.wells.filter((w) => w.kind !== 'smart').toArray(), [], []);
  const counts = useLiveQuery(async () => { const all = await db.wellItems.toArray(); const m: Record<string, number> = {}; all.forEach((i) => { m[i.wellId] = (m[i.wellId] ?? 0) + 1; }); return m; }, [], {} as Record<string, number>);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const say = (n: number, well: string) => (n === 0 ? `Already in ${well}.` : `Added ${n} ${n === 1 ? 'book' : 'books'} to ${well}.`);
  const into = async (w: WellRecord) => { setBusy(true); const n = await addDocsToWell(w.id, docIds); onDone(say(n, w.name)); };
  const create = async () => {
    const t = name.trim(); if (!t) return;
    setBusy(true);
    const w: WellRecord = { id: uid(), name: t, kind: 'custom', createdAt: Date.now() };
    await db.wells.add(w);
    onDone(say(await addDocsToWell(w.id, docIds), t));
  };
  return (
    <Sheet onClose={onClose} label="Add to a well">
      <header className="sheet-head"><h2>Add {docIds.length} {docIds.length === 1 ? 'book' : 'books'} to a well</h2><button className="icon-btn" onClick={onClose} aria-label="Close"><X size={22} /></button></header>
      <form className="inline-form" onSubmit={(e) => { e.preventDefault(); void create(); }}>
        <input className="text-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="New well name" aria-label="New well name" />
        <button className="btn primary" type="submit" disabled={!name.trim() || busy}><Plus size={18} /> Create</button>
      </form>
      <ul className="pick-list">
        {wells.map((w) => (
          <li key={w.id}><button className="pick-row" disabled={busy} onClick={() => void into(w)}><span className="pick-text"><span className="pick-title">{w.name}</span><span className="pick-sub">{counts[w.id] ?? 0} {(counts[w.id] ?? 0) === 1 ? 'book' : 'books'}</span></span><span className="pick-tick" aria-hidden><Plus size={18} /></span></button></li>
        ))}
      </ul>
    </Sheet>
  );
}
