import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeft, Pin, PinOff, Plus, Search as SearchIcon, Sparkles, Trash2, X } from 'lucide-react';
import { useBackLayer } from '@wells/ui';
import { db, matchesRule, SMART_WELL_TEMPLATES, uid, type WellRecord } from '../db';
import { DocCard, useLibrary } from './Home';
import { VOICE_PROFILES, usePinnedWells } from '../hooks';
import { AddBooksSheet } from '../components/WellSheets';

export function Wells({ onOpen }: { onOpen: (docId: string) => void }) {
  const wells = useLiveQuery(() => db.wells.toArray(), [], []);
  const items = useLiveQuery(() => db.wellItems.toArray(), [], []);
  const highlights = useLiveQuery(() => db.annotations.where('kind').equals('highlight').filter((a) => !a.deletedAt).toArray(), [], []);
  const lib = useLibrary();
  const { pinned, isPinned, toggle } = usePinnedWells();
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [smart, setSmart] = useState('');
  const [finding, setFinding] = useState(false);
  const [q, setQ] = useState('');
  const [inQ, setInQ] = useState('');
  const plain = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const hit = (t: string, needle: string) => !needle.trim() || plain(t).includes(plain(needle.trim()));
  useBackLayer(openId !== null, () => setOpenId(null)); // Back goes from a well to the list of wells
  useEffect(() => { setInQ(''); }, [openId]);

  const hlDocs = new Set(highlights.map((h) => h.docId));
  const docsIn = (w: WellRecord) => {
    if (w.kind === 'smart' && w.rule) return lib.filter((l) => matchesRule(w.rule!, l.doc, l.progress, hlDocs));
    const ids = new Set(items.filter((i) => i.wellId === w.id).map((i) => i.docId));
    return lib.filter((l) => ids.has(l.doc.id));
  };

  const open = wells.find((w) => w.id === openId);
  if (open) {
    const all = docsIn(open);
    const docs = all.filter((l) => hit(`${l.doc.title} ${l.doc.author ?? ''}`, inQ));
    const canAdd = open.kind !== 'smart';
    return (
      <section className="page">
        <header className="page-head">
          <button className="icon-btn" onClick={() => setOpenId(null)} aria-label="Back to wells"><ArrowLeft size={22} /></button>
          <h1>{open.name}</h1>
          <button className="icon-btn" aria-pressed={isPinned(open.id)} aria-label={isPinned(open.id) ? `Unpin ${open.name}` : `Pin ${open.name} to the top`} onClick={() => toggle(open.id)}>{isPinned(open.id) ? <PinOff size={20} /> : <Pin size={20} />}</button>
          {open.kind !== 'default' && <button className="icon-btn" aria-label={`Delete ${open.name}`} onClick={() => void db.transaction('rw', db.wells, db.wellItems, async () => { await db.wellItems.where('wellId').equals(open.id).delete(); await db.wells.delete(open.id); }).then(() => setOpenId(null))}><Trash2 size={20} /></button>}
        </header>
        {canAdd && <button className="btn primary wide" onClick={() => setAdding(true)}><Plus size={18} /> Add books</button>}
        {canAdd && (
          <label className="field">Voice style for this well
            <select value={open.voiceProfile ?? ''} onChange={(e) => void db.wells.update(open.id, { voiceProfile: e.target.value || undefined })}>
              <option value="">Use my default</option>
              {VOICE_PROFILES.map((p) => <option key={p.id} value={p.id}>{p.name} — {p.blurb}</option>)}
            </select>
            <span className="hint">Books you open from this well use these pauses. Your own listening speed is always kept.</span>
          </label>
        )}
        {all.length > 6 && <label className="search-field"><SearchIcon size={18} aria-hidden /><input value={inQ} onChange={(e) => setInQ(e.target.value)} placeholder={`Search in ${open.name}`} aria-label={`Search in ${open.name}`} type="search" /></label>}
        {docs.length === 0 ? (
          <div className="empty"><p>{inQ.trim() ? 'No book here matches your search.' : open.kind === 'smart' ? 'Nothing matches this well right now.' : 'This well is empty. Tap Add books to fill it from your library.'}</p></div>
        ) : (
          <div className="doc-list">
            {docs.map(({ doc, progress }) => {
              const row = items.find((i) => i.wellId === open.id && i.docId === doc.id);
              return (
                <div key={doc.id} className="doc-row-wrap">
                  <DocCard doc={doc} progress={progress} onOpen={() => onOpen(doc.id)} />
                  {canAdd && row && <button className="icon-btn" aria-label={`Remove ${doc.title} from ${open.name}`} onClick={() => void db.wellItems.delete(row.id)}><X size={18} /></button>}
                </div>
              );
            })}
          </div>
        )}
        {adding && <AddBooksSheet well={open} onClose={() => setAdding(false)} />}
      </section>
    );
  }

  // Pinned wells first, in the order they were pinned; then the rest as before.
  const order = [...pinned.map((id) => wells.find((w) => w.id === id)).filter((w): w is WellRecord => !!w), ...wells.filter((w) => !isPinned(w.id))];
  const row = (w: WellRecord) => (
    <li key={w.id} className="well-li">
      <button className="well-row" onClick={() => setOpenId(w.id)}>
        <span className="well-art" aria-hidden>{w.name.slice(0, 1).toUpperCase()}</span>
        <span className="well-name">{w.name}</span>
        <span className="well-kind">{w.kind === 'smart' ? 'Smart' : w.kind === 'custom' ? 'Yours' : ''}</span>
        <span className="count">{docsIn(w).length}</span>
      </button>
      <button className="icon-btn pin-btn" aria-pressed={isPinned(w.id)} aria-label={isPinned(w.id) ? `Unpin ${w.name}` : `Pin ${w.name} to the top`} onClick={() => toggle(w.id)}>{isPinned(w.id) ? <PinOff size={18} /> : <Pin size={18} />}</button>
    </li>
  );
  const pinnedWells = order.filter((w) => isPinned(w.id) && hit(w.name, q));
  const otherWells = order.filter((w) => !isPinned(w.id) && hit(w.name, q));

  return (
    <section className="page">
      <header className="page-head"><h1>Wells</h1><button className="icon-btn" aria-label="Search wells" aria-expanded={finding} onClick={() => { setFinding((f) => !f); setQ(''); }}><SearchIcon size={22} /></button><button className="icon-btn" aria-label="New well" aria-expanded={creating} onClick={() => setCreating((c) => !c)}><Plus size={24} /></button></header>
      {creating && (
        <div className="card stack">
          <form className="inline-form" onSubmit={(e) => { e.preventDefault(); if (!name.trim()) return; void db.wells.add({ id: uid(), name: name.trim(), kind: 'custom', createdAt: Date.now() }); setName(''); setCreating(false); }}>
            <input className="text-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="New well name" aria-label="New well name" autoFocus />
            <button className="btn primary" type="submit" disabled={!name.trim()}>Create</button>
          </form>
          <div className="inline-form">
            <select value={smart} onChange={(e) => setSmart(e.target.value)} aria-label="Smart well template">
              <option value="">Or add a smart well…</option>
              {SMART_WELL_TEMPLATES.filter((t) => !wells.some((w) => w.rule === t.rule)).map((t) => <option key={t.rule} value={t.rule}>{t.name}</option>)}
            </select>
            <button className="btn" disabled={!smart} onClick={() => { const t = SMART_WELL_TEMPLATES.find((x) => x.rule === smart); if (t) void db.wells.add({ id: uid(), name: t.name, kind: 'smart', rule: t.rule, createdAt: Date.now() }); setSmart(''); setCreating(false); }}><Sparkles size={18} /> Add</button>
          </div>
        </div>
      )}
      {finding && <label className="search-field"><SearchIcon size={18} aria-hidden /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search your wells" aria-label="Search your wells" type="search" autoFocus /></label>}
      {finding && q.trim() && pinnedWells.length + otherWells.length === 0 && <p className="hint">No well is named like that.</p>}
      {pinnedWells.length > 0 && <><h2 className="eyebrow">Pinned</h2><ul className="well-list">{pinnedWells.map(row)}</ul>{otherWells.length > 0 && <h2 className="eyebrow">All wells</h2>}</>}
      <ul className="well-list">{otherWells.map(row)}</ul>
    </section>
  );
}
