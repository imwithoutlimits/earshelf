import { config } from '../config.ts';
import { HttpError } from '../entitlements.ts';
import { keyHeaders, rest } from '../supa.ts';
import { sendWebPush } from '../earshelf/webpush.ts';
import { vapidFromEnv } from '../earshelf/push.ts';
import type { AuthUser } from './model.ts';
import { emailConfigFrom } from './email.ts';
import { createAdminRoutes } from './routes.ts';
import { createTracker, featureOf, productOf } from './track.ts';

// The only file in this folder that touches the real server settings and database. Everything else takes what it needs as arguments and is tested without them.
const svc = () => keyHeaders(config.serviceKey);

/** All accounts, a page at a time, from Supabase's own user list (this is where emails, names and last sign-ins live). */
async function listAuthUsers(): Promise<AuthUser[]> {
  const out: AuthUser[] = [];
  for (let page = 1; page <= 200; page++) {
    const res = await fetch(`${config.supabaseUrl}/auth/v1/admin/users?page=${page}&per_page=1000`, { headers: svc() });
    if (!res.ok) throw new Error(`The user list answered ${res.status}`);
    const body = (await res.json()) as { users?: AuthUser[] };
    const users = body.users ?? []; out.push(...users);
    if (users.length < 1000) break;
  }
  return out;
}

async function authUser(id: string) {
  const res = await fetch(`${config.supabaseUrl}/auth/v1/admin/users/${encodeURIComponent(id)}`, { headers: svc() });
  if (!res.ok) return null;
  const u = (await res.json()) as { email?: string; email_confirmed_at?: string | null; confirmed_at?: string | null; banned_until?: string | null };
  return { email: u.email, confirmed: !!(u.email_confirmed_at || u.confirmed_at), banned: !!u.banned_until && Date.parse(u.banned_until) > Date.now() };
}

const scalar = async (fn: string): Promise<number | null> => { try { const v = await rest<unknown>(`rpc/${fn}`, { method: 'POST', body: {} }); const n = Number(v); return Number.isFinite(n) ? n : null; } catch { return null; } };

const vapid = vapidFromEnv();
export const tracker = createTracker({ rest });

/** Starts saving usage counts once a minute. Called once at start-up. */
export function startAdminTracking(): void {
  const t = setInterval(() => void tracker.flush(), 60_000); t.unref?.();
  const stop = () => { void tracker.flush().finally(() => process.exit(0)); setTimeout(() => process.exit(0), 3000).unref(); };
  process.once('SIGTERM', stop);
}

/** Called for each successful signed-in request. Only adds to in-memory counts; never slows or breaks a request. */
export function trackRequest(a: { userId: string; method: string; path: string; query: URLSearchParams; body: Record<string, unknown>; headers: Record<string, string | string[] | undefined> }): void {
  try {
    if (a.path.startsWith('/v1/admin/')) return;
    const product = productOf(a.path, a.query, a.body);
    tracker.touch({ userId: a.userId, product, headers: a.headers });
    const key = featureOf(a.method, a.path, product);
    if (key) tracker.use(product, key);
  } catch { /* tracking must never affect the app */ }
}

export function adminRoutes(common: { limit: (key: string, max: number, windowMs: number) => void }) {
  return createAdminRoutes({
    rest, now: Date.now, products: config.creem.products, email: emailConfigFrom(), push: vapid ? (sub, msg) => sendWebPush(sub, msg, vapid) : null,
    listAuthUsers, authUser, superEmails: config.admin.superEmails, superIds: [...config.tapestry.adminUserIds],
    dbBytes: () => scalar('admin_db_size'), storageBytes: () => scalar('admin_storage_bytes'),
    limit: common.limit, fail: (status, code, message) => new HttpError(status, code, message),
  }).routes;
}
