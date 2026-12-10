import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeft, Check, CheckSquare, Pin, PinOff, Plus, Search as SearchIcon, Sparkles, Trash2, X } from 'lucide-react';
import { useBackLayer, Select } from '@wells/ui';
import { db, matchesRule, SMART_WELL_TEMPLATES, uid, type WellRecord } from '../db';
import { DocCard, useLibrary } from './Home';
import { VOICE_PROFILES, usePinnedWells } from '../hooks';
import { AddBooksSheet, ConfirmSheet, deleteWells, duplicateGroups, mergeDuplicateWells } from '../components/WellSheets';
import { useLongPress } from '../components/longPress';
import { ResearchEntry, ResearchWorkspace } from './ResearchWorkspace';

function WellDoc({ doc, progress, selecting, picked, onOpen, onLong, onRemove }: { doc: Parameters<typeof DocCard>[0]['doc']; progress: Parameters<typeof DocCard>[0]['progress']; selecting: boolean; picked: boolean; onOpen: () => void; onLong: () => void; onRemove?: () => void }) {
  const press = useLongPress(onLong);
  return (
    <div className={picked ? 'doc-row-wrap selected' : 'doc-row-wrap'} {...press}>
      {selecting && <span className={picked ? 'sel-box on inline' : 'sel-box inline'} aria-hidden>{picked && <Check size={16} />}</span>}
      <DocCard doc={doc} progress={progress} onOpen={onOpen} />
      {!selecting && onRemove && <button className="icon-btn" aria-label={`Remove ${doc.title} from this well`} onClick={onRemove}><X size={18} /></button>}
    </div>
  );
}

function WellRow({ w, count, pinned, selecting, picked, onOpen, onPin, onLong }: { w: WellRecord; count: number; pinned: boolean; selecting: boolean; picked: boolean; onOpen: () => void; onPin: () => void; onLong: () => void }) {
  const press = useLongPress(onLong);
  return (
    <li className={picked ? 'well-li selected' : 'well-li'}>
      <button className="well-row" onClick={onOpen} aria-pressed={selecting ? picked : undefined} {...press}>
        {selecting ? <span className={picked ? 'sel-box on inline' : 'sel-box inline'} aria-hidden>{picked && <Check size={16} />}</span> : <span className="well-art" aria-hidden>{w.name.slice(0, 1).toUpperCase()}</span>}
        <span className="well-name">{w.name}</span>
        <span className="well-kind">{w.kind === 'smart' ? 'Smart' : w.kind === 'custom' ? 'Yours' : ''}</span>
        <span className="count">{count}</span>
      </button>
      {!selecting && <button className="icon-btn pin-btn" aria-pressed={pinned} aria-label={pinned ? `Unpin ${w.name}` : `Pin ${w.name} to the top`} onClick={onPin}>{pinned ? <PinOff size={18} /> : <Pin size={18} />}</button>}
    </li>
  );
}

export function Wells({ onOpen }: { onOpen: (docId: string) => void }) {
  const wells = useLiveQuery(() => db.wells.toArray(), [], []);
  const items = useLiveQuery(() => db.wellItems.toArray(), [], []);
  const highlights = useLiveQuery(() => db.annotations.where('kind').equals('highlight').filter((a) => !a.deletedAt).toArray(), [], []);
  const lib = useLibrary();
  const { pinned, isPinned, toggle } = usePinnedWells();
  const [openId, setOpenId] = useState<string | null>(null);
  const [researchOpen, setResearchOpen] = useState(false);
  const [researchTab, setResearchTab] = useState<'web' | 'library'>('web');
  const [adding, setAdding] = useState(false);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [smart, setSmart] = useState('');
  const [finding, setFinding] = useState(false);
  const [sel, setSel] = useState<Set<string> | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [pick, setPick] = useState<Set<string> | null>(null); // books chosen inside an open well
  useBackLayer(pick !== null, () => setPick(null));
  const [note, setNote] = useState('');
  useBackLayer(sel !== null, () => setSel(null));
  useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(''), 3500); return () => clearTimeout(t); }, [note]);
  const flipPick = (id: string) => setPick((c) => { const n = new Set(c ?? []); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const flip = (id: string) => setSel((c) => { const n = new Set(c ?? []); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const [q, setQ] = useState('');
  const [inQ, setInQ] = useState('');
  const plain = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const hit = (t: string, needle: string) => !needle.trim() || plain(t).includes(plain(needle.trim()));
  useBackLayer(openId !== null, () => setOpenId(null)); // Back goes from a well to the list of wells
  useBackLayer(researchOpen, () => setResearchOpen(false));
  useEffect(() => { setInQ(''); setPick(null); }, [openId]);

  const hlDocs = new Set(highlights.map((h) => h.docId));
  const docsIn = (w: WellRecord) => {
    if (w.kind === 'smart' && w.rule) return lib.filter((l) => matchesRule(w.rule!, l.doc, l.progress, hlDocs));
    const ids = new Set(items.filter((i) => i.wellId === w.id).map((i) => i.docId));
    return lib.filter((l) => ids.has(l.doc.id));
  };

  const open = wells.find((w) => w.id === openId);
  if (researchOpen) return <ResearchWorkspace initialTab={researchTab} onBack={() => setResearchOpen(false)} />;
  if (open) {
    const all = docsIn(open);
    const docs = all.filter((l) => hit(`${l.doc.title} ${l.doc.author ?? ''}`, inQ));
    const canAdd = open.kind !== 'smart';
    return (
      <section className="page">
        {pick ? (
          <header className="page-head select-head" role="toolbar" aria-label="Selected books">
            <button className="icon-btn" onClick={() => setPick(null)} aria-label="Cancel selection"><X size={22} /></button>
            <span className="select-count" role="status">{pick.size} selected</span>
            <button className="link-btn" onClick={() => setPick(pick.size === docs.length ? new Set() : new Set(docs.map((l) => l.doc.id)))}>{pick.size === docs.length ? 'Clear' : 'Select all'}</button>
            <button className="btn danger" disabled={pick.size === 0} onClick={() => { const ids = new Set(pick); const rows = items.filter((i) => i.wellId === open.id && ids.has(i.docId)).map((i) => i.id); void db.wellItems.bulkDelete(rows).then(() => { setNote(`Removed ${rows.length} from ${open.name}. They are still in your library.`); setPick(null); }); }}><Trash2 size={18} aria-hidden /> Remove</button>
          </header>
        ) : (
        <header className="page-head">
          <button className="icon-btn" onClick={() => setOpenId(null)} aria-label="Back to wells"><ArrowLeft size={22} /></button>
          <h1>{open.name}</h1>
          {canAdd && all.length > 0 && <button className="icon-btn" aria-label="Select books to remove" onClick={() => setPick(new Set())}><CheckSquare size={21} /></button>}
          <button className="icon-btn" aria-pressed={isPinned(open.id)} aria-label={isPinned(open.id) ? `Unpin ${open.name}` : `Pin ${open.name} to the top`} onClick={() => toggle(open.id)}>{isPinned(open.id) ? <PinOff size={20} /> : <Pin size={20} />}</button>
          {open.kind !== 'default' && <button className="icon-btn" aria-label={`Delete ${open.name}`} onClick={() => void db.transaction('rw', db.wells, db.wellItems, async () => { await db.wellItems.where('wellId').equals(open.id).delete(); await db.wells.delete(open.id); }).then(() => setOpenId(null))}><Trash2 size={20} /></button>}
        </header>
        )}
        {canAdd && !pick && <button className="btn primary wide" onClick={() => setAdding(true)}><Plus size={18} /> Add books</button>}
        {canAdd && (
          <label className="field">Voice style for this well
            <Select value={open.voiceProfile ?? ''} onChange={(e) => void db.wells.update(open.id, { voiceProfile: e.target.value || undefined })}>
              <option value="">Use my default</option>
              {VOICE_PROFILES.map((p) => <option key={p.id} value={p.id}>{p.name} — {p.blurb}</option>)}
            </Select>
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
              return <WellDoc key={doc.id} doc={doc} progress={progress} selecting={pick !== null} picked={!!pick?.has(doc.id)} onOpen={() => (pick ? flipPick(doc.id) : onOpen(doc.id))} onLong={() => (pick ? flipPick(doc.id) : canAdd && setPick(new Set([doc.id])))} onRemove={canAdd && row ? () => void db.wellItems.delete(row.id) : undefined} />;
            })}
          </div>
        )}
        {adding && <AddBooksSheet well={open} onClose={() => setAdding(false)} />}
        {note && <p className="toast" role="status">{note}</p>}
      </section>
    );
  }

  // Pinned wells first, in the order they were pinned; then the rest as before.
  const order = [...pinned.map((id) => wells.find((w) => w.id === id)).filter((w): w is WellRecord => !!w), ...wells.filter((w) => !isPinned(w.id))];
  const row = (w: WellRecord) => <WellRow key={w.id} w={w} count={docsIn(w).length} pinned={isPinned(w.id)} selecting={sel !== null} picked={!!sel?.has(w.id)} onOpen={() => (sel ? flip(w.id) : setOpenId(w.id))} onPin={() => toggle(w.id)} onLong={() => (sel ? flip(w.id) : setSel(new Set([w.id])))} />;
  const pinnedWells = order.filter((w) => isPinned(w.id) && hit(w.name, q));
  const otherWells = order.filter((w) => !isPinned(w.id) && hit(w.name, q));

  return (
    <section className="page">
      {!sel && <ResearchEntry onOpen={(tab = 'web') => { setResearchTab(tab); setResearchOpen(true); }} />}
      {sel ? (
        <header className="page-head select-head" role="toolbar" aria-label="Selected wells">
          <button className="icon-btn" onClick={() => setSel(null)} aria-label="Cancel selection"><X size={22} /></button>
          <span className="select-count" role="status">{sel.size} selected</span>
          <button className="link-btn" onClick={() => setSel(sel.size === wells.length ? new Set() : new Set(wells.map((w) => w.id)))}>{sel.size === wells.length ? 'Clear' : 'Select all'}</button>
          <button className="btn danger" disabled={sel.size === 0} onClick={() => setConfirm(true)}><Trash2 size={18} aria-hidden /> Delete</button>
        </header>
      ) : <header className="page-head"><h1>Wells</h1><button className="icon-btn" aria-label="Search wells" aria-expanded={finding} onClick={() => { setFinding((f) => !f); setQ(''); }}><SearchIcon size={22} /></button><button className="icon-btn" aria-label="Select wells to delete" onClick={() => setSel(new Set())}><CheckSquare size={22} /></button><button className="icon-btn" aria-label="New well" aria-expanded={creating} onClick={() => setCreating((c) => !c)}><Plus size={24} /></button></header>}
      {!sel && duplicateGroups(wells).length > 0 && (
        <div className="card row-card"><div className="grow"><strong>Repeated wells</strong><p className="hint">{duplicateGroups(wells).reduce((n, g) => n + g.length - 1, 0)} wells share a name with another. Join them into one, keeping every book.</p></div><button className="btn primary" onClick={() => void mergeDuplicateWells().then((n) => setNote(`Joined ${n} repeated ${n === 1 ? 'well' : 'wells'}.`))}>Join</button></div>
      )}
      {creating && (
        <div className="card stack">
          <form className="inline-form" onSubmit={(e) => { e.preventDefault(); if (!name.trim()) return; void db.wells.add({ id: uid(), name: name.trim(), kind: 'custom', createdAt: Date.now() }); setName(''); setCreating(false); }}>
            <input className="text-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="New well name" aria-label="New well name" autoFocus />
            <button className="btn primary" type="submit" disabled={!name.trim()}>Create</button>
          </form>
          <div className="inline-form">
            <Select value={smart} onChange={(e) => setSmart(e.target.value)} aria-label="Smart well template">
              <option value="">Or add a smart well…</option>
              {SMART_WELL_TEMPLATES.filter((t) => !wells.some((w) => w.rule === t.rule)).map((t) => <option key={t.rule} value={t.rule}>{t.name}</option>)}
            </Select>
            <button className="btn" disabled={!smart} onClick={() => { const t = SMART_WELL_TEMPLATES.find((x) => x.rule === smart); if (t) void db.wells.add({ id: uid(), name: t.name, kind: 'smart', rule: t.rule, createdAt: Date.now() }); setSmart(''); setCreating(false); }}><Sparkles size={18} /> Add</button>
          </div>
        </div>
      )}
      {finding && <label className="search-field"><SearchIcon size={18} aria-hidden /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search your wells" aria-label="Search your wells" type="search" autoFocus /></label>}
      {finding && q.trim() && pinnedWells.length + otherWells.length === 0 && <p className="hint">No well is named like that.</p>}
      {pinnedWells.length > 0 && <><h2 className="eyebrow">Pinned</h2><ul className="well-list">{pinnedWells.map(row)}</ul>{otherWells.length > 0 && <h2 className="eyebrow">All wells</h2>}</>}
      <ul className="well-list">{otherWells.map(row)}</ul>
      {confirm && sel && <ConfirmSheet title={`Delete ${sel.size} ${sel.size === 1 ? 'well' : 'wells'}?`} body="The wells are removed. The books in them stay in your library." action="Delete" onClose={() => setConfirm(false)} onYes={() => { const n = sel.size; void deleteWells([...sel]).then(() => { setConfirm(false); setSel(null); setNote(`Deleted ${n} ${n === 1 ? 'well' : 'wells'}.`); }); }} />}
      {note && <p className="toast" role="status">{note}</p>}
    </section>
  );
}