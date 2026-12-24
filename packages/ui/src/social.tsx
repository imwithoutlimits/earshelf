import { useEffect, useState } from 'react';
import { Bell } from 'lucide-react';
import { Sheet } from './Sheet.tsx';

export interface Share { id: string; from: string; title: string; body: string; ref: string; status: 'pending' | 'accepted'; at: number }
export interface Me { username: string | null; age: number | null; nextChange: number; shares: Share[] }
export interface SocialApi { get: () => Promise<Me>; put: (b: object) => Promise<unknown>; post: (path: string, b: object) => Promise<unknown>; accept?: (s: Share) => Promise<void> }

let api: SocialApi | null = null, me: Me | null = null;
const listeners = new Set<() => void>(), seen = new Set<string>();
const refresh = async () => { if (!api) return; try { me = await api.get(); listeners.forEach((f) => f()); const s = me.shares.find((x) => x.status === 'pending' && !seen.has(x.id)); if (s) { seen.add(s.id); toast(s); } } catch { /* signed out or offline */ } };
async function answer(s: Share, accept: boolean) {
  await api!.post(`/v1/social/share/${s.id}`, { accept });
  if (accept) await api!.accept?.(s);
  await refresh();
}
/** Slides in at the top, never blocks the screen, and leaves by itself after a few seconds. */
function toast(s: Share) {
  const box = document.createElement('div'); box.setAttribute('role', 'status');
  box.style.cssText = 'position:fixed;left:12px;right:12px;top:calc(env(safe-area-inset-top,0px) + 8px);z-index:9999;max-width:420px;margin:auto;display:flex;align-items:center;gap:10px;padding:12px 14px;border-radius:16px;background:#1d1a24;color:#fff;box-shadow:0 10px 30px rgba(0,0,0,.35);transform:translateY(-150%);transition:transform .3s ease';
  const text = document.createElement('span'); text.style.flex = '1'; text.textContent = `@${s.from} shared “${s.title}” with you`;
  const ok = document.createElement('button'); ok.textContent = 'Accept'; ok.style.cssText = 'border:0;border-radius:99px;padding:10px 16px;font-weight:700;background:#fff;color:#111';
  const close = () => { box.style.transform = 'translateY(-150%)'; setTimeout(() => box.remove(), 320); };
  ok.onclick = () => { close(); void answer(s, true).catch(() => {}); };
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
  const waiting = data?.shares.some((s) => s.status === 'pending');
  return (
    <>
      <button type="button" className="icon-btn plain" aria-label={waiting ? 'Notifications, unread' : 'Notifications'} onClick={() => setOpen(true)} style={{ position: 'relative', alignSelf: 'flex-start' }}>
        <Bell size={24} />{waiting && <span aria-hidden style={{ position: 'absolute', top: 6, right: 6, width: 10, height: 10, borderRadius: 9, background: '#e5484d' }} />}
      </button>
      {open && <Sheet label="Notifications" onClose={() => setOpen(false)}>
        <h2>Notifications</h2>
        {!data?.shares.length && <p>Nothing yet.</p>}
        {data?.shares.map((s) => <details key={s.id} style={{ padding: '12px 0', borderTop: '1px solid rgba(128,128,128,.25)' }}>
          <summary><strong>@{s.from}</strong> shared “{s.title}”</summary>
          {s.status === 'accepted' ? <p style={{ whiteSpace: 'pre-wrap' }}>{s.body}</p> : <div style={{ display: 'flex', gap: 8, marginTop: 10 }}><button type="button" className="btn primary" onClick={() => void answer(s, true)}>Accept</button><button type="button" className="btn" onClick={() => void answer(s, false)}>Decline</button></div>}
        </details>)}
      </Sheet>}
    </>
  );
}

export function AccountSettings() {
  const data = useMe();
  const [name, setName] = useState(''); const [age, setAge] = useState(''); const [current, setCurrent] = useState(''); const [next, setNext] = useState(''); const [msg, setMsg] = useState('');
  useEffect(() => { setName(data?.username ?? ''); setAge(data?.age ? String(data.age) : ''); }, [data?.username, data?.age]);
  const run = (job: () => Promise<unknown>) => { setMsg(''); void job().then(async () => { setMsg('Saved'); await refresh(); }).catch((e: Error) => setMsg(e.message)); };
  if (!data || !api) return null;
  const field = { width: '100%', boxSizing: 'border-box' as const, padding: 12, borderRadius: 12, border: '1px solid rgba(128,128,128,.35)', background: 'transparent', color: 'inherit', font: 'inherit', marginBottom: 8 };
  return (
    <section aria-label="Account" style={{ margin: '16px 0' }}>
      <h3>Account</h3>
      <input style={field} aria-label="Username" placeholder="Username (4 or more)" value={name} maxLength={21} autoCapitalize="none" disabled={Date.now() < data.nextChange} onChange={(e) => setName(e.target.value)} />
      {Date.now() < data.nextChange && <p className="sm">You can change your username again on {new Date(data.nextChange).toLocaleDateString()}.</p>}
      <input style={field} aria-label="Age" placeholder="Age" inputMode="numeric" value={age} onChange={(e) => setAge(e.target.value.replace(/\D/g, '').slice(0, 3))} />
      <button type="button" className="btn primary" onClick={() => run(() => api!.put({ username: name, age }))}>Save</button>
      <h3>Password</h3>
      <input style={field} type="password" aria-label="Current password" placeholder="Current password (leave empty if none)" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
      <input style={field} type="password" aria-label="New password" placeholder="New password (8 or more)" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
      <button type="button" className="btn" disabled={next.length < 8} onClick={() => run(async () => { await api!.post('/v1/social/password', { current, next }); setCurrent(''); setNext(''); })}>Update password</button>
      {msg && <p role="status">{msg}</p>}
    </section>
  );
}
