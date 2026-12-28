import { sendShare } from '@wells/ui';
import { AtSign } from 'lucide-react';
import { askConfirm, askText } from '@wells/ui';
import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { BookOpen, ChevronLeft, ChevronRight, Copy, KeyRound, Lock, Share2, Trash2, Unlock as LockOpen } from 'lucide-react';
import { Sheet, ActionIconRow, type ActionIcon } from '@wells/ui';
import { formatReference, parseRefKey } from '@wells/scripture';
import { db, getSetting, setSetting } from '../db';
import { useNav } from '../nav';
import { removeNotes } from '../notesSync';
import { FolderTags, allFolders, fileNote, saveFolders, useFolders } from '../folders';
import { Swatches, skinStyle } from '../skins';
import { FolderInput, MoreVertical, NotebookPen } from 'lucide-react';
import { FolderPlus, Palette, Pencil } from 'lucide-react';
import { uid } from '@wells/offline';

const hash = async (pin: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`tapestry:${pin}`)))).map((b) => b.toString(16).padStart(2, '0')).join('');
const title = (ref: string) => { const r = parseRefKey(ref); return r ? formatReference(r) : ref; };

/** A closed box on the Wells tab. Nothing from the notes shows until it is opened. */
export function NotesSection() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="sec row" style={{ width: '100%', textAlign: 'left', alignItems: 'center', gap: 12, marginTop: 18, cursor: 'pointer', color: 'inherit', font: 'inherit' }} onClick={() => setOpen(true)}>
        <Lock size={20} aria-hidden />
        <span className="grow"><span className="well-name" style={{ display: 'block' }}>Private notes</span><span className="sm mut">Your reflections. Tap to open.</span></span>
        <ChevronRight size={18} aria-hidden />
      </button>
      {open && <NotesVault onClose={() => setOpen(false)} />}
    </>
  );
}

// Unmounts on close, so a locked box asks for the PIN every time.
function NotesVault({ onClose }: { onClose: () => void }) {
  const nav = useNav();
  const notes = useLiveQuery(async () => (await db.notes.toArray()).sort((a, b) => b.updatedAt - a.updatedAt), [], []);
  const lock = useLiveQuery(() => getSetting<string>('notesPin', ''), [], null);
  const [open, setOpen] = useState(false); const [shown, setShown] = useState<string | null>(null);
  const [pin, setPin] = useState(''); const [setting, setSettingPin] = useState(false);
  const locked = !!lock && !open;
  const folders = useFolders(); const [at, setAt] = useState('other'); const [inside, setInside] = useState(false); const [painting, setPainting] = useState(false); const [menu, setMenu] = useState<string | null>(null); const [moving, setMoving] = useState(false);
  const here = allFolders(folders).find((x) => x.id === at);
  const inHere = notes.filter((n) => (folders.list.some((x) => x.id === folders.of[n.id]) ? folders.of[n.id] : 'other') === at);
  const newFolder = async () => { const name = (await askText('Folder name'))?.trim(); if (!name) return; const id = uid(); void saveFolders((f) => ({ ...f, list: [...f.list, { id, name }] })); };
  const rename = async () => { const name = (await askText('Rename folder', here?.name))?.trim(); if (name) void saveFolders((f) => ({ ...f, list: f.list.map((x) => (x.id === at ? { ...x, name } : x)) })); };
  const removeFolder = async () => { if (!await askConfirm(`Delete “${here?.name}”? Its notes move to Other.`)) return; void saveFolders((f) => ({ ...f, list: f.list.filter((x) => x.id !== at) })); setAt('other'); setInside(false); };
  const paint = (skin: string) => void saveFolders((f) => (at === 'other' ? { ...f, otherSkin: skin } : { ...f, list: f.list.map((x) => (x.id === at ? { ...x, skin } : x)) }));
  const valid = /^\d{4,6}$/.test(pin);
  const unlock = async () => { if ((await hash(pin)) === lock) { setOpen(true); setPin(''); } else nav.toast('Wrong PIN'); };
  const save = async () => { const h = await hash(pin); setOpen(true); await setSetting('notesPin', h); setPin(''); setSettingPin(false); };
  const forgot = async () => { if (!await askConfirm('Forgot PIN? This permanently DELETES all your notes, on all your devices, and removes the lock.')) return; await removeNotes(notes.map((n) => n.id)); await setSetting('notesPin', ''); };
  const copy = async (text: string) => { try { await navigator.clipboard.writeText(text); nav.toast('Copied'); } catch { nav.toast('Could not copy'); } };
  const share = async (text: string) => { if (!navigator.share) return copy(text); try { await navigator.share({ text }); } catch { /* cancelled */ } };
  const action = (key: string, caption: string, label: string, icon: ActionIcon['icon'], onClick: () => void, disabled?: boolean): ActionIcon => ({ key, caption, label, icon, onClick, disabled });
  const input = <input className="input" type="password" inputMode="numeric" maxLength={6} placeholder="4–6 digit PIN" aria-label="PIN" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} />;
  return (
    <Sheet label="Private notes" className="full-sheet" onClose={onClose}>
      <h2>Private notes</h2>
      {lock === null ? null : locked ? <>
        {input}
        <ActionIconRow label="Unlock notes" align="start" actions={[
          action('unlock', 'Unlock', 'Unlock notes', <LockOpen size={22} />, () => void unlock(), !valid),
          action('forgot', 'Forgot', 'Forgot PIN', <KeyRound size={22} />, () => void forgot()),
        ]} />
      </> : <>
        <ActionIconRow label="Notes lock" align="start" actions={[
          lock ? action('remove', 'Remove lock', 'Remove PIN lock', <LockOpen size={22} />, async () => { if (await askConfirm('Remove the PIN lock?')) void setSetting('notesPin', ''); })
            : action('add', 'Add lock', 'Add a PIN lock', <Lock size={22} />, () => setSettingPin((v) => !v)),
        ]} />
        {setting && !lock && <>{input}<ActionIconRow label="Save PIN" align="start" actions={[action('set', 'Set PIN', 'Save this PIN', <KeyRound size={22} />, () => void save(), !valid)]} /></>}
        {!inside && <><div role="group" aria-label="Folders" style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 12, margin: '14px 0 6px' }}>
          {allFolders(folders).map((f) => { const skin = skinStyle(f.skin); const bg = (skin.background as string) ?? 'var(--soft)'; return (
            <button key={f.id} type="button" aria-pressed={at === f.id} onClick={() => { setAt(f.id); setInside(true); setPainting(false); setShown(null); setMenu(null); }} style={{ all: 'unset', cursor: 'pointer', display: 'block', textAlign: 'center' }}>
              <span aria-hidden style={{ display: 'block', width: '45%', height: 10, borderRadius: '8px 10px 0 0', background: bg }} />
              <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: 68, borderRadius: '0 12px 12px 12px', background: bg, color: skin.color ?? 'var(--ink)', fontWeight: 700, fontSize: 20, boxShadow: 'inset 0 6px 0 rgba(255,255,255,.18), 0 6px 14px rgba(0,0,0,.2)', outline: 'none' }}>{notes.filter((n) => (folders.list.some((x) => x.id === folders.of[n.id]) ? folders.of[n.id] : 'other') === f.id).length}</span>
              <span className="sm" style={{ display: 'block', marginTop: 6, fontWeight: 600 }}>{f.name}</span>
            </button>); })}
        </div>
        <ActionIconRow label="Folders" align="start" actions={[action('new', 'New folder', 'Create a folder', <FolderPlus size={22} />, newFolder)]} /></>}
        {inside && <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8 }}>
            <button type="button" className="icon-btn plain" aria-label="Back to folders" onClick={() => { setInside(false); setPainting(false); }}><ChevronLeft size={22} /></button>
            <h3 style={{ margin: 0, padding: '6px 14px', ...skinStyle(here?.skin) }}>{here?.name}</h3>
          </div>
          <ActionIconRow label="Folder actions" align="start" actions={[
            action('colour', 'Colour', 'Change folder colour', <Palette size={22} />, () => setPainting((v) => !v)),
            ...(at !== 'other' ? [action('rename', 'Rename', 'Rename folder', <Pencil size={22} />, rename), action('drop', 'Delete', 'Delete folder', <Trash2 size={22} />, removeFolder)] : []),
          ]} />
        {painting && <Swatches value={here?.skin} onPick={paint} />}
        {inHere.length === 0 && <p className="sm mut">Nothing in here yet.</p>}
        {inHere.map((n) => { const text = `${title(n.ref)}\n\n${n.body}`; const openNow = shown === n.id; return (
          <article key={n.id} style={{ border: '1px solid var(--line)', background: 'var(--surf)', borderRadius: 20, padding: 14, marginTop: 10 }}>
            <div style={{ display: 'flex', gap: 14, alignItems: 'flex-start' }}>
              <span aria-hidden style={{ width: 52, height: 64, flex: 'none', borderRadius: 10, display: 'grid', placeItems: 'center', background: 'var(--soft)', ...skinStyle(here?.skin) }}><NotebookPen size={20} /></span>
              <button type="button" aria-expanded={openNow} onClick={() => { setShown(openNow ? null : n.id); setMenu(null); }} style={{ all: 'unset', cursor: 'pointer', flex: 1, minWidth: 0 }}>
                <span className="well-name" style={{ display: 'block' }}>{title(n.ref)}</span>
                <span className="sm mut" style={{ display: 'block' }}>{new Date(n.updatedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}</span>
                <span style={{ display: 'block', marginTop: 4, whiteSpace: openNow ? 'pre-wrap' : 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{n.body}</span>
              </button>
              <button type="button" className="icon-btn plain" aria-label="Note options" aria-expanded={menu === n.id} onClick={() => { setMenu(menu === n.id ? null : n.id); setMoving(false); }}><MoreVertical size={20} /></button>
            </div>
            {menu === n.id && <>
              <ActionIconRow label="Note actions" align="start" actions={[
                action('share', 'Share', 'Share outside the app', <Share2 size={22} />, () => void share(text)),
                action('send', 'To user', 'Share with a username', <AtSign size={22} />, async () => { const to = await askText('Their username'); if (!to?.trim()) return; try { await sendShare(to, title(n.ref), n.body, n.ref); nav.toast('Invitation sent'); } catch (e) { nav.toast((e as Error).message); } }),
                action('copy', 'Copy', 'Copy note', <Copy size={22} />, () => void copy(text)),
                action('move', 'Move', 'Move to a folder', <FolderInput size={22} />, () => setMoving((v) => !v)),
                action('passage', 'Passage', 'Open the passage', <BookOpen size={22} />, () => { onClose(); nav.go({ t: 'passage', key: n.ref }); }),
                action('delete', 'Delete', 'Delete note', <Trash2 size={22} />, async () => { if (await askConfirm('Delete this note?')) void removeNotes([n.id]); }),
              ]} />
              {moving && <FolderTags value={at} onChange={(id) => { void fileNote(n.id, id); setMenu(null); }} />}
            </>}
          </article>); })}
        </>}
      </>}
    </Sheet>
  );
}
