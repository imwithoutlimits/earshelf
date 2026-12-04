// Sign-in against your Supabase project's own login API (the same accounts your apps use). No library, nothing stored but the session on this device.
const KEY = 'wells-admin-session';
const cfg = () => window.ADMIN_CONFIG ?? {};
export class AuthError extends Error {}

export const getSession = () => { try { return JSON.parse(localStorage.getItem(KEY) ?? 'null'); } catch { return null; } };
const save = (t) => { const s = { access_token: t.access_token, refresh_token: t.refresh_token, expires_at: Date.now() + (Number(t.expires_in) || 3600) * 1000, email: t.user?.email ?? getSession()?.email ?? '' }; localStorage.setItem(KEY, JSON.stringify(s)); return s; };
const fail = async (res) => { const b = await res.json().catch(() => ({})); throw new AuthError(b.error_description || b.msg || b.message || `Sign-in failed (${res.status})`); };
const headers = () => ({ apikey: cfg().supabaseKey, 'Content-Type': 'application/json' });

export async function passwordSignIn(email, password) {
  const res = await fetch(`${cfg().supabaseUrl}/auth/v1/token?grant_type=password`, { method: 'POST', headers: headers(), body: JSON.stringify({ email: email.trim(), password }) });
  if (!res.ok) await fail(res); return save(await res.json());
}
export function googleSignIn() {
  const back = encodeURIComponent(location.origin + location.pathname);
  location.href = `${cfg().supabaseUrl}/auth/v1/authorize?provider=google&redirect_to=${back}`;
}
/** After Google sends the person back, the tokens are in the address. Take them and clean the address. */
export function consumeRedirect() {
  if (!location.hash.startsWith('#access_token=')) return false;
  const p = new URLSearchParams(location.hash.slice(1)); const at = p.get('access_token'), rt = p.get('refresh_token');
  history.replaceState(null, '', location.pathname + location.search);
  if (!at || !rt) return false;
  let email = ''; try { email = JSON.parse(atob(at.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).email ?? ''; } catch { /* the email is only for display */ }
  save({ access_token: at, refresh_token: rt, expires_in: p.get('expires_in'), user: { email } }); return true;
}
let refreshing = null;
async function refresh() {
  const s = getSession(); if (!s?.refresh_token) throw new AuthError('Please sign in again.');
  refreshing ??= fetch(`${cfg().supabaseUrl}/auth/v1/token?grant_type=refresh_token`, { method: 'POST', headers: headers(), body: JSON.stringify({ refresh_token: s.refresh_token }) })
    .then(async (res) => { if (!res.ok) { localStorage.removeItem(KEY); await fail(res); } return save(await res.json()); }).finally(() => { refreshing = null; });
  return refreshing;
}
export async function accessToken({ force = false } = {}) {
  let s = getSession(); if (!s) throw new AuthError('Please sign in.');
  if (force || s.expires_at - Date.now() < 60_000) s = await refresh();
  return s.access_token;
}
export async function signOut() {
  const s = getSession(); localStorage.removeItem(KEY);
  if (s?.access_token) await fetch(`${cfg().supabaseUrl}/auth/v1/logout`, { method: 'POST', headers: { ...headers(), Authorization: `Bearer ${s.access_token}` } }).catch(() => {});
}
