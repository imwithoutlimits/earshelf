import { AuthError, accessToken, signOut } from './auth.js';
import { demoRequest } from './demo.js';

export class ApiError extends Error { constructor(status, code, message) { super(message); this.status = status; this.code = code; } }
export const demoMode = () => new URLSearchParams(location.search).has('demo') || window.ADMIN_CONFIG?.demo === true;

/** Calls the admin part of your API. GET with `params`, or POST with `body`. Signs you out if the session has really ended. */
export async function api(path, { method = 'GET', params = {}, body } = {}) {
  if (demoMode()) return demoRequest(path, { method, params, body });
  const base = (window.ADMIN_CONFIG?.apiUrl ?? '').replace(/\/$/, '');
  const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '')).toString();
  const url = `${base}/v1/admin/${path}${q ? `?${q}` : ''}`;
  const go = async (force) => fetch(url, { method, headers: { Authorization: `Bearer ${await accessToken({ force })}`, 'X-App-Source': window.ADMIN_APP === 'tapestry' ? 'tapestry' : 'earshelf', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let res;
  try { res = await go(false); if (res.status === 401) res = await go(true); }
  catch (e) { if (e instanceof AuthError) { await signOut(); location.reload(); } throw new ApiError(0, 'offline', 'Could not reach the API. Check the address in config.js, your connection, and that ALLOWED_ORIGINS on the server includes this site.'); }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) { await signOut(); location.reload(); }
  if (!res.ok) throw new ApiError(res.status, data.error ?? 'error', data.message ?? `Something went wrong (${res.status}).`);
  return data;
}
