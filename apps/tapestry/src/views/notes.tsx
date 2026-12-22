import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { formatReference, parseRefKey } from '@wells/scripture';
import { db, getSetting, setSetting } from '../db';
import { useNav } from '../nav';

const hash = async (pin: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`tapestry:${pin}`)))).map((b) => b.toString(16).padStart(2, '0')).join('');

/** Personal notes and reflections, with an optional 4–6 digit screen lock. */
export function NotesSection() {
  const nav = useNav();
  const notes = useLiveQuery(async () => (await db.notes.toArray()).sort((a, b) => b.updatedAt - a.updatedAt), [], []);
  const lock = useLiveQuery(() => getSetting<string>('notesPin', ''), [], null);
  const [open, setOpen] = useState(false); const [all, setAll] = useState(false); const [shown, setShown] = useState<string | null>(null);
  const [pin, setPin] = useState(''); const [setting, setSettingPin] = useState(false);
  if (lock === null) return null;
  const locked = !!lock && !open;
  const valid = /^\d{4,6}$/.test(pin);
  const unlock = async () => { if ((await hash(pin)) === lock) { setOpen(true); setPin(''); } else nav.toast('Wrong PIN'); };
  const save = async () => { await setSetting('notesPin', await hash(pin)); setPin(''); setSettingPin(false); setOpen(false); };
  const forgot = async () => { if (!confirm('Forgot PIN? This permanently DELETES all your notes and removes the lock.')) return; await db.notes.clear(); await setSetting('notesPin', ''); };
  const title = (ref: string) => { const r = parseRefKey(ref); return r ? formatReference(r) : ref; };
  const copy = async (text: string) => { try { await navigator.clipboard.writeText(text); nav.toast('Copied'); } catch { nav.toast('Could not copy'); } };
  const share = async (text: string) => { if (!navigator.share) return copy(text); try { await navigator.share({ text }); } catch { /* cancelled */ } };
  const input = <input className="input" type="password" inputMode="numeric" maxLength={6} placeholder="4–6 digit PIN" aria-label="PIN" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} />;
  return (
    <section aria-label="Personal notes">
      <div className="row between" style={{ margin: '18px 0 4px' }}>
        <span className="label">Personal notes</span>
        {!locked && <button className="btn" onClick={() => { if (!lock) setSettingPin((v) => !v); else if (confirm('Remove the PIN lock?')) void setSetting('notesPin', ''); }}>{lock ? 'Remove lock' : 'Add lock'}</button>}
        {!!lock && open && <button className="btn" onClick={() => setOpen(false)}>Lock now</button>}
      </div>
      {locked ? <div className="row" style={{ gap: 8 }}>{input}<button className="btn primary" disabled={!valid} onClick={() => void unlock()}>Unlock</button><button className="btn" onClick={() => void forgot()}>Forgot?</button></div> : <>
        {setting && <div className="row" style={{ gap: 8 }}>{input}<button className="btn primary" disabled={!valid} onClick={() => void save()}>Set PIN</button></div>}
        {notes.length === 0 && <p className="sm mut">Your notes and reflections will appear here.</p>}
        {(all ? notes : notes.slice(0, 4)).map((n) => { const text = `${title(n.ref)}\n\n${n.body}`; return (
          <div key={n.id} className="item" style={{ display: 'block' }}>
            <button style={{ all: 'unset', cursor: 'pointer', display: 'block', width: '100%' }} aria-expanded={shown === n.id} onClick={() => setShown(shown === n.id ? null : n.id)}>
              <div className="well-name">{title(n.ref)}</div>
              <div className="sm mut" style={shown === n.id ? { whiteSpace: 'pre-wrap' } : { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{n.body}</div>
            </button>
            {shown === n.id && <div className="row" style={{ gap: 8, marginTop: 8, flexWrap: 'wrap' }}><button className="btn" onClick={() => void share(text)}>Share</button><button className="btn" onClick={() => void copy(text)}>Copy</button><button className="btn" onClick={() => nav.go({ t: 'passage', key: n.ref })}>Passage</button><button className="btn" onClick={() => { if (confirm('Delete this note?')) void db.notes.delete(n.id); }}>Delete</button></div>}
          </div>); })}
        {notes.length > 4 && <button className="btn" onClick={() => setAll(!all)}>{all ? 'Show less' : `View all ${notes.length}`}</button>}
      </>}
    </section>
  );
}
