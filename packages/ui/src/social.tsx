import { useEffect, useState } from 'react';
import { Bell, X } from 'lucide-react';
import { Select } from './Select.tsx';
import { Sheet } from './Sheet.tsx';
import { createPortal } from 'react-dom';
import './notice.css';

export type NotifState = 'seen' | 'read' | 'dismissed';
export interface Share { id: string; from: string; title: string; body: string; ref: string; status: 'pending' | 'accepted'; at: number; state?: NotifState | null }
export interface Notice { id: string; title: string; body: string; at: number; state?: NotifState | null }
export interface Me { name: string; email: string; notices: Notice[]; birthYear: number | null; birthMonth: number | null; username: string | null; nextChange: number; shares: Share[] }
export interface SocialApi { get: () => Promise<Me>; put: (b: object) => Promise<unknown>; post: (path: string, b: object) => Promise<unknown>; accept?: (s: Share) => Promise<void> }

let api: SocialApi | null = null, me: Me | null = null;
const listeners = new Set<() => void>();
let reading: Notice | null = null;
// Notification state (seen/read/dismissed) lives on the server, keyed by event id,
// so it survives boot, login, refresh and device changes. localStorage is only a
// same-device cache/dedupe layer; the in-memory set only guards this session.
const STATE_KEY = 'notifState';
const RANK: Record<NotifState, number> = { seen: 1, read: 2, dismissed: 2 };
const localStates = (): Record<string, NotifState> => { try { const v = JSON.parse(localStorage.getItem(STATE_KEY) ?? '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; } };
const cacheState = (id: string, state: NotifState) => { try { const all = localStates(); if (!all[id] || RANK[state] >= RANK[all[id]]) { all[id] = state; const ids = Object.keys(all); if (ids.length > 300) ids.slice(0, ids.length - 300).forEach((k) => delete all[k]); localStorage.setItem(STATE_KEY, JSON.stringify(all)); } } catch { /* private mode */ } };
const stateOf = (e: { id: string; state?: NotifState | null }): NotifState | null => { const local = localStates()[e.id] ?? null; if (!e.state) return local; if (!local) return e.state; return RANK[local] > RANK[e.state] ? local : e.state; };
const toasted = new Set<string>();
let baselineDone = false;
const knownIds = new Set<string>();
/** Persist seen/read/dismissed server-side (fire-and-forget; cache covers offline). */
const markState = (id: string, state: NotifState) => {
  cacheState(id, state);
  if (me) for (const e of [...me.notices, ...me.shares]) if (e.id === id && (!e.state || RANK[state] >= RANK[e.state])) e.state = state;
  listeners.forEach((f) => f());
  void api?.post(`/v1/social/notifications/${id}`, { state }).catch(() => {});
};
const openNotice = (n: Notice | null) => { reading = n; if (n) markState(n.id, 'read'); listeners.forEach((f) => f()); };
const refresh = async () => {
  if (!api) return;
  try {
    me = await api.get();
    // Migrate any pre-fix localStorage read marks to the server once.
    try { for (const id of JSON.parse(localStorage.getItem('readNotices') ?? '[]')) if (me.notices.some((n) => n.id === id) && !stateOf({ id })) markState(id, 'read'); } catch { /* ignore */ }
    listeners.forEach((f) => f());
    const events = [...me.notices.map((n) => ({ ...n, kind: 'notice' as const })), ...me.shares.filter((x) => x.status === 'pending').map((x) => ({ ...x, kind: 'share' as const }))];
    if (!baselineDone) {
      // First snapshot after boot/login: everything already here is history, not news.
      // It stays in the bell, but never toasts — no replay on open/refresh.
      baselineDone = true;
      events.forEach((e) => knownIds.add(e.id));
      return;
    }
    // Only events that arrived after the baseline, never handled, toast — once.
    for (const e of events) {
      const isNew = !knownIds.has(e.id); knownIds.add(e.id);
      if (!isNew || stateOf(e) || toasted.has(e.id)) continue;
      toasted.add(e.id);
      markState(e.id, 'seen'); // showing it is seeing it; timeout/dismiss can never replay it
      if (e.kind === 'notice') toast(e.title, 'Read', () => openNotice(e), () => markState(e.id, 'dismissed'));
      else toast(`@${(e as Share).from} shared “${e.title}” with you`, 'Accept', () => void answer(e as Share, true).catch(() => {}), () => markState(e.id, 'dismissed'));
      break; // one toast per refresh; the rest stay in the bell
    }
  } catch { /* signed out or offline */ }
};
async function answer(s: Share, accept: boolean) {
  await api!.post(`/v1/social/share/${s.id}`, { accept });
  if (accept) await api!.accept?.(s);
  await refresh();
}
/** Slides in at the top, never blocks the screen, and leaves by itself after a few seconds. */
function toast(message: string, label: string, action: () => void, onDismiss?: () => void) {
  const box = document.createElement('div'); box.setAttribute('role', 'status');
  box.style.cssText = 'position:fixed;left:12px;right:12px;top:calc(env(safe-area-inset-top,0px) + 8px);z-index:9999;max-width:420px;margin:auto;display:flex;align-items:center;gap:10px;padding:12px 14px;border-radius:16px;background:#1d1a24;color:#fff;box-shadow:0 10px 30px rgba(0,0,0,.35);transform:translateY(-150%);transition:transform .3s ease';
  const text = document.createElement('span'); text.style.flex = '1'; text.textContent = message;
  const ok = document.createElement('button'); ok.textContent = label; ok.style.cssText = 'border:0;border-radius:99px;padding:10px 16px;font-weight:700;background:#fff;color:#111';
  const close = () => { box.style.transform = 'translateY(-150%)'; setTimeout(() => box.remove(), 320); };
  ok.onclick = () => { close(); action(); };
  const x = document.createElement('button'); x.textContent = '✕'; x.setAttribute('aria-label', 'Dismiss'); x.style.cssText = 'border:0;background:transparent;color:#fff;font-size:15px;padding:6px;cursor:pointer';
  x.onclick = () => { close(); onDismiss?.(); };
  box.append(text, ok, x); document.body.append(box);
  requestAnimationFrame(() => requestAnimationFrame(() => { box.style.transform = 'none'; }));
  setTimeout(close, 7000);
}
let started = false;
export function startSocial(next: SocialApi) {
  api = next; void refresh();
  if (started) return; started = true;
  setInterval(() => { if (document.visibilityState === 'visible') void refresh(); }, 45_000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void refresh(); });
}
export const sendShare = (to: string, title: string, body: string, ref: string) => api!.post('/v1/social/share', { to, title, body, ref });
function useMe() { const [, set] = useState(0); useEffect(() => { const f = () => set((n) => n + 1); listeners.add(f); void refresh(); return () => { listeners.delete(f); }; }, []); return me; }

const when = (at: number) => {
  const mins = Math.max(0, Math.round((Date.now() - at) / 60_000));
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
};
/** Archive everything in the bell: dismissed server-side, filtered out of /me forever. */
const clearAll = async () => {
  if (me) { for (const e of [...me.notices, ...me.shares]) cacheState(e.id, 'dismissed'); me = { ...me, notices: [], shares: [] }; listeners.forEach((f) => f()); }
  try { await api?.post('/v1/social/notifications/clear-all', {}); } catch { /* cache still hides them here */ }
  void refresh();
};

/** Bell for the top left of the Profile screen, with a red dot while something is waiting. */
export function NotificationBell() {
  const data = useMe(); const [open, setOpen] = useState(false);
  const waiting = data?.shares.some((s) => s.status === 'pending' && !stateOf(s)) || data?.notices.some((n) => !stateOf(n));
  const notices = data?.notices.filter((n) => stateOf(n) !== 'dismissed') ?? []; const shares = data?.shares.filter((x) => stateOf(x) !== 'dismissed') ?? []; const empty = !shares.length && !notices.length;
  return (
    <>
      <button type="button" className="icon-btn plain" aria-label={waiting ? 'Notifications, unread' : 'Notifications'} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(), s = document.documentElement.style; s.setProperty('--bell-bottom', `${r.bottom + 6}px`); s.setProperty('--bell-right', `${Math.max(8, window.innerWidth - r.right)}px`); setOpen(true); data?.notices.forEach((n) => { if (stateOf(n) !== 'read') markState(n.id, 'read'); }); data?.shares.forEach((x) => { if (x.status === 'pending' && stateOf(x) !== 'read') markState(x.id, 'read'); }); }} style={{ position: 'relative', width: 36, height: 36, minHeight: 36, padding: 0, display: 'grid', placeItems: 'center' }}>
        <Bell size={19} />{waiting && <span aria-hidden style={{ position: 'absolute', top: 6, right: 6, width: 10, height: 10, borderRadius: 9, background: '#e5484d' }} />}
      </button>
      {open && createPortal(<Sheet className="notice-sheet notice-list" dismissible={false} label="Notifications" onClose={() => setOpen(false)}>
        <div className="notice-head">
          <h2>Notifications</h2>
          {!empty && <button type="button" className="notice-clear" onClick={() => void clearAll()}>Clear all</button>}
          <button type="button" className="icon-btn plain notice-close" aria-label="Close" onClick={() => setOpen(false)}><X size={20} /></button>
        </div>
        {empty && <div className="notice-empty"><Bell size={26} aria-hidden /><p>All clear</p><span>Nothing waiting for you here.</span></div>}
        {notices.map((n) => <button key={n.id} type="button" className="notice-item" onClick={() => { setOpen(false); openNotice(n); }}>
          <span className="notice-dot" aria-hidden />
          <span className="notice-main"><strong>{n.title}</strong>{n.body && <span className="notice-preview">{n.body}</span>}</span>
          <time>{when(n.at)}</time>
        </button>)}
        {shares.map((s) => <div key={s.id} className="notice-item notice-share">
          <span className="notice-dot" aria-hidden />
          <span className="notice-main"><strong>@{s.from} shared “{s.title}”</strong>
            {s.status === 'accepted' ? <span className="notice-preview">{s.body}</span> : <span className="notice-actions"><button type="button" className="btn primary" onClick={() => void answer(s, true)}>Accept</button><button type="button" className="btn" onClick={() => void answer(s, false)}>Decline</button></span>}
          </span>
          <time>{when(s.at)}</time>
        </div>)}
      </Sheet>, document.body)}
      {reading && createPortal(<Sheet className="notice-sheet" dismissible={false} label={reading.title} onClose={() => openNotice(null)}>
        <div className="notice-head"><h2>{reading.title}</h2>
          <button type="button" className="icon-btn plain notice-close" aria-label="Close" onClick={() => openNotice(null)}><X size={20} /></button>
        </div>
        <time className="notice-reading-when">{when(reading.at)}</time>
        <p className="notice-reading-body">{reading.body}</p>
      </Sheet>, document.body)}
    </>
  );
}

/** The Edit profile form. Uses each app's own field and button classes, so fonts and colours match. */
export function AccountSettings({ onSaved }: { onSaved?: (name: string) => void }) {
  const data = useMe();
  const [f, setF] = useState({ name: '', username: '', birthYear: '', birthMonth: '', current: '', next: '' });
  const [code, setCode] = useState('');
  const [asking, setAsking] = useState<'profile' | 'password' | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  useEffect(() => { if (data) setF((x) => ({ ...x, name: data.name, username: data.username ?? '', birthYear: String(data.birthYear ?? ''), birthMonth: String(data.birthMonth ?? '') })); }, [data?.name, data?.username, data?.birthYear, data?.birthMonth]);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  if (!data) return <p role="status">Your account details couldn’t load. Check your connection.</p>;

  /** First tap emails a code when one is needed; the second tap saves. */
  const submit = async (kind: 'profile' | 'password') => {
    setBusy(true); setMsg('');
    const needsCode = kind === 'password' || f.username.trim().replace(/^@/, '').toLowerCase() !== (data.username ?? '');
    try {
      if (needsCode && (asking !== kind || code.length < 6)) {
        await api!.post('/v1/social/code', {}).catch((e: Error) => { if (!/just sent/i.test(e.message)) throw e; });
        setAsking(kind); setMsg(`Enter the code sent to ${data.email}.`);
      } else {
        if (kind === 'profile') { await api!.put({ ...f, code }); onSaved?.(f.name.trim()); }
        else { await api!.post('/v1/social/password', { current: f.current, next: f.next, code }); setF((x) => ({ ...x, current: '', next: '' })); }
        setAsking(null); setCode(''); setMsg(kind === 'profile' ? 'Profile saved.' : 'Password updated.');
        await refresh();
      }
    } catch (e) { setMsg(e instanceof Error ? e.message : 'Something went wrong.'); setCode(''); setAsking(null); }
    finally { setBusy(false); }
  };

  const gap = { display: 'flex', flexDirection: 'column' as const, gap: 16, width: '100%', textAlign: 'left' as const };
  const full = { width: '100%', boxSizing: 'border-box' as const };
  const input = (k: keyof typeof f, label: string, extra: object = {}) => <label className="field field-sm">{label}<input className="input text-input" style={full} value={f[k]} onChange={set(k)} {...extra} /></label>;
  const codeBox = (kind: 'profile' | 'password') => asking === kind && <label className="field field-sm">Code<input className="input text-input" style={full} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} inputMode="numeric" autoComplete="one-time-code" maxLength={6} autoFocus /></label>;
  return (
    <div style={gap}>
      {input('name', 'Full name', { autoComplete: 'name' })}
      <label className="field field-sm">Email<input className="input text-input" style={{ ...full, opacity: 0.7 }} value={data.email} readOnly /></label>
      {input('username', 'Username', { maxLength: 21, autoCapitalize: 'none', disabled: Date.now() < data.nextChange })}
      <div className="field field-sm">DOB
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <Select aria-label="Birth month" value={f.birthMonth} onChange={set('birthMonth')}><option value="">Month</option>{Array.from({ length: 12 }, (_, i) => <option key={i} value={String(i + 1)}>{new Date(2000, i).toLocaleString(undefined, { month: 'long' })}</option>)}</Select>
          <Select aria-label="Birth year" value={f.birthYear} onChange={set('birthYear')}><option value="">Year</option>{Array.from({ length: 100 }, (_, i) => String(new Date().getFullYear() - 13 - i)).map((y) => <option key={y} value={y}>{y}</option>)}</Select>
        </div>
      </div>
      {codeBox('profile')}
      <button type="button" className="btn primary wide" style={full} disabled={busy || !f.name.trim()} onClick={() => void submit('profile')}>{asking === 'profile' ? 'Confirm' : 'Save profile'}</button>
      <strong style={{ marginTop: 8 }}>Password</strong>
      {input('current', 'Current password', { type: 'password', autoComplete: 'current-password', placeholder: 'Leave empty if you have none' })}
      {input('next', 'New password', { type: 'password', autoComplete: 'new-password', placeholder: '8 or more characters' })}
      {codeBox('password')}
      <button type="button" className="btn wide" style={full} disabled={busy || f.next.length < 8} onClick={() => void submit('password')}>{asking === 'password' ? 'Confirm' : 'Update password'}</button>
      {msg && <p role="status">{msg}</p>}
    </div>
  );
}
