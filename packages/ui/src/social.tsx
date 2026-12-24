import { useEffect, useState } from 'react';
import { Bell, X } from 'lucide-react';
import { Select } from './Select.tsx';
import { Sheet } from './Sheet.tsx';

export interface Share { id: string; from: string; title: string; body: string; ref: string; status: 'pending' | 'accepted'; at: number }
export interface Notice { id: string; title: string; body: string; at: number }
export interface Me { name: string; email: string; notices: Notice[]; birthYear: number | null; birthMonth: number | null; username: string | null; nextChange: number; shares: Share[] }
export interface SocialApi { get: () => Promise<Me>; put: (b: object) => Promise<unknown>; post: (path: string, b: object) => Promise<unknown>; accept?: (s: Share) => Promise<void> }

let api: SocialApi | null = null, me: Me | null = null;
const listeners = new Set<() => void>(), seen = new Set<string>();
let reading: Notice | null = null;
const readIds = (): string[] => { try { return JSON.parse(localStorage.getItem('readNotices') ?? '[]'); } catch { return []; } };
const openNotice = (n: Notice | null) => { reading = n; if (n) { try { localStorage.setItem('readNotices', JSON.stringify([...new Set([...readIds(), n.id])])); } catch { /* private mode */ } } listeners.forEach((f) => f()); };
const refresh = async () => { if (!api) return; try { me = await api.get(); listeners.forEach((f) => f()); const n = me.notices.find((x) => !readIds().includes(x.id) && !seen.has(x.id)); if (n) { seen.add(n.id); toast(n.title, 'Read', () => openNotice(n)); } const s = me.shares.find((x) => x.status === 'pending' && !seen.has(x.id)); if (s) { seen.add(s.id); toast(`@${s.from} shared “${s.title}” with you`, 'Accept', () => void answer(s, true).catch(() => {})); } } catch { /* signed out or offline */ } };
async function answer(s: Share, accept: boolean) {
  await api!.post(`/v1/social/share/${s.id}`, { accept });
  if (accept) await api!.accept?.(s);
  await refresh();
}
/** Slides in at the top, never blocks the screen, and leaves by itself after a few seconds. */
function toast(message: string, label: string, action: () => void) {
  const box = document.createElement('div'); box.setAttribute('role', 'status');
  box.style.cssText = 'position:fixed;left:12px;right:12px;top:calc(env(safe-area-inset-top,0px) + 8px);z-index:9999;max-width:420px;margin:auto;display:flex;align-items:center;gap:10px;padding:12px 14px;border-radius:16px;background:#1d1a24;color:#fff;box-shadow:0 10px 30px rgba(0,0,0,.35);transform:translateY(-150%);transition:transform .3s ease';
  const text = document.createElement('span'); text.style.flex = '1'; text.textContent = message;
  const ok = document.createElement('button'); ok.textContent = label; ok.style.cssText = 'border:0;border-radius:99px;padding:10px 16px;font-weight:700;background:#fff;color:#111';
  const close = () => { box.style.transform = 'translateY(-150%)'; setTimeout(() => box.remove(), 320); };
  ok.onclick = () => { close(); action(); };
  box.append(text, ok); document.body.append(box);
  requestAnimationFrame(() => requestAnimationFrame(() => { box.style.transform = 'none'; }));
  setTimeout(close, 7000);
}
export function startSocial(next: SocialApi) {
  api = next; void refresh();
  setInterval(() => { if (document.visibilityState === 'visible') void refresh(); }, 45_000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void refresh(); });
}
export const sendShare = (to: string, title: string, body: string, ref: string) => api!.post('/v1/social/share', { to, title, body, ref });
function useMe() { const [, set] = useState(0); useEffect(() => { const f = () => set((n) => n + 1); listeners.add(f); void refresh(); return () => { listeners.delete(f); }; }, []); return me; }

/** Bell for the top left of the Profile screen, with a red dot while something is waiting. */
export function NotificationBell() {
  const data = useMe(); const [open, setOpen] = useState(false);
  const waiting = data?.shares.some((s) => s.status === 'pending') || data?.notices.some((n) => !readIds().includes(n.id));
  return (
    <>
      <button type="button" className="icon-btn plain" aria-label={waiting ? 'Notifications, unread' : 'Notifications'} onClick={() => setOpen(true)} style={{ position: 'relative', width: 36, height: 36, minHeight: 36, padding: 0, display: 'grid', placeItems: 'center' }}>
        <Bell size={19} />{waiting && <span aria-hidden style={{ position: 'absolute', top: 6, right: 6, width: 10, height: 10, borderRadius: 9, background: '#e5484d' }} />}
      </button>
      {open && <Sheet label="Notifications" onClose={() => setOpen(false)}>
        <h2>Notifications</h2>
        {!data?.shares.length && !data?.notices.length && <p>Nothing yet.</p>}
        {data?.notices.map((n) => <button key={n.id} type="button" onClick={() => { setOpen(false); openNotice(n); }} style={{ all: 'unset', cursor: 'pointer', display: 'block', width: '100%', padding: '12px 0', borderTop: '1px solid rgba(128,128,128,.25)', fontWeight: readIds().includes(n.id) ? 400 : 700 }}>{n.title}</button>)}
        {data?.shares.map((s) => <details key={s.id} style={{ padding: '12px 0', borderTop: '1px solid rgba(128,128,128,.25)' }}>
          <summary><strong>@{s.from}</strong> shared “{s.title}”</summary>
          {s.status === 'accepted' ? <p style={{ whiteSpace: 'pre-wrap' }}>{s.body}</p> : <div style={{ display: 'flex', gap: 8, marginTop: 10 }}><button type="button" className="btn primary" onClick={() => void answer(s, true)}>Accept</button><button type="button" className="btn" onClick={() => void answer(s, false)}>Decline</button></div>}
        </details>)}
      </Sheet>}
      {reading && <Sheet label={reading.title} onClose={() => openNotice(null)}>
        <button type="button" className="icon-btn plain" aria-label="Close" onClick={() => openNotice(null)} style={{ float: 'right' }}><X size={22} /></button>
        <h2>{reading.title}</h2>
        <p style={{ whiteSpace: 'pre-wrap' }}>{reading.body}</p>
      </Sheet>}
    </>
  );
}

export function AccountSettings() {
  const data = useMe();
  const [f, setF] = useState({ name: '', username: '', birthYear: '', birthMonth: '', current: '', next: '', code: '' }); const [msg, setMsg] = useState('');
  useEffect(() => { if (data) setF((x) => ({ ...x, name: data.name, username: data.username ?? '', birthYear: String(data.birthYear ?? ''), birthMonth: String(data.birthMonth ?? '') })); }, [data?.name, data?.username, data?.birthYear, data?.birthMonth]);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const run = (job: () => Promise<unknown>, done = 'Saved') => { setMsg(''); void job().then(async () => { setMsg(done); await refresh(); }).catch((e: Error) => setMsg(e.message)); };
  if (!data) return <p role="status">Account settings are unavailable right now. Check that you are signed in and online.</p>;
  const field = { width: '100%', boxSizing: 'border-box' as const, padding: 12, borderRadius: 12, border: '1px solid rgba(128,128,128,.35)', background: 'transparent', color: 'inherit', font: 'inherit', marginBottom: 8 };
  const input = (k: keyof typeof f, label: string, extra: object = {}) => <label style={{ display: 'block' }}>{label}<input style={field} value={f[k]} onChange={set(k)} {...extra} /></label>;
  return (
    <section aria-label="Account" style={{ margin: '16px 0' }}>
      <h3>Account</h3>
      {input('name', 'Name')}
      <label style={{ display: 'block' }}>Email<input style={{ ...field, opacity: 0.7 }} value={data.email} readOnly /></label>
      {input('username', 'Username', { maxLength: 21, autoCapitalize: 'none', placeholder: '4 or more characters', disabled: Date.now() < data.nextChange })}
      <div style={{ display: 'flex', gap: 8, marginBottom: 8, alignItems: 'center' }}>Born
        <Select aria-label="Birth month" value={f.birthMonth} onChange={set('birthMonth')}><option value="">Month</option>{Array.from({ length: 12 }, (_, i) => <option key={i} value={String(i + 1)}>{new Date(2000, i).toLocaleString(undefined, { month: 'long' })}</option>)}</Select>
        <Select aria-label="Birth year" value={f.birthYear} onChange={set('birthYear')}><option value="">Year</option>{Array.from({ length: 100 }, (_, i) => String(new Date().getFullYear() - 13 - i)).map((y) => <option key={y} value={y}>{y}</option>)}</Select>
      </div>
      <p className="sm">Changing your username or password needs a code from your email.</p>
      <button type="button" className="btn" onClick={() => run(() => api!.post('/v1/social/code', {}), 'Code sent. Check your email.')}>Email me a code</button>
      {input('code', 'Code', { inputMode: 'numeric', maxLength: 6 })}
      <button type="button" className="btn primary" onClick={() => run(() => api!.put({ ...f }))}>Save profile</button>
      <h3>Password</h3>
      {input('current', 'Current password', { type: 'password', autoComplete: 'current-password', placeholder: 'Leave empty if you have none' })}
      {input('next', 'New password', { type: 'password', autoComplete: 'new-password', placeholder: '8 or more characters' })}
      <button type="button" className="btn" disabled={f.next.length < 8} onClick={() => run(() => api!.post('/v1/social/password', { current: f.current, next: f.next, code: f.code }))}>Update password</button>
      {msg && <p role="status">{msg}</p>}
    </section>
  );
}
