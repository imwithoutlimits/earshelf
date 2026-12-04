import { CONTENT_FEATURES, type Product } from './track.ts';
import { DAY, type AuthUser, type BillingEvent, type ContentRow, type RawData } from './model.ts';

type Rest = <T = unknown>(path: string, init?: { method?: string; body?: unknown; prefer?: string }) => Promise<T>;
export interface LoaderDeps { rest: Rest; listAuthUsers: () => Promise<AuthUser[]>; now: () => number; ttlMs?: number; onError?: (what: string, e: unknown) => void }

const PAGE = 1000, MAX_ROWS = 200_000;

/** Reads a whole table in pages (the database returns at most 1000 rows at a time). `path` must include an order so pages do not overlap. */
export async function fetchAll<T>(rest: Rest, path: string, max = MAX_ROWS): Promise<T[]> {
  const out: T[] = [];
  for (let offset = 0; offset < max; offset += PAGE) {
    const rows = await rest<T[]>(`${path}${path.includes('?') ? '&' : '?'}limit=${PAGE}&offset=${offset}`);
    out.push(...rows);
    if (rows.length < PAGE) break;
  }
  return out;
}

const isoDay = (t: number) => new Date(t).toISOString().slice(0, 10);

/**
 * Everything the dashboard reads, loaded together and kept for a short while, so flipping between pages does not hit the database every time.
 * This is fine for thousands of people; if the app grows to hundreds of thousands, move these sums into database views.
 */
export function createLoader(d: LoaderDeps) {
  const ttl = d.ttlMs ?? 60_000;
  const warn = d.onError ?? ((what: string, e: unknown) => console.error(`admin: could not read ${what}:`, e instanceof Error ? e.message : e));
  let cache: { at: number; value: Promise<RawData> } | null = null;
  const events = new Map<string, { at: number; value: Promise<BillingEvent[]> }>();

  async function loadRaw(): Promise<RawData> {
    const since = isoDay(d.now() - 750 * DAY);
    const [authUsers, profiles, entitlements, trials, subscriptions, seen, daily] = await Promise.all([
      d.listAuthUsers(),
      fetchAll<RawData['profiles'][number]>(d.rest, 'profiles?select=id,display_name,timezone&order=id'),
      fetchAll<RawData['entitlements'][number]>(d.rest, 'entitlements?select=user_id,product,plan,active,source,expires_at&order=user_id'),
      fetchAll<RawData['trials'][number]>(d.rest, 'trials?select=user_id,product,plan,started_at,ends_at&order=user_id'),
      fetchAll<RawData['subscriptions'][number]>(d.rest, 'subscriptions?select=user_id,provider,provider_subscription_id,variant_id,status,renews_at,ends_at,created_at,updated_at,customer_id&order=id'),
      fetchAll<RawData['seen'][number]>(d.rest, 'admin_user_seen?select=user_id,product,first_seen,last_seen,country,country_source,device,os,browser&order=user_id'),
      fetchAll<RawData['daily'][number]>(d.rest, `admin_daily?day=gte.${since}&select=day,product,kind,key,n&order=day`),
    ]);
    return { authUsers, profiles, entitlements, trials, subscriptions, seen, daily };
  }

  return {
    raw(): Promise<RawData> {
      if (!cache || d.now() - cache.at > ttl) { const value = loadRaw(); cache = { at: d.now(), value }; value.catch(() => { if (cache?.value === value) cache = null; }); }
      return cache.value;
    },
    invalidate() { cache = null; events.clear(); },
    /** Payment events from the last 13 months (the payload is kept whole; only a few fields are read). */
    billingEvents(): Promise<BillingEvent[]> {
      const k = 'ev'; const hit = events.get(k);
      if (hit && d.now() - hit.at < ttl) return hit.value;
      const since = new Date(d.now() - 400 * DAY).toISOString();
      const value = fetchAll<BillingEvent>(d.rest, `billing_events?event_type=in.(subscription.paid,refund.created)&processed_at=gte.${since}&select=event_type,processed_at,payload&order=processed_at`, 20_000).catch((e) => { warn('payments', e); return [] as BillingEvent[]; });
      events.set(k, { at: d.now(), value }); return value;
    },
    /** Things people created (bookmarks, notes, wells...) in the last `days` days, one row each. A table that cannot be read is skipped, not fatal. */
    async content(product: Product, days: number): Promise<ContentRow[]> {
      const since = new Date(d.now() - 2 * days * DAY).toISOString();
      const out: ContentRow[] = [];
      for (const f of CONTENT_FEATURES) {
        if (f.app && f.app !== product) continue;
        try {
          const rows = await fetchAll<{ user_id: string; created_at: string }>(d.rest, `${f.table}?${f.product ? `product=eq.${product}&` : ''}created_at=gte.${since}&select=user_id,created_at&order=created_at`, 50_000);
          for (const r of rows) out.push({ key: f.key, user_id: r.user_id, at: Date.parse(r.created_at) });
        } catch (e) { warn(f.table, e); }
      }
      return out;
    },
  };
}
export type Loader = ReturnType<typeof createLoader>;
