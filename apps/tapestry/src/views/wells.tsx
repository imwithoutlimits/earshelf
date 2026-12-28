import { Download } from 'lucide-react';
import { askConfirm } from '@wells/ui';
import { WellIllustration } from '../components/WellIllustration';
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState } from 'react';
import { NotesSection } from './notes';
import { Swatches, setWellSkin, skinStyle, useWellSkins } from '../skins';
import { Palette } from 'lucide-react';
import { Sheet, openPlans, useBackLayer, ActionIconRow, type ActionIcon } from '@wells/ui';
import { hasFeature } from '@wells/billing/src/plans.ts';
import { STARTER_WELLS, LINK_LABEL, GUIDE_KINDS, MAX_GUIDE_PASSAGES, DRAFT_LABEL, draftToText, estimateMinutes, formatReference, guideToText, parseRefKey, wellsForText, type DraftLength, type DraftTone, type GuideKind, type SermonDraft, type StudyGuide } from '@wells/scripture';
import { db, getSetting, setSetting } from '../db';
import { api, currentSession } from '../api';
import { addToWell, copyStarter, createWell, deleteWell, renameWell, deleteWells, duplicateWellGroups, mergeDuplicateWells, loadPassage, moveItemTo, removeItem, removeItems, wellView, estimateItemsMinutes, type Passage, type WellView } from '../data';
import { usePlan } from '../billing';
import { ShareWellSheet } from './together';
import { useTranslation } from '../tr';
import { player, unlockAudio, usePlayer } from '../audio';
import { Icon, PauseGlyph, PlayGlyph } from '../ui';
import { useNav } from '../nav';
import { sharedTransitionName, startReorder } from '@wells/ui';
import { enqueueWell } from './home';
import { AddPassageSheet } from './addPassage';
import { usePinned } from '../pins';

function MiniStars({ n, done }: { n: number; done: number }) {
  const k = Math.max(2, Math.min(n, 9)); const pts = Array.from({ length: k }, (_, i) => [4 + (i * 56) / (k - 1), 8 + ((i * 17 + 7) % 5) * 5]);
  return <svg width="64" height="36" viewBox="0 0 64 36" aria-hidden="true" style={{ flex: 'none' }}>{pts.slice(0, -1).map((p, i) => <line key={i} x1={p[0]} y1={p[1]} x2={pts[i + 1][0]} y2={pts[i + 1][1]} stroke="var(--dot)" strokeWidth=".75" opacity=".6" />)}{pts.map((p, i) => <circle key={i} cx={p[0]} cy={p[1]} r="2.6" fill={i < done ? 'var(--dot)' : 'var(--bg)'} stroke="var(--dot)" />)}</svg>;
}
let pinnedEntrancePlayed = false;

export function Wells() {
  const nav = useNav(); const pl = usePlayer(); const [draft, setDraft] = useState(false); const { pinned, isPinned, toggle } = usePinned();
  
  const [sel, setSel] = useState<Set<string> | null>(null); useBackLayer(sel !== null, () => setSel(null));
  const mine = useLiveQuery(() => db.wells.filter((w) => !w.deleted).toArray(), [], []); const items = useLiveQuery(() => db.items.toArray(), [], []); const prog = useLiveQuery(() => db.progress.toArray(), [], []);
  const hidden = useLiveQuery(() => getSetting<string[]>('hiddenStarters', []), [], [] as string[]);
  const listedStarters = useLiveQuery(() => getSetting<string[]>('playlistStarters', []), [], [] as string[]);
  const skins = useWellSkins();
  const [armed, setArmed] = useState<string | null>(null); const press = useRef<number | undefined>(undefined); const held = useRef(false);
  const endPress = () => window.clearTimeout(press.current);
  const removeWell = async (id: string, name: string) => {
    if (!await askConfirm(`Do you really want to remove “${name}”?`)) return;
    if (STARTER_WELLS.some((w) => w.id === id)) await setSetting('hiddenStarters', [...hidden, id]); else await deleteWell(id);
    if (isPinned(id)) toggle(id);
    setArmed(null);
  };
  const row = (id: string, name: string, n: number, mins: number, done: number, now: boolean) => (
    <div key={id} className="item" style={{ alignItems: 'center', position: 'relative', userSelect: 'none', WebkitTouchCallout: 'none', ...skinStyle(skins[id]) }}
      onPointerDown={() => { held.current = false; endPress(); press.current = window.setTimeout(() => { held.current = true; setArmed(id); }, 500); }}
      onPointerUp={endPress} onPointerLeave={endPress} onPointerCancel={endPress} onContextMenu={(e) => e.preventDefault()}
      onClickCapture={(e) => { if (held.current) { held.current = false; e.stopPropagation(); e.preventDefault(); } }}>
      {armed === id && <button className="icon-btn small" aria-label={`Remove ${name}`} style={{ position: 'absolute', top: 0, right: 0, zIndex: 2 }} onClick={() => void removeWell(id, name)}>✕</button>}
      <button style={{ all: 'unset', cursor: 'pointer', flex: 1, display: 'flex', alignItems: 'center', gap: 14, minWidth: 0 }} onClick={() => nav.go({ t: 'well', id })}><MiniStars n={n} done={done} /><div className="grow"><div className="well-name">{name}</div><div className="sm mut">{n} passages · {mins} min{done ? ` · ${Math.min(done, n)} listened` : ''}</div></div>{now && <span className="sm tx b">Playing</span>}</button>
      <button className="icon-btn plain" aria-pressed={isPinned(id)} aria-label={isPinned(id) ? `Unpin ${name}` : `Pin ${name}`} onClick={() => toggle(id)} style={{ opacity: isPinned(id) ? 1 : 0.55 }}><Icon n="pin" s={20} fill={isPinned(id)} /></button>
    </div>
  );
  const info = (id: string) => { if (hidden.includes(id)) return null; const m = mine.find((w) => w.id === id); if (m) { const its = items.filter((i) => i.wellId === id); return { name: m.name, n: its.length, mins: estimateItemsMinutes(its) }; } const st = STARTER_WELLS.find((w) => w.id === id); return st ? { name: st.name, n: st.items.length, mins: estimateMinutes(st) } : null; };
  // Once a starter well is claimed — pinned, saved as my well (a copy with this
  // sourceId), or added to my playlists — it leaves Starter wells so it is never
  // shown twice. Deleting the copy / removing it from playlists brings it back.
  const copiedStarters = new Set(mine.map((w) => w.sourceId).filter((x): x is string => !!x));
  const claimedStarters = new Set([...listedStarters, ...copiedStarters]);
  const pinnedRows = pinned.filter((id) => !copiedStarters.has(id) || !STARTER_WELLS.some((w) => w.id === id)).map((id) => { const i = info(id); return i ? row(id, i.name, i.n, i.mins, prog.find((p) => p.wellId === id)?.index ?? 0, pl.playing && pl.queue[0]?.wellId === id) : null; }).filter(Boolean);
  const animatePinned = pinnedRows.length > 0 && !pinnedEntrancePlayed;
  useEffect(() => { if (pinnedRows.length > 0) pinnedEntrancePlayed = true; }, [pinnedRows.length]);
  // A pinned well is shown once, in Pinned at the top, and leaves the lists below. While choosing wells to act on, every well stays in the list so it can be ticked.
  const yours = sel ? mine : mine.filter((w) => !isPinned(w.id));
  const starters = STARTER_WELLS.filter((w) => !isPinned(w.id) && !hidden.includes(w.id) && !claimedStarters.has(w.id));
  return (
    <div className="screen">
      {sel ? (
        <div className="row between" role="toolbar" aria-label="Selected wells"><button className="btn" onClick={() => setSel(null)}>Cancel</button><span className="b" role="status">{sel.size} selected</span><span className="row" style={{ gap: 8 }}><button className="btn" onClick={() => setSel(sel.size === mine.length ? new Set() : new Set(mine.map((w) => w.id)))}>{sel.size === mine.length ? 'Clear' : 'All'}</button><button className="btn primary" disabled={sel.size === 0} onClick={async () => { if (await askConfirm(`Delete ${sel.size} ${sel.size === 1 ? 'well' : 'wells'}? The passages stay in your other wells.`)) void deleteWells([...sel]).then(() => { nav.toast(`Deleted ${sel.size}`); setSel(null); }); }}>Delete</button></span></div>
      ) : (
        <div className="row between"><h1 className="sr-only">Wells</h1><span className="row" style={{ gap: 8 }}>{mine.length > 0 && <button className="btn" onClick={() => setSel(new Set())}>Select</button>}<button className="btn" onClick={nav.newWell}><Icon n="plus" s={20} />New well</button></span></div>
      )}
      {!sel && duplicateWellGroups(mine).length > 0 && <div className="sec row"><div className="grow"><div className="sm tx b">Repeated wells</div><div className="sm mut">{duplicateWellGroups(mine).reduce((n, g) => n + g.length - 1, 0)} wells share a name with another. Join them into one, keeping every passage.</div></div><button className="btn primary" onClick={() => void mergeDuplicateWells().then((n) => nav.toast(`Joined ${n} repeated ${n === 1 ? 'well' : 'wells'}`))}>Join</button></div>}
      {!sel && pinnedRows.length > 0 && <><div className="label" style={{ margin: '18px 0 4px' }}>Pinned</div><div className={animatePinned ? 'wells-stagger' : undefined}>{pinnedRows}</div></>}
      {!sel && <NotesSection />}
      {(yours.length > 0 || mine.length === 0) && <div className="label" style={{ margin: '18px 0 4px' }}>Yours</div>}
      {mine.length === 0 && <p className="mut sec">No wells of your own yet. Save a passage from search, copy a starter well, or make one from a feeling.</p>}
      {sel && yours.map((w) => { const on = sel.has(w.id); const n = items.filter((i) => i.wellId === w.id).length; return <button key={w.id} className="item" aria-pressed={on} style={{ width: '100%', textAlign: 'left', alignItems: 'center', outline: on ? '2px solid var(--acc)' : 'none' }} onClick={() => setSel((c) => { const x = new Set(c); if (x.has(w.id)) x.delete(w.id); else x.add(w.id); return x; })}><input type="checkbox" checked={on} readOnly tabIndex={-1} aria-hidden style={{ width: 22, height: 22 }} /><div className="grow"><div className="well-name">{w.name}</div><div className="sm mut">{n} passages</div></div></button>; })}
      {!sel && yours.map((w) => { const its = items.filter((i) => i.wellId === w.id); return row(w.id, w.name, its.length, estimateItemsMinutes(its), prog.find((p) => p.wellId === w.id)?.index ?? 0, pl.playing && pl.queue[0]?.wellId === w.id); })}
      <div className="sec row"><div className="grow"><div className="sm tx b">Suggested by AI</div><div className="well-name">Make a well from a feeling</div><div className="sm mut">Describe what you need. You review every passage.</div></div><button className="btn primary" onClick={() => setDraft(true)}>Start</button></div>
      {starters.length > 0 && <div className="label" style={{ margin: '18px 0 4px' }}>Starter wells</div>}
      {starters.map((w) => row(w.id, w.name, w.items.length, estimateMinutes(w), prog.find((p) => p.wellId === w.id)?.index ?? 0, pl.playing && pl.queue[0]?.wellId === w.id))}
      {!sel && hidden.length > 0 && <button className="btn" onClick={() => void setSetting('hiddenStarters', [])}>Restore removed starter wells</button>}
      {draft && <DraftSheet onClose={() => setDraft(false)} />}
    </div>
  );
}
function DraftSheet({ onClose }: { onClose: () => void }) {
  const nav = useNav(); const [goal, setGoal] = useState(''); const [busy, setBusy] = useState(false); const [out, setOut] = useState<{ name: string; description: string; refs: string[]; label: string } | null>(null); const [err, setErr] = useState('');
  const run = async () => {
    setBusy(true); setErr(''); setOut(null);
    try {
      if (api.apiUrl && (await currentSession()).session) { const r = await api.apiPost<{ name: string; description: string; refs: string[]; label: string }>('/v1/tapestry/well-draft', { goal }); setOut(r); return; }
    } catch { /* fall back to the on-device version below */ }
    const hit = wellsForText(goal)[0]; const w = STARTER_WELLS.find((x) => x.id === hit?.wellId);
    if (w) setOut({ name: w.name, description: w.description, refs: w.items.map((i) => i.ref), label: 'From curated wells' }); else setErr('We could not find passages for that. Try describing a feeling or a situation, like "worried about work".');
    setBusy(false);
  };
  return (
    <Sheet label="Make a well from a feeling" onClose={onClose}>
      <h2>Make a well from a feeling</h2>
      <textarea className="ta" aria-label="Describe what you need" placeholder="For example: I feel worried about a decision" value={goal} onChange={(e) => setGoal(e.target.value)} />
      {err && <p role="alert" className="error-text">{err}</p>}
      {out && <div className="stack"><div className="sm tx b">{out.label}</div><div className="well-name">{out.name}</div><p className="mut">{out.description}</p><p className="sm mut">{out.refs.length} passages · approximately {estimateItemsMinutes(out.refs.map((ref) => ({ ref })))} minutes of listening</p><p className="sm mut">{out.refs.map((r) => { const x = parseRefKey(r); return x ? formatReference(x) : r; }).join(' · ')}</p><button className="btn primary big" onClick={async () => { const id = await createWell(out.name, out.description, out.refs, 'ai'); onClose(); nav.go({ t: 'well', id }); }}>Create this well</button></div>}
      {!out && <button className="btn primary big" disabled={busy || goal.trim().length < 3} onClick={() => void run()}>{busy ? 'Finding passages…' : 'Find passages'}</button>}
    </Sheet>
  );
}
export function WellDetail({ id }: { id: string }) {
  const nav = useNav(); const pl = usePlayer(); const { isPinned, toggle } = usePinned(); const [w, setW] = useState<WellView | null>(null); const [guide, setGuide] = useState(false); const [share, setShare] = useState(false); const [add, setAdd] = useState(false);
  const skins = useWellSkins(); const [look, setLook] = useState(false); const [renaming, setRenaming] = useState<string | null>(null);
  const [pick, setPick] = useState<Set<string> | null>(null); useBackLayer(pick !== null, () => setPick(null));
  const stamp = useLiveQuery(() => db.items.where('wellId').equals(id).toArray(), [id], []);
  useEffect(() => { void wellView(id).then(setW); }, [id, stamp]);
  if (!w) return <div className="screen"><button className="icon-btn plain" aria-label="Back" onClick={nav.back}><Icon n="left" /></button><p className="mut">This well was not found.</p></div>;
  const playing = pl.playing && pl.queue[0]?.wellId === id;
  const listen = async () => {
    if (playing || (pl.queue[0]?.wellId === id && pl.progress > 0 && pl.progress < 1)) { player.toggle(); return; }
    unlockAudio();
    try {
      const first = await loadPassage(w.items[0]?.key ?? '');
      if (!first) {
        nav.toast('The Bible text is not available yet. Connect to the internet and try again.');
        return;
      }
      player.setMode({ silence: false });
      player.play([{
        key: first.key, title: first.title, text: first.text,
        wellId: w.id, wellName: w.name, index: 0,
      }]);
      nav.go({ t: 'player' });
      // Begin playback immediately; prepare the remaining passages in the background.
      for (let i = 1; i < w.items.length; i++) {
        try {
          const next = await loadPassage(w.items[i].key);
          if (next) player.append([{
            key: next.key, title: next.title, text: next.text,
            wellId: w.id, wellName: w.name, index: i,
          }], first.key);
        } catch (error) {
          console.error('[WellGems] Could not prepare the next Well passage', {
            wellId: w.id, passage: w.items[i].key, error,
          });
        }
      }
    } catch (error) {
      console.error('[WellGems] Could not start Well playback', {
        wellId: w.id, passage: w.items[0]?.key, error,
      });
      nav.toast('Could not load the passages. Check your connection and try again.');
    }
  };
  return (
    <div className="screen">
      <div className="row between"><button className="icon-btn plain" aria-label="Back" onClick={nav.back} style={{ marginLeft: -10 }}><Icon n="left" /></button><span><button className="icon-btn plain" aria-pressed={isPinned(id)} aria-label={isPinned(id) ? 'Unpin this well' : 'Pin this well'} onClick={() => toggle(id)} style={{ opacity: isPinned(id) ? 1 : 0.6 }}><Icon n="pin" fill={isPinned(id)} /></button>{!w.starter && <button className="btn" aria-label="Delete this well" onClick={async () => { if (await askConfirm(`Delete “${w.name}”? Its passages will be removed from this Well but remain in any other Wells that contain them.`)) { await deleteWell(id); nav.back(); } }}><Icon n="trash" s={18} />Delete well</button>}</span></div>
      <div style={{ marginTop: 6, ...skinStyle(skins[id]) }}><h1 className="h1" style={{ fontSize: 34 }}>{w.name}</h1></div>
      {!w.starter && (renaming === null
        ? <button className="btn" style={{ marginTop: 8 }} onClick={() => setRenaming(w.name)}>Rename well</button>
        : <div className="row" style={{ marginTop: 8, gap: 8 }}><input className="text-input grow" aria-label="Well name" value={renaming} autoFocus maxLength={80} onChange={(e) => setRenaming(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} /><button className="btn primary" disabled={!renaming.trim()} onClick={async () => { const n = await renameWell(id, renaming); if (n) { setW({ ...w, name: n }); nav.toast(`Renamed to ${n}`); } setRenaming(null); }}>Save name</button><button className="btn" onClick={() => setRenaming(null)}>Cancel</button></div>)}<p className="mut" style={{ marginTop: 8 }}>{w.intro ?? w.description}</p>
      <p className="sm mut" style={{ marginTop: 6 }}>{w.items.length} passages · {w.minutes} min{w.starter ? ' · editorial draft, every passage can be reviewed' : ''}</p>
      <div>
        <button className="btn primary big" onClick={() => void listen()}>{playing ? <PauseGlyph /> : <PlayGlyph />}{playing ? 'Pause' : 'Listen to this well'}</button>      
      </div>
      {/* Secondary well actions: one compact centred icon row (shared ActionIconRow).
          Tiny captions keep meaning visible on touch; tooltip + aria-label carry the
          full wording. Handlers and visibility rules unchanged from the pill row. */}
      <ActionIconRow label="Well actions" actions={[
        ...(w.items.length > 0 ? [{ key: 'download', label: 'Download audio for offline listening', caption: 'Download', icon: <Download size={22} />, onClick: async () => {
          try {
            nav.toast('Downloading audio. Keep the app open.');
            const list = [];
            for (let i = 0; i < w.items.length; i++) { const x = await loadPassage(w.items[i].key); if (!x) throw new Error('Some Scripture text could not be loaded.'); list.push({ key: x.key, title: x.title, text: x.text, wellId: w.id, wellName: w.name, index: i }); }
            await player.saveOffline(list, (done, total) => { if (done) nav.toast(`Downloaded ${done} of ${total}`); });
            nav.toast(`${w.name} is ready to play offline`);
          } catch (error) { nav.toast((error as Error).message || 'Download stopped. Tap again to continue.'); }
        } }] : []),
        ...(w.items.length > 0 ? [{ key: 'queue', label: 'Add to listening queue', caption: 'Queue', icon: <Icon n="list-plus" s={22} />, onClick: async () => { unlockAudio(); const hadQueue = player.get().queue.length > 0; if (w.starter) { const listed = await getSetting<string[]>('playlistStarters', []); if (!listed.includes(w.id)) await setSetting('playlistStarters', [...listed, w.id]); } nav.toast('In your playlists. Adding to the listening queue…'); try { const added = await enqueueWell(w); if (!added) { nav.toast('In your playlists. Nothing new was queued: it may already be there, or its Scripture is not available yet.'); return; } if (!hadQueue) nav.go({ t: 'player' }); else nav.toast(`${w.name} added to your listening queue`); } catch (error) { console.error('[WellGems] Could not add Well to listening queue', { wellId: w.id, error }); nav.toast('Could not add this Well to the listening queue. Check your connection and try again.'); } } }] : []),
        ...(w.items.length > 0 ? [{ key: 'share', label: 'Share to a vault', caption: 'Share', icon: <Icon n="share" s={22} />, onClick: () => setShare(true) }] : []),
        ...(!w.starter && !pick ? [{ key: 'add', label: 'Add a passage', caption: 'Add', icon: <Icon n="plus" s={22} />, onClick: () => setAdd(true) }] : []),
        ...(w.items.length > 0 ? [{ key: 'study', label: 'Study guide', caption: 'Study', icon: <Icon n="book" s={22} />, onClick: () => setGuide(true) }] : []),
        ...(!w.starter && !pick && w.items.length > 1 ? [{ key: 'select', label: 'Select passages to remove', caption: 'Select', icon: <Icon n="list-checks" s={22} />, pressed: false, onClick: () => setPick(new Set()) }] : []),
        ...(w.starter ? [{ key: 'save', label: 'Save as my well', caption: 'Save', icon: <Icon n="mark" s={22} />, onClick: async () => { const n = await copyStarter(id); if (n) { nav.toast('Saved to your wells'); nav.go({ t: 'well', id: n }); } } }] : []),
        { key: 'look', label: 'Change colour', caption: 'Look', icon: <Palette size={22} />, onClick: () => setLook((v) => !v) },
      ] as ActionIcon[]} />
      {look && <Swatches value={skins[id]} onPick={(n) => void setWellSkin(id, n)} />}
      {!w.starter && pick && <div className="row between" style={{ marginTop: 14 }} role="toolbar" aria-label="Selected passages"><button className="btn" onClick={() => setPick(null)}>Cancel</button><span className="b" role="status">{pick.size} selected</span><span className="row" style={{ gap: 8 }}><button className="btn" onClick={() => setPick(pick.size === w.items.length ? new Set() : new Set(w.items.map((i) => i.id!).filter(Boolean)))}>{pick.size === w.items.length ? 'Clear' : 'All'}</button><button className="btn primary" disabled={pick.size === 0} onClick={async () => { if (await askConfirm(`Remove ${pick.size} ${pick.size === 1 ? 'passage' : 'passages'} from “${w.name}”?`)) void removeItems(id, [...pick]).then(() => { nav.toast(`Removed ${pick.size}`); setPick(null); }); }}>Remove</button></span></div>}
      {!w.starter && w.items.length === 0 && <div className="well-empty wells-rise-in" role="region" aria-label="Empty well"><WellIllustration /><h2>This well is quiet.</h2><p className="mut">Give it a first passage to return to. You can add one from Scripture search or choose a passage now.</p><button className="btn primary" onClick={() => setAdd(true)}><Icon n="plus" s={20} />Add a passage</button></div>}
      {w.starter && <p className="sm mut" style={{ marginTop: 12 }}>This is a starter well. Tap the Save icon to make your own copy, where you can add, remove and reorder passages.</p>}
      <div style={{ marginTop: 16 }}>{w.items.map((it, i) => { const r = parseRefKey(it.key); return (
        <div key={it.key} data-well-item={it.id} className="item" style={{ alignItems: 'flex-start', outline: pick && it.id && pick.has(it.id) ? '2px solid var(--acc)'  : 'none' }}>
          {pick && it.id && <input type="checkbox" aria-label={`Select ${r ? formatReference(r) : it.key}`} checked={pick.has(it.id)} onChange={() => setPick((c) => { const x = new Set(c); if (x.has(it.id!)) x.delete(it.id!); else x.add(it.id!); return x; })} style={{ width: 22, height: 22, marginTop: 2 }} />}
          <button style={{ all: 'unset', cursor: 'pointer', flex: 1, display: 'flex', gap: 14 }} onClick={(e) => { if (pick && it.id) setPick((c) => { const x = new Set(c); if (x.has(it.id!)) x.delete(it.id!); else x.add(it.id!); return x; }); else { const title = e.currentTarget.querySelector('.t') as HTMLElement | null; if (title) title.style.viewTransitionName = sharedTransitionName('passage-title', it.key); nav.go({ t: 'passage', key: it.key, wellId: id }); } }}><span className="no" style={{ fontWeight: 700, color: 'var(--mut)', width: 28 }}>{String(i + 1).padStart(2, '0')}</span><span><span className="t">{r ? formatReference(r) : it.key}</span>{it.link && <span className="sm tx" style={{ display: 'block' }}>{LINK_LABEL[it.link as keyof typeof LINK_LABEL]}</span>}{it.note && <span className="sm mut" style={{ display: 'block' }}>{it.note}</span>}</span></button>
          {!w.starter && it.id && !pick && <span className="row" style={{ gap: 0 }}>
            <button className="icon-btn plain" aria-label={`Drag to reposition ${r ? formatReference(r) : it.key}`} title="Drag to reposition" onPointerDown={(event) => startReorder(event, event.currentTarget.closest<HTMLElement>('[data-well-item]'), (from, to) => { const target = w.items[to]?.id; if (w.items[from]?.id && target) void moveItemTo(id, it.id!, target); })} style={{ touchAction: 'none', cursor: 'grab', opacity: 0.65 }}><Icon n="grip-vertical" s={20} /></button>
            <button className="icon-btn plain" aria-label={`Delete ${r ? formatReference(r) : 'passage'} from this well`} title="Remove passage from this Well" onClick={async () => { if (await askConfirm(`Remove ${r ? formatReference(r) : it.key} from “${w.name}”?`)) void removeItem(it.id!); }}><Icon n="trash" s={20} /></button>
          </span>}
        </div>); })}</div>
      {add && <AddPassageSheet wellId={id} wellName={w.name} have={w.items.map((i) => i.key)} onClose={() => setAdd(false)} />}
      {guide && <GuideSheet well={w} onClose={() => setGuide(false)} />}
      {share && <ShareWellSheet well={w} onClose={() => setShare(false)} />}
    </div>
  );
}

/** Pro: a study guide or talk outline from the passages in a well. The questions may be AI-suggested; the verses are always the app's own text, word for word. */
function GuideSheet({ well, onClose }: { well: WellView; onClose: () => void }) {
  const nav = useNav(); const plan = usePlan(); const tr = useTranslation(); const pro = hasFeature(plan, 'sermon_generator');
  const keys = well.items.map((i) => i.key);
  const [kind, setKind] = useState<GuideKind>('study'); const [pick, setPick] = useState<string[]>(keys.slice(0, MAX_GUIDE_PASSAGES));
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(''); const [out, setOut] = useState<StudyGuide | null>(null); const [texts, setTexts] = useState<Record<string, Passage | null>>({});
  const titleOf = (k: string) => { const r = parseRefKey(k); return r ? formatReference(r) : k; };
  const toggle = (k: string) => setPick((cur) => (cur.includes(k) ? cur.filter((x) => x !== k) : cur.length >= MAX_GUIDE_PASSAGES ? cur : [...cur, k]));
  const make = async () => {
    setBusy(true); setErr('');
    try {
      const g = await api.apiPost<StudyGuide>('/v1/tapestry/study-guide', { refs: keys.filter((k) => pick.includes(k)), kind, title: well.name });
      const t: Record<string, Passage | null> = {};
      for (const s of g.sections) for (const k of s.refs) if (!(k in t)) t[k] = await loadPassage(k);
      setTexts(t); setOut(g);
    } catch (e) { setErr(e instanceof Error ? e.message : 'Could not make the guide. Try again.'); } finally { setBusy(false); }
  };
  const plain = () => out ? guideToText(out, Object.fromEntries(Object.entries(texts).map(([k, p]) => [k, p?.text ?? ''])), tr.abbreviation) : '';
  const copy = async () => { try { await navigator.clipboard.writeText(plain()); nav.toast('Copied'); } catch { nav.toast('Could not copy'); } };
  const share = async () => { try { if (navigator.share) await navigator.share({ title: out?.title, text: plain() }); else await copy(); } catch { /* the person closed the share sheet */ } };
  return (
    <Sheet label="Study guide" onClose={onClose}>
      <h2>Study guide</h2>
      {!pro ? (
        <>
          <p className="mut">Turn the passages in this well into a group study or a talk outline, with questions to think about. Included with Pro.</p>
          <button className="btn primary big" onClick={() => { onClose(); openPlans(); }}>See plans</button>
        </>
      ) : !out ? (
        <>
          <div className="pills" role="group" aria-label="What to make">{(Object.keys(GUIDE_KINDS) as GuideKind[]).map((g) => <button key={g} type="button" className="pill" aria-pressed={kind === g} onClick={() => setKind(g)}>{GUIDE_KINDS[g].label}</button>)}</div>
          <p className="sm mut">{GUIDE_KINDS[kind].blurb}</p>
          <div className="label" style={{ margin: '14px 0 4px' }}>Passages to include ({pick.length} of {Math.min(keys.length, MAX_GUIDE_PASSAGES)} chosen)</div>
          {keys.length > MAX_GUIDE_PASSAGES && <p className="sm mut">A guide can hold up to {MAX_GUIDE_PASSAGES} passages.</p>}
          {keys.map((k) => <label key={k} className="check"><input type="checkbox" checked={pick.includes(k)} onChange={() => toggle(k)} /> {titleOf(k)}</label>)}
          {err && <p role="alert" className="up-error">{err}</p>}
          <button className="btn primary big" style={{ marginTop: 12 }} disabled={busy || pick.length === 0} onClick={() => void make()}>{busy ? 'Making your guide…' : 'Make the guide'}</button>
          <p className="sm mut" style={{ marginTop: 8 }}>The questions may be suggested by AI. The Scripture is never written by AI: it is the text from your own Bible, word for word.</p>
        </>
      ) : (
        <>
          <p className="sm mut">{GUIDE_KINDS[out.kind].label} · {out.label}</p>
          <h3 className="guide-title">{out.title}</h3>
          {out.opening.length > 0 && <div className="sec"><div className="b">To begin</div><ul className="guide-q">{out.opening.map((q) => <li key={q}>{q}</li>)}</ul></div>}
          {out.sections.map((s, i) => (
            <div key={s.heading + i} className="sec">
              <div className="b">{i + 1}. {s.heading}</div>
              {s.refs.map((k) => <div key={k}><div className="sm tx">{titleOf(k)} · {tr.abbreviation}</div>{texts[k] ? <p className="read" style={{ fontSize: 18, margin: '4px 0 8px' }}>{texts[k]!.verses.map((v) => <span key={v.n}>{texts[k]!.verses.length > 1 && <sup>{v.n}</sup>}{v.text} </span>)}</p> : <p className="sm mut">This passage is not on this device yet. Connect once to save it.</p>}</div>)}
              <ul className="guide-q">{s.questions.map((q) => <li key={q}>{q}</li>)}</ul>
            </div>
          ))}
          {out.closing.length > 0 && <div className="sec"><div className="b">To close</div><ul className="guide-q">{out.closing.map((q) => <li key={q}>{q}</li>)}</ul></div>}
          <ActionIconRow label="Study guide actions" actions={[{ key: 'copy', label: 'Copy as text', caption: 'Copy', primary: true, icon: <Icon n="copy" s={22} />, onClick: () => void copy() }, { key: 'share', label: 'Share', caption: 'Share', icon: <Icon n="share" s={22} />, onClick: () => void share() }, { key: 'change', label: 'Change passages', caption: 'Change', icon: <Icon n="refresh" s={22} />, onClick: () => setOut(null) }]} />
          <DraftBox refs={out.sections.flatMap((s) => s.refs)} title={well.name} texts={texts} translation={tr.abbreviation} />
          <p className="sm mut" style={{ marginTop: 8 }}>{out.source === 'ai' ? 'Questions were suggested by AI. ' : ''}The Scripture text is not AI-written. {tr.notice}</p>
        </>
      )}
    </Sheet>
  );
}
/** Pro: an AI-written first draft of a message from the same passages. The verses are the app's own text, word for word; only the writing around them is AI. */
function DraftBox({ refs, title, texts, translation }: { refs: string[]; title: string; texts: Record<string, Passage | null>; translation: string }) {
  const nav = useNav();
  const [tone, setTone] = useState<DraftTone>('pastoral'); const [length, setLength] = useState<DraftLength>('short');
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(''); const [draft, setDraft] = useState<SermonDraft | null>(null);
  const titleOf = (k: string) => { const r = parseRefKey(k); return r ? formatReference(r) : k; };
  const make = async () => {
    setBusy(true); setErr('');
    try { setDraft(await api.apiPost<SermonDraft>('/v1/tapestry/sermon-draft', { refs, title, tone, length })); }
    catch (e) { setErr(e instanceof Error ? e.message : 'Could not write the draft. Try again.'); } finally { setBusy(false); }
  };
  const plain = () => draft ? draftToText(draft, Object.fromEntries(Object.entries(texts).map(([k, p]) => [k, p?.text ?? ''])), translation) : '';
  const copy = async () => { try { await navigator.clipboard.writeText(plain()); nav.toast('Copied'); } catch { nav.toast('Could not copy'); } };
  const share = async () => { try { if (navigator.share) await navigator.share({ title: draft?.title, text: plain() }); else await copy(); } catch { /* the person closed the share sheet */ } };
  return (
    <div className="sec">
      <div className="row between"><span className="b">Message draft</span><span className="sm tx">AI</span></div>
      {!draft ? (
        <>
          <p className="sm mut">Write a first draft of a message from these passages. {DRAFT_LABEL}</p>
          <div className="pills" role="group" aria-label="Tone" style={{ marginTop: 8 }}>{([['pastoral', 'Pastoral'], ['teaching', 'Teaching']] as const).map(([v, l]) => <button key={v} type="button" className="pill" aria-pressed={tone === v} onClick={() => setTone(v)}>{l}</button>)}</div>
          <div className="pills" role="group" aria-label="Length" style={{ marginTop: 8 }}>{([['short', 'Short, about 450 words'], ['medium', 'Longer, about 800 words']] as const).map(([v, l]) => <button key={v} type="button" className="pill" aria-pressed={length === v} onClick={() => setLength(v)}>{l}</button>)}</div>
          {err && <p role="alert" className="up-error" style={{ marginTop: 8 }}>{err}</p>}
          <button className="btn" style={{ marginTop: 10 }} disabled={busy} onClick={() => void make()}>{busy ? 'Writing your draft…' : 'Write a draft'}</button>
        </>
      ) : (
        <>
          <p className="sm tx" role="status">{draft.label}</p>
          <h3 className="guide-title">{draft.title}</h3>
          {draft.intro && <p>{draft.intro}</p>}
          {draft.sections.map((s, i) => (
            <div key={s.heading + i} style={{ marginTop: 12 }}>
              <div className="b">{i + 1}. {s.heading}</div>
              {s.refs.map((k) => <div key={k}><div className="sm tx">{titleOf(k)} · {translation}</div>{texts[k] && <p className="read" style={{ fontSize: 18, margin: '4px 0 8px' }}>{texts[k]!.verses.map((v) => <span key={v.n}>{texts[k]!.verses.length > 1 && <sup>{v.n}</sup>}{v.text} </span>)}</p>}</div>)}
              {s.body && <p>{s.body}</p>}
            </div>
          ))}
          {draft.closing && <p style={{ marginTop: 12 }}>{draft.closing}</p>}
          <ActionIconRow label="Draft actions" actions={[{ key: 'copy', label: 'Copy draft', caption: 'Copy', primary: true, icon: <Icon n="copy" s={22} />, onClick: () => void copy() }, { key: 'share', label: 'Share', caption: 'Share', icon: <Icon n="share" s={22} />, onClick: () => void share() }, { key: 'another', label: 'Write another draft', caption: 'Rewrite', icon: <Icon n="refresh" s={22} />, onClick: () => setDraft(null) }]} />
          <p className="sm mut" style={{ marginTop: 8 }}>The Scripture text above is not AI-written. The rest of this draft is.</p>
        </>
      )}
    </div>
  );
}
export function SaveSheet({ keys, onClose }: { keys: string[]; onClose: () => void }) {
  const nav = useNav(); const mine = useLiveQuery(() => db.wells.filter((w) => !w.deleted).toArray(), [], []); const [name, setName] = useState('');
  return (
    <Sheet label="Save to a well" onClose={onClose}>
      <h2>Save to a well</h2>
      {mine.length === 0 && <p className="mut">You have no wells yet. Name one below and the passage goes straight into it.</p>}
      {mine.map((w) => <button key={w.id} type="button" className="item" aria-label={`Save to ${w.name}`} onClick={async () => { try { let n = 0; for (const k of keys) if (await addToWell(w.id, k)) n++; onClose(); nav.toast(n ? `Saved to ${w.name}` : `Already in ${w.name}`); } catch { nav.toast('Could not save. Try again.'); } }}><span className="well-name grow">{w.name}</span><Icon n="plus" s={22} /></button>)}
      <label className="field">New well<input className="text-input" placeholder="Name your well" value={name} onChange={(e) => setName(e.target.value)} /></label>
      <button className="btn primary big" disabled={!name.trim()} onClick={async () => { await createWell(name, '', keys); onClose(); nav.toast(`Saved to ${name.trim()}`); }}>Create and save</button>
    </Sheet>
  );
}
export function NewWellSheet({ onClose }: { onClose: () => void }) {
  const nav = useNav(); const [name, setName] = useState('');
  return (
    <Sheet label="New well" onClose={onClose}>
      <h2>New well</h2><label className="field">Name<input className="text-input" placeholder="For example: Verses for courage" value={name} onChange={(e) => setName(e.target.value)} /></label>
      <button className="btn primary big" disabled={!name.trim()} onClick={async () => { const id = await createWell(name); onClose(); nav.go({ t: 'well', id }); }}>Create well</button>
    </Sheet>
  );
}
