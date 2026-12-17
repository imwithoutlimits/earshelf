import { config } from '../config.ts';
import { HttpError } from '../entitlements.ts';
import { rest } from '../persistence.ts';
import { cfAuthUser, cfListAuthUsers } from '../cloudflare.ts';
import { sendWebPush } from '../earshelf/webpush.ts';
import { vapidFromEnv } from '../earshelf/push.ts';
import type { AuthUser } from './model.ts';
import { emailConfigFrom } from './email.ts';
import { createAdminRoutes } from './routes.ts';
import { createTracker, featureOf, productOf } from './track.ts';

// Admin identity reads use the shared Better Auth D1 database via the private Worker bridge.

/** All accounts from the shared Better Auth user table. */
async function listAuthUsers(): Promise<AuthUser[]> { return await cfListAuthUsers() as AuthUser[]; }
async function authUser(id: string) { return cfAuthUser(id); }

/** Tapestry setup is restricted to a confirmed, non-banned account whose verified
 * Better Auth email is explicitly configured as a super-admin email. */
export async function isVerifiedTapestryAdmin(id: string, claimedEmail?: string): Promise<boolean> {
  const account = await authUser(id).catch(() => null);
  if (!account || !account.confirmed || account.banned || !account.email) return false;
  const verifiedEmail = account.email.trim().toLowerCase();
  if (claimedEmail && verifiedEmail !== claimedEmail.trim().toLowerCase()) return false;
  return config.admin.superEmails.includes(verifiedEmail);
}

const scalar = async (fn: string): Promise<number | null> => { try { const v = await rest<unknown>(`rpc/${fn}`, { method: 'POST', body: {} }); const n = Number(v); return Number.isFinite(n) ? n : null; } catch { return null; } };

const vapid = vapidFromEnv();
export const tracker = createTracker({ rest });

/** Batch low-priority analytics writes every five minutes to reduce D1 row writes. Called once at start-up. */
export function startAdminTracking(): void {
  const t = setInterval(() => void tracker.flush(), 5 * 60_000); t.unref?.();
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
