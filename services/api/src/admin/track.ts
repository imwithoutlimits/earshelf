import { countryOf } from './geo.ts';
import { parseUserAgent, type DeviceInfo } from './ua.ts';

export type Product = 'earshelf' | 'tapestry';
export const PRODUCTS: Product[] = ['earshelf', 'tapestry'];
type Rest = <T = unknown>(path: string, init?: { method?: string; body?: unknown; prefer?: string }) => Promise<T>;

/**
 * The things people do that go through the API, named the way a person would. Only routes a person chooses to use are here: background calls
 * (plan, capabilities, voices, syncing, health) are left out so they do not drown out real use.
 */
export const ROUTE_FEATURES: Record<string, { key: string; app?: Product }> = {
  'POST /v1/chunks': { key: 'listen_natural', app: 'earshelf' },
  'POST /v1/preview': { key: 'voice_sample' },
  'POST /v1/ai/summary': { key: 'ai_summary' }, 'POST /v1/ai/quiz': { key: 'ai_quiz' }, 'POST /v1/ai/explain': { key: 'ai_explain' },
  'POST /v1/ai/ask': { key: 'ai_ask' }, 'POST /v1/ai/library-ask': { key: 'library_ask' },
  'POST /v1/search': { key: 'meaning_search', app: 'earshelf' },
  'POST /v1/export/audio': { key: 'audio_export', app: 'earshelf' },
  'GET /v1/article': { key: 'web_import', app: 'earshelf' },
  'POST /v1/podcast/enable': { key: 'podcast_feed' }, 'POST /v1/podcast/episodes': { key: 'podcast_feed' }, 'POST /v1/podcast/rotate': { key: 'podcast_feed' }, 'POST /v1/podcast/remove': { key: 'podcast_feed' },
  'POST /v1/earshelf/push/subscribe': { key: 'reminders_on', app: 'earshelf' },
  'POST /v1/billing/checkout': { key: 'checkout_started' }, 'POST /v1/billing/portal': { key: 'billing_portal' },
  'POST /v1/vaults/create': { key: 'vaults' }, 'POST /v1/vaults/join': { key: 'vaults' }, 'POST /v1/vaults/items': { key: 'vaults' }, 'POST /v1/vaults/comments': { key: 'vaults' },
  'POST /v1/tapestry/narrate': { key: 'natural_voice', app: 'tapestry' },
  'GET /v1/tapestry/search': { key: 'verse_search', app: 'tapestry' },
  'GET /v1/tapestry/cross-refs': { key: 'related_passages', app: 'tapestry' },
  'GET /v1/tapestry/original': { key: 'original_languages', app: 'tapestry' },
  'POST /v1/tapestry/recommend': { key: 'recommendations', app: 'tapestry' },
  'POST /v1/tapestry/reflect': { key: 'reflection', app: 'tapestry' },
  'POST /v1/tapestry/sermon-draft': { key: 'sermon_draft', app: 'tapestry' },
  'POST /v1/tapestry/study-guide': { key: 'study_guide', app: 'tapestry' },
  'POST /v1/tapestry/target': { key: 'weekly_target', app: 'tapestry' },
  'POST /v1/tapestry/well-draft': { key: 'well_draft', app: 'tapestry' },
};

/** What each key is called on the dashboard. Keys from the content tables (things people create) are in CONTENT_FEATURES below. */
export const FEATURE_LABELS: Record<string, string> = {
  listen_natural: 'Natural voice listening', voice_sample: 'Voice samples', ai_summary: 'AI summaries', ai_quiz: 'AI quizzes', ai_explain: 'AI explanations', ai_ask: 'Ask about a document',
  library_ask: 'Ask your library', meaning_search: 'Search by meaning', audio_export: 'Audiobook and podcast export', web_import: 'Web article import', podcast_feed: 'Private podcast feed',
  reminders_on: 'Reminders turned on', checkout_started: 'Upgrade checkout opened', billing_portal: 'Manage billing opened', vaults: 'Shared vaults',
  natural_voice: 'Natural voice reading', verse_search: 'Verse search', related_passages: 'Related passages', original_languages: 'Hebrew and Greek word study', recommendations: 'Recommended wells',
  reflection: 'Reflection prompts', sermon_draft: 'Sermon drafts', study_guide: 'Study guides', weekly_target: 'Weekly targets', well_draft: 'AI well drafts',
  documents: 'Documents imported', bookmarks: 'Bookmarks', highlights: 'Highlights', notes: 'Notes', playlists: 'Playlists', audio_files: 'Audio files made', wells: 'Wells created',
};

/** Things people create, counted from their own tables. `table` has user_id and created_at; `product` is false for tables only one app has. */
export const CONTENT_FEATURES: Array<{ key: string; table: string; product: boolean; app?: Product }> = [
  { key: 'documents', table: 'documents', product: false, app: 'earshelf' },
  { key: 'bookmarks', table: 'bookmarks', product: true }, { key: 'highlights', table: 'highlights', product: true }, { key: 'notes', table: 'notes', product: true },
  { key: 'playlists', table: 'playlists', product: true, app: 'earshelf' }, { key: 'audio_files', table: 'audio_assets', product: true, app: 'earshelf' },
  { key: 'wells', table: 'wells', product: true, app: 'tapestry' }, { key: 'recommendations', table: 'recommendations', product: true, app: 'tapestry' },
];

export const labelFor = (key: string): string => FEATURE_LABELS[key] ?? key.replace(/_/g, ' ');

/** Which app a request belongs to. Tapestry routes say so in the address; shared routes (vaults, billing) say so in `product`. */
export function productOf(path: string, query: URLSearchParams, body: Record<string, unknown>): Product {
  return path.startsWith('/v1/tapestry/') || query.get('product') === 'tapestry' || body.product === 'tapestry' ? 'tapestry' : 'earshelf';
}

/** The feature a successful request counts as, or null for background and admin calls. */
export function featureOf(method: string, path: string, product: Product): string | null {
  const f = ROUTE_FEATURES[`${method} ${path}`];
  return f && (!f.app || f.app === product) ? f.key : null;
}

interface Touch { userId: string; product: Product; at: number; cfCountry: string; ua: string }
const utcDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const chunks = <T>(a: T[], n: number): T[][] => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

export interface Tracker {
  use(product: Product, key: string): void;
  touch(t: { userId: string; product: Product; headers: Record<string, string | string[] | undefined> }): void;
  flush(): Promise<void>;
  pending(): { features: number; people: number };
}

/**
 * Counts are kept in memory and written once a minute, so tracking adds nothing to a request. If the database is unreachable the counts are kept and
 * tried again on the next flush (up to a limit, so a long outage cannot use up memory). A restart loses at most the last minute.
 */
export function createTracker(deps: { rest: Rest; now?: () => number; maxPending?: number; onError?: (e: unknown) => void }): Tracker {
  const now = deps.now ?? Date.now; const maxPending = deps.maxPending ?? 5000;
  let feats = new Map<string, number>(); let touches = new Map<string, Touch>();
  const warn = deps.onError ?? ((e: unknown) => console.error('admin tracking could not save:', e instanceof Error ? e.message : e));

  const merge = (back: Map<string, number>) => { for (const [k, n] of back) feats.set(k, (feats.get(k) ?? 0) + n); };

  async function saveFeatures(batch: Map<string, number>) {
    const groups = new Map<string, Array<{ key: string; n: number }>>();
    for (const [k, n] of batch) { const [day, product, key] = k.split('|'); const g = `${day}|${product}`; groups.set(g, [...(groups.get(g) ?? []), { key, n }]); }
    for (const [g, rows] of groups) {
      const [day, product] = g.split('|');
      for (const part of chunks(rows, 100)) {
        const existing = await deps.rest<Array<{ key: string; n: number }>>(`admin_daily?day=eq.${day}&product=eq.${product}&kind=eq.feature&key=in.(${part.map((r) => r.key).join(',')})&select=key,n`);
        const have = new Map(existing.map((r) => [r.key, Number(r.n)]));
        await deps.rest('admin_daily?on_conflict=day,product,kind,key', { method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal', body: part.map((r) => ({ day, product, kind: 'feature', key: r.key, n: (have.get(r.key) ?? 0) + r.n })) });
      }
    }
  }

  async function saveTouches(batch: Touch[]) {
    const fresh = new Map<string, number>(); // `${day}|${product}` -> people seen for the first time that day
    const writes: Array<Record<string, unknown>> = [];
    for (const product of PRODUCTS) {
      const mine = batch.filter((t) => t.product === product);
      for (const part of chunks(mine, 100)) {
        const ids = part.map((t) => t.userId).join(',');
        const [seen, profiles] = await Promise.all([
          deps.rest<Array<{ user_id: string; first_seen: string; last_seen: string; country: string; country_source: string }>>(`admin_user_seen?product=eq.${product}&user_id=in.(${ids})&select=user_id,first_seen,last_seen,country,country_source`),
          deps.rest<Array<{ id: string; timezone: string | null }>>(`profiles?id=in.(${ids})&select=id,timezone`).catch(() => []),
        ]);
        const was = new Map(seen.map((r) => [r.user_id, r])); const tz = new Map(profiles.map((p) => [p.id, p.timezone]));
        for (const t of part) {
          const old = was.get(t.userId); const dev: DeviceInfo = parseUserAgent(t.ua);
          const c = countryOf({ 'cf-ipcountry': t.cfCountry }, tz.get(t.userId));
          // A country from the network beats one from the timezone; never replace a known country with "unknown".
          const keep = old && old.country && (!c.code || (old.country_source === 'network' && c.source !== 'network'));
          const day = utcDay(t.at);
          if (!old || utcDay(Date.parse(old.last_seen)) < day) fresh.set(`${day}|${product}`, (fresh.get(`${day}|${product}`) ?? 0) + 1);
          writes.push({ user_id: t.userId, product, first_seen: old?.first_seen ?? new Date(t.at).toISOString(), last_seen: new Date(t.at).toISOString(),
            country: keep ? old.country : c.code, country_source: keep ? old.country_source : c.source, device: dev.device, os: dev.os, browser: dev.browser });
        }
      }
    }
    // The day's "people seen" is written BEFORE the people themselves: if the database fails, nothing was saved and the whole batch is retried cleanly.
    for (const [k, add] of fresh) {
      const [day, product] = k.split('|');
      const ex = await deps.rest<Array<{ n: number }>>(`admin_daily?day=eq.${day}&product=eq.${product}&kind=eq.active&key=eq.users&select=n`);
      await deps.rest('admin_daily?on_conflict=day,product,kind,key', { method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal', body: [{ day, product, kind: 'active', key: 'users', n: Number(ex[0]?.n ?? 0) + add }] });
    }
    for (const part of chunks(writes, 200)) await deps.rest('admin_user_seen?on_conflict=user_id,product', { method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal', body: part });
  }

  return {
    use(product, key) { if (feats.size < maxPending) { const k = `${utcDay(now())}|${product}|${key}`; feats.set(k, (feats.get(k) ?? 0) + 1); } },
    touch({ userId, product, headers }) {
      if (!userId || (touches.size >= maxPending && !touches.has(`${product}|${userId}`))) return;
      const cf = headers['cf-ipcountry']; const ua = headers['user-agent'];
      touches.set(`${product}|${userId}`, { userId, product, at: now(), cfCountry: String(Array.isArray(cf) ? cf[0] : cf ?? ''), ua: String(Array.isArray(ua) ? ua[0] : ua ?? '') });
    },
    async flush() {
      const f = feats; const t = [...touches.values()]; feats = new Map(); touches = new Map();
      if (f.size) { try { await saveFeatures(f); } catch (e) { merge(f); warn(e); } }
      if (t.length) { try { await saveTouches(t); } catch (e) { for (const x of t) if (!touches.has(`${x.product}|${x.userId}`)) touches.set(`${x.product}|${x.userId}`, x); warn(e); } }
    },
    pending: () => ({ features: feats.size, people: touches.size }),
  };
}
