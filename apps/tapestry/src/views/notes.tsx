import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { BookOpen, ChevronRight, Copy, KeyRound, Lock, Share2, Trash2, Unlock as LockOpen } from 'lucide-react';
import { Sheet, ActionIconRow, type ActionIcon } from '@wells/ui';
import { formatReference, parseRefKey } from '@wells/scripture';
import { db, getSetting, setSetting } from '../db';
import { useNav } from '../nav';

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
  const valid = /^\d{4,6}$/.test(pin);
  const unlock = async () => { if ((await hash(pin)) === lock) { setOpen(true); setPin(''); } else nav.toast('Wrong PIN'); };
  const save = async () => { const h = await hash(pin); setOpen(true); await setSetting('notesPin', h); setPin(''); setSettingPin(false); };
  const forgot = async () => { if (!confirm('Forgot PIN? This permanently DELETES all your notes and removes the lock.')) return; await db.notes.clear(); await setSetting('notesPin', ''); };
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
          lock ? action('remove', 'Remove lock', 'Remove PIN lock', <LockOpen size={22} />, () => { if (confirm('Remove the PIN lock?')) void setSetting('notesPin', ''); })
            : action('add', 'Add lock', 'Add a PIN lock', <Lock size={22} />, () => setSettingPin((v) => !v)),
        ]} />
        {setting && !lock && <>{input}<ActionIconRow label="Save PIN" align="start" actions={[action('set', 'Set PIN', 'Save this PIN', <KeyRound size={22} />, () => void save(), !valid)]} /></>}
        {notes.length === 0 && <p className="sm mut">Your notes and reflections will appear here.</p>}
        {notes.map((n) => { const text = `${title(n.ref)}\n\n${n.body}`; return (
          <div key={n.id} className="item" style={{ display: 'block' }}>
            <button style={{ all: 'unset', cursor: 'pointer', display: 'block', width: '100%' }} aria-expanded={shown === n.id} onClick={() => setShown(shown === n.id ? null : n.id)}>
              <div className="well-name">{title(n.ref)}</div>
              <div className="sm mut" style={shown === n.id ? { whiteSpace: 'pre-wrap' } : { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{n.body}</div>
            </button>
            {shown === n.id && <ActionIconRow label="Note actions" align="start" actions={[
              action('share', 'Share', 'Share note', <Share2 size={22} />, () => void share(text)),
              action('copy', 'Copy', 'Copy note', <Copy size={22} />, () => void copy(text)),
              action('passage', 'Passage', 'Open the passage', <BookOpen size={22} />, () => { onClose(); nav.go({ t: 'passage', key: n.ref }); }),
              action('delete', 'Delete', 'Delete note', <Trash2 size={22} />, () => { if (confirm('Delete this note?')) void db.notes.delete(n.id); }),
            ]} />}
          </div>); })}
      </>}
    </Sheet>
  );
}
