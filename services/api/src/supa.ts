import { config } from './config.ts';

/**
 * Legacy service_role keys are JWTs and go in both headers. New sb_secret_ keys are not JWTs:
 * Supabase requires them in the apikey header only, never in Authorization.
 */
export function keyHeaders(key: string, extra: Record<string, string> = {}): Record<string, string> {
  return key.startsWith('eyJ') ? { apikey: key, Authorization: `Bearer ${key}`, ...extra } : { apikey: key, ...extra };
}
const svcHeaders = (extra: Record<string, string> = {}) => keyHeaders(config.serviceKey, extra);

export async function getUser(token: string): Promise<{ id: string; email?: string } | null> {
  const res = await fetch(`${config.supabaseUrl}/auth/v1/user`, { headers: { apikey: config.anonKey, Authorization: `Bearer ${token}` } });
  if (!res.ok) return null;
  const u = (await res.json()) as { id?: string; email?: string };
  return u.id ? { id: u.id, email: u.email } : null;
}

export async function rest<T = unknown>(path: string, init: { method?: string; body?: unknown; prefer?: string } = {}): Promise<T> {
  const res = await fetch(`${config.supabaseUrl}/rest/v1/${path}`, {
    method: init.method ?? 'GET',
    headers: svcHeaders({ 'Content-Type': 'application/json', Prefer: init.prefer ?? 'return=representation' }),
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  if (!res.ok) throw new Error(`Supabase ${path}: ${res.status} ${await res.text()}`);
  const text = await res.text();
  return (text ? JSON.parse(text) : null) as T;
}

const enc = (p: string) => p.split('/').map(encodeURIComponent).join('/');

export async function storageDownload(bucket: string, path: string): Promise<Buffer | null> {
  const res = await fetch(`${config.supabaseUrl}/storage/v1/object/${bucket}/${enc(path)}`, { headers: svcHeaders() });
  if (res.status === 404 || res.status === 400) return null;
  if (!res.ok) throw new Error(`Storage download ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

export async function storageUpload(bucket: string, path: string, body: Buffer | string, contentType: string): Promise<void> {
  const res = await fetch(`${config.supabaseUrl}/storage/v1/object/${bucket}/${enc(path)}`, {
    method: 'POST', headers: svcHeaders({ 'Content-Type': contentType, 'x-upsert': 'true' }), body: typeof body === 'string' ? body : new Uint8Array(body),
  });
  if (!res.ok) throw new Error(`Storage upload ${res.status}: ${await res.text()}`);
}

export async function signedUrl(bucket: string, path: string, expiresIn = 60 * 60 * 24): Promise<string> {
  const res = await fetch(`${config.supabaseUrl}/storage/v1/object/sign/${bucket}/${enc(path)}`, {
    method: 'POST', headers: svcHeaders({ 'Content-Type': 'application/json' }), body: JSON.stringify({ expiresIn }),
  });
  if (!res.ok) throw new Error(`Sign URL ${res.status}`);
  const { signedURL } = (await res.json()) as { signedURL: string };
  return `${config.supabaseUrl}/storage/v1${signedURL}`;
}

/** Folders at the top of a person's storage that belong to another app and must never be touched. */
const OTHER_APP_FOLDERS: Record<string, string[]> = { earshelf: ['tapestry'], tapestry: [] };

async function listPrefix(bucket: string, prefix: string, skip: string[] = []): Promise<string[]> {
  const res = await fetch(`${config.supabaseUrl}/storage/v1/object/list/${bucket}`, { method: 'POST', headers: svcHeaders({ 'Content-Type': 'application/json' }), body: JSON.stringify({ prefix, limit: 1000, offset: 0 }) });
  if (!res.ok) throw new Error(`Storage list ${res.status}`);
  const entries = (await res.json()) as Array<{ name: string; id: string | null }>;
  const files: string[] = [];
  for (const e of entries) {
    if (skip.includes(e.name)) continue;
    if (e.id) files.push(`${prefix}/${e.name}`);
    else files.push(...(await listPrefix(bucket, `${prefix}/${e.name}`)));
  }
  return files;
}

/** Tables that carry a product column, shared by every app. */
export const PRODUCT_TABLES = ['wells', 'playlists', 'audio_assets', 'playback_progress', 'bookmarks', 'highlights', 'notes', 'downloads', 'search_queries', 'recommendations', 'notifications', 'processing_jobs', 'ai_generations', 'user_preferences', 'usage_events', 'review_cards', 'xp_events', 'activity_days', 'listening_sessions', 'weekly_targets', 'badge_awards', 'weekly_insights', 'vault_comments', 'vault_items', 'vault_members', 'vaults', 'push_subscriptions', 'admin_user_seen', 'research_projects', 'research_jobs', 'research_revisions', 'research_sources', 'research_claims'];
/** Tables that only one app uses, so they are cleared only for that app. */
const APP_ONLY_TABLES: Record<string, string[]> = { earshelf: ['documents', 'document_pronunciations', 'podcast_episodes', 'podcast_feeds'], tapestry: [] };

/** The delete requests for one app's content. Every request names the user, and shared tables also name the product. */
export function deletionPlan(userId: string, product: 'earshelf' | 'tapestry'): string[] {
  return [
    ...(APP_ONLY_TABLES[product] ?? []).map((t) => `${t}?user_id=eq.${userId}`),
    ...PRODUCT_TABLES.map((t) => `${t}?user_id=eq.${userId}&product=eq.${product}`),
  ];
}

/** Removes one app's stored files and rows for the user. Billing records and the other app's data are kept. */
export async function deleteUserContent(userId: string, product: 'earshelf' | 'tapestry' = 'earshelf'): Promise<void> {
  for (const bucket of ['originals', 'audio']) {
    const files = await listPrefix(bucket, userId, OTHER_APP_FOLDERS[product]);
    for (let i = 0; i < files.length; i += 100) {
      const res = await fetch(`${config.supabaseUrl}/storage/v1/object/${bucket}`, { method: 'DELETE', headers: svcHeaders({ 'Content-Type': 'application/json' }), body: JSON.stringify({ prefixes: files.slice(i, i + 100) }) });
      if (!res.ok) throw new Error(`Storage delete ${res.status}`);
    }
  }
  for (const path of deletionPlan(userId, product)) await rest(path, { method: 'DELETE', prefer: 'return=minimal' });
}

/** Deletes specific files (not whole folders). Used when a podcast episode expires or is removed. */
export async function storageRemove(bucket: string, paths: string[]): Promise<void> {
  if (!paths.length) return;
  const res = await fetch(`${config.supabaseUrl}/storage/v1/object/${bucket}`, { method: 'DELETE', headers: svcHeaders({ 'Content-Type': 'application/json' }), body: JSON.stringify({ prefixes: paths }) });
  if (!res.ok) throw new Error(`Storage delete ${res.status}`);
}
