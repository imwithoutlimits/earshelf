import type { CreemProductMap } from '../../../../packages/billing/src/creem.ts';
import { createLoader, type Loader } from './data.ts';
import { KINDS, TEMPLATES, emailReady, type EmailConfig, type Offer, type OutreachKind } from './email.ts';
import { DAY, audience, buildAppUsers, featureRanking, meter, monthProgress, overview, renewals, revenue, usersPage, SEGMENTS, type AppUser, type AuthUser, type Meter, type Segment } from './model.ts';
import { MAX_PER_SEND, alreadySent, compose, sendOutreach, type Channel, type OutreachDeps } from './outreach.ts';
import { PRODUCTS, labelFor, type Product } from './track.ts';

type Json = Record<string, unknown>;
type Rest = <T = unknown>(path: string, init?: { method?: string; body?: unknown; prefer?: string }) => Promise<T>;
interface Ctx { user: { id: string; email?: string }; body: Json; query: URLSearchParams }
interface Route { auth: boolean; run: (c: Ctx) => Promise<unknown> }
export type Role = 'super_admin' | 'admin';

export interface AdminDeps {
  rest: Rest; now: () => number; products: CreemProductMap; email: EmailConfig; fetchImpl?: typeof fetch; push: OutreachDeps['push'];
  listAuthUsers: () => Promise<AuthUser[]>;
  /** The account behind a sign-in, to be sure the email was confirmed and the account is not blocked. */
  authUser: (id: string) => Promise<{ email?: string; confirmed: boolean; banned: boolean } | null>;
  superEmails: string[]; superIds: string[];
  dbBytes: () => Promise<number | null>; storageBytes: () => Promise<number | null>;
  limit: (key: string, max: number, windowMs: number) => void; fail: (status: number, code: string, message: string) => Error;
  pause?: (ms: number) => Promise<void>;
}

const EMAIL_RE = /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/;
const CODE_RE = /^[A-Za-z0-9_-]{3,32}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i; // only to keep anything else out of a database query
export const LIMIT_KEYS = ['limit_ai_requests', 'limit_tts_minutes', 'limit_db_mb', 'limit_storage_mb'] as const;
const DEFAULT_LIMITS: Record<string, number | null> = { limit_ai_requests: null, limit_tts_minutes: null, limit_db_mb: 500, limit_storage_mb: 1024 };
const mb = (bytes: number) => Math.round((bytes / 1048576) * 10) / 10;

export function createAdminRoutes(d: AdminDeps): { routes: Record<string, Route>; loader: Loader; roleOf: (u: { id: string; email?: string }) => Promise<Role | null> } {
  const loader = createLoader({ rest: d.rest, listAuthUsers: d.listAuthUsers, now: d.now });
  const roles = new Map<string, { role: Role | null; exp: number }>();

  /** Who may use the dashboard: the owner(s) named in settings, plus the team added in the dashboard. Email must be confirmed, so a look-alike sign-up cannot get in. */
  async function roleOf(u: { id: string; email?: string }): Promise<Role | null> {
    const hit = roles.get(u.id); if (hit && hit.exp > d.now()) return hit.role;
    const email = (u.email ?? '').trim().toLowerCase();
    let role: Role | null = null;
    if (email && d.superEmails.includes(email)) role = 'super_admin';
    else if (d.superIds.includes(u.id)) role = 'super_admin';
    else if (email) { const rows = await d.rest<Array<{ role: Role }>>(`admins?email=eq.${encodeURIComponent(email)}&select=role`).catch(() => []); role = rows[0]?.role ?? null; }
    if (role) { const a = await d.authUser(u.id).catch(() => null); if (!a || !a.confirmed || a.banned) role = null; }
    roles.set(u.id, { role, exp: d.now() + 300_000 });
    if (roles.size > 500) roles.clear();
    return role;
  }

  const audit = (actor: string, action: string, detail: Json = {}) => d.rest('admin_audit', { method: 'POST', prefer: 'return=minimal', body: { actor, action, detail } }).catch(() => {});
  const bad = (m: string) => d.fail(400, 'bad_request', m);
  const product = (q: URLSearchParams | Json): Product => { const p = q instanceof URLSearchParams ? q.get('product') : q.product; if (p !== 'earshelf' && p !== 'tapestry') throw bad('Choose an app: earshelf or tapestry.'); return p; };
  const daysOf = (q: URLSearchParams) => { const n = Number(q.get('days') ?? 30); return [7, 30, 90, 365].includes(n) ? n : 30; };

  /** Wraps a handler: signed in, on the team, within the rate limit, and (when asked) a super admin. */
  const guard = (need: Role | null, run: (c: Ctx, who: { email: string; role: Role }) => Promise<unknown>): Route => ({
    auth: true,
    run: async (c) => {
      const role = await roleOf(c.user);
      if (!role) throw d.fail(403, 'not_admin', 'This account is not on the team.');
      if (need === 'super_admin' && role !== 'super_admin') throw d.fail(403, 'super_admin_only', 'Only a super admin can do this.');
      d.limit(`admin:${c.user.id}`, 1500, 3600_000);
      return run(c, { email: (c.user.email ?? '').toLowerCase(), role });
    },
  });

  const usersOf = async (p: Product) => buildAppUsers(await loader.raw(), p, d.products, d.now());
  const settings = async (): Promise<Record<string, number | null>> => {
    const rows = await d.rest<Array<{ key: string; value: unknown }>>('admin_settings?select=key,value').catch(() => []);
    const out = { ...DEFAULT_LIMITS };
    for (const r of rows) if (r.key in out) out[r.key] = typeof r.value === 'number' ? r.value : null;
    return out;
  };
  const pickRecipients = async (p: Product, body: Json, now: number): Promise<AppUser[]> => {
    const all = await usersOf(p);
    if (Array.isArray(body.userIds)) {
      const ids = new Set((body.userIds as unknown[]).filter((x): x is string => typeof x === 'string' && UUID.test(x)));
      return all.filter((u) => ids.has(u.id)).slice(0, MAX_PER_SEND);
    }
    if (typeof body.segment === 'string' && (SEGMENTS as string[]).includes(body.segment)) {
      const days = [7, 14, 30].includes(Number(body.days)) ? Number(body.days) : 7;
      return renewals(all, now, days)[body.segment as Segment].slice(0, MAX_PER_SEND);
    }
    throw bad('Choose who to send to.');
  };
  const parseOffer = (o: unknown): Offer | null => {
    if (!o || typeof o !== 'object') return null; const x = o as Json;
    if (typeof x.code !== 'string' || !x.code.trim()) return null;
    if (!CODE_RE.test(x.code.trim())) throw bad('A discount code can have letters, numbers, - and _ (3 to 32 characters).');
    const pct = x.percent === null || x.percent === '' || x.percent === undefined ? null : Number(x.percent);
    if (pct !== null && (!Number.isFinite(pct) || pct < 1 || pct > 100)) throw bad('The discount must be between 1 and 100 percent.');
    return { code: x.code.trim(), percent: pct };
  };
  const parseOutreach = (b: Json) => {
    const kind = b.kind as OutreachKind; const channel = b.channel as Channel;
    if (!KINDS.includes(kind)) throw bad('Choose a kind of message.'); if (channel !== 'email' && channel !== 'push') throw bad('Choose email or push.');
    const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : undefined);
    return { kind, channel, subject: text(b.subject, 200), body: text(b.body, 5000), offer: parseOffer(b.offer) };
  };
  const outreachDeps = (): OutreachDeps => ({ rest: d.rest, now: d.now, email: d.email, fetchImpl: d.fetchImpl, push: d.push, pause: d.pause });

  const routes: Record<string, Route> = {
    'GET /v1/admin/me': guard(null, async (c, who) => ({
      email: who.email, role: who.role, products: PRODUCTS,
      email_provider: { provider: d.email.provider, ready: emailReady(d.email), from: d.email.from || null }, push_ready: !!d.push,
    })),

    'GET /v1/admin/overview': guard(null, async (c) => {
      const p = product(c.query), days = daysOf(c.query), raw = await loader.raw(), now = d.now();
      const users = buildAppUsers(raw, p, d.products, now);
      const feats = featureRanking(p, raw.daily, await loader.content(p, days), now, days);
      const aud = audience(users);
      return { ...overview(users, raw.daily, p, now, days), topFeatures: feats.rows.slice(0, 6), countries: aud.countries.slice(0, 8), devices: aud.devices };
    }),

    'GET /v1/admin/users': guard(null, async (c) => {
      const p = product(c.query); const q = c.query;
      const dir = q.get('dir') === 'asc' ? 'asc' : 'desc';
      const page = usersPage(await usersOf(p), { q: q.get('q') ?? '', plan: q.get('plan') ?? '', status: q.get('status') ?? '', country: q.get('country') ?? '', device: q.get('device') ?? '', sort: q.get('sort') ?? 'joined', dir, page: Number(q.get('page') ?? 1), pageSize: Number(q.get('pageSize') ?? 25) });
      return page;
    }),

    'GET /v1/admin/export': guard(null, async (c) => { const p = product(c.query); return { rows: (await usersOf(p)).slice(0, 20_000) }; }),

    'GET /v1/admin/user': guard(null, async (c) => {
      const p = product(c.query); const id = c.query.get('id') ?? ''; if (!UUID.test(id)) throw bad('Choose a person.');
      const u = (await usersOf(p)).find((x) => x.id === id); if (!u) throw d.fail(404, 'not_found', 'That person is not in this app.');
      const m = monthProgress(d.now());
      const [history, usage] = await Promise.all([
        d.rest<Array<Json>>(`admin_outreach?user_id=eq.${id}&product=eq.${p}&select=kind,channel,subject,offer_code,status,error,sent_by,created_at&order=created_at.desc&limit=20`).catch(() => []),
        d.rest<Array<{ metric: string; used: number }>>(`usage_counters?user_id=eq.${id}&product=eq.${p}&period_start=gte.${m.start}&select=metric,used`).catch(() => []),
      ]);
      return { user: u, outreach: history, usage: usage.map((r) => ({ metric: r.metric, used: Number(r.used) })) };
    }),

    'GET /v1/admin/audience': guard(null, async (c) => audience(await usersOf(product(c.query)))),

    'GET /v1/admin/features': guard(null, async (c) => {
      const p = product(c.query), days = daysOf(c.query), raw = await loader.raw();
      return featureRanking(p, raw.daily, await loader.content(p, days), d.now(), days);
    }),

    'GET /v1/admin/revenue': guard(null, async (c) => {
      const p = product(c.query), raw = await loader.raw(), now = d.now();
      return revenue(buildAppUsers(raw, p, d.products, now), raw.subscriptions, await loader.billingEvents(), p, d.products, now);
    }),

    'GET /v1/admin/renewals': guard(null, async (c) => {
      const p = product(c.query); const days = [7, 14, 30].includes(Number(c.query.get('days'))) ? Number(c.query.get('days')) : 7; const now = d.now();
      const seg = renewals(await usersOf(p), now, days);
      const all = Object.values(seg).flat().map((u) => u.id);
      // When each person was last sent anything, so the list can say "reminded 2 days ago".
      const last = new Map<string, { kind: string; at: string }>();
      if (all.length) for (const r of await d.rest<Array<{ user_id: string; kind: string; created_at: string }>>(`admin_outreach?product=eq.${p}&status=eq.sent&user_id=in.(${[...new Set(all)].slice(0, 300).join(',')})&select=user_id,kind,created_at&order=created_at.desc&limit=600`).catch(() => [])) if (!last.has(r.user_id)) last.set(r.user_id, { kind: r.kind, at: r.created_at });
      const shape = (u: AppUser) => ({ ...u, lastContact: last.get(u.id) ?? null });
      return { product: p, days, counts: Object.fromEntries(SEGMENTS.map((s) => [s, seg[s].length])), segments: Object.fromEntries(SEGMENTS.map((s) => [s, seg[s].slice(0, 300).map(shape)])), emailReady: emailReady(d.email), pushReady: !!d.push };
    }),

    'GET /v1/admin/templates': guard(null, async (c) => {
      const p = product(c.query);
      const offers = await d.rest<Array<Json>>(`admin_offers?active=eq.true&select=id,product,code,percent,note,expires_on&order=created_at.desc`).catch(() => []);
      return { templates: TEMPLATES, offers: offers.filter((o) => !o.product || o.product === p), emailReady: emailReady(d.email), provider: d.email.provider };
    }),

    'POST /v1/admin/outreach/preview': guard(null, async (c) => {
      const p = product(c.body), o = parseOutreach(c.body), now = d.now(); const to = await pickRecipients(p, c.body, now);
      if (!to.length) return { count: 0, willSkip: 0, example: null, ready: emailReady(d.email) };
      const skip = await alreadySent(d.rest, now, p, o.kind, o.channel, to.map((u) => u.id));
      const ex = compose({ ...o, product: p }, to[0], d.email);
      return { count: to.length, willSkip: skip.size, example: { to: to[0].email, subject: ex.subject, text: ex.text }, ready: o.channel === 'email' ? emailReady(d.email) : !!d.push && p === 'earshelf' };
    }),

    'POST /v1/admin/outreach/send': guard(null, async (c, who) => {
      d.limit(`admin-send:${c.user.id}`, 40, 3600_000);
      const p = product(c.body), o = parseOutreach(c.body); const to = await pickRecipients(p, c.body, d.now());
      if (!to.length) throw bad('There is nobody to send to.');
      const out = await sendOutreach(outreachDeps(), { product: p, ...o, recipients: to, actor: who.email, force: c.body.force === true });
      await audit(who.email, 'outreach.send', { product: p, kind: o.kind, channel: o.channel, sent: out.sent, failed: out.failed, skipped: out.skipped, offer: o.offer?.code ?? null });
      return out;
    }),

    'GET /v1/admin/outreach/log': guard(null, async (c) => {
      const p = product(c.query); const n = Math.min(200, Math.max(10, Number(c.query.get('limit') ?? 50)));
      return { rows: await d.rest<Array<Json>>(`admin_outreach?product=eq.${p}&select=email,kind,channel,subject,offer_code,status,error,sent_by,created_at&order=created_at.desc&limit=${n}`) };
    }),

    'GET /v1/admin/offers': guard(null, async (c) => {
      const p = product(c.query);
      return { rows: (await d.rest<Array<Json>>('admin_offers?select=id,product,code,percent,note,expires_on,active,created_by,created_at&order=created_at.desc&limit=100')).filter((o) => !o.product || o.product === p) };
    }),
    'POST /v1/admin/offers/save': guard('super_admin', async (c, who) => {
      const offer = parseOffer({ code: c.body.code, percent: c.body.percent }); if (!offer) throw bad('Enter the discount code.');
      const prod = c.body.product === 'earshelf' || c.body.product === 'tapestry' ? c.body.product : null;
      const exp = typeof c.body.expires_on === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(c.body.expires_on) ? c.body.expires_on : null;
      const row = { ...(typeof c.body.id === 'string' && UUID.test(c.body.id) ? { id: c.body.id } : {}), product: prod, code: offer.code, percent: offer.percent, note: typeof c.body.note === 'string' ? c.body.note.slice(0, 200) : null, expires_on: exp, active: c.body.active !== false, created_by: who.email };
      await d.rest('admin_offers', { method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal', body: row });
      await audit(who.email, 'offer.save', { code: offer.code, percent: offer.percent, product: prod });
      return { ok: true };
    }),
    'POST /v1/admin/offers/delete': guard('super_admin', async (c, who) => {
      const id = String(c.body.id ?? ''); if (!UUID.test(id)) throw bad('Choose an offer.');
      await d.rest(`admin_offers?id=eq.${id}`, { method: 'DELETE', prefer: 'return=minimal' }); await audit(who.email, 'offer.delete', { id }); return { ok: true };
    }),

    'GET /v1/admin/usage': guard(null, async (c) => {
      const p = product(c.query), now = d.now(), m = monthProgress(now), set = await settings(), raw = await loader.raw();
      const rows = await d.rest<Array<{ user_id: string; metric: string; used: number }>>(`usage_counters?product=eq.${p}&period_start=gte.${m.start}&select=user_id,metric,used&limit=50000`).catch(() => []);
      const sum = new Map<string, number>(), per = new Map<string, Map<string, number>>();
      for (const r of rows) { sum.set(r.metric, (sum.get(r.metric) ?? 0) + Number(r.used)); const pm = per.get(r.metric) ?? new Map(); pm.set(r.user_id, (pm.get(r.user_id) ?? 0) + Number(r.used)); per.set(r.metric, pm); }
      const emails = new Map(raw.authUsers.map((a) => [a.id, a.email ?? '']));
      const pace = (used: number) => used / m.fraction;
      const meters: Meter[] = [
        meter('ai_requests', 'AI requests', 'requests', sum.get('ai_requests') ?? 0, set.limit_ai_requests, pace(sum.get('ai_requests') ?? 0), 'Summaries, quizzes, questions and drafts made by the AI model this month.'),
        meter('server_tts_minutes', 'Natural voice (Plus and Pro)', 'minutes', sum.get('server_tts_minutes') ?? 0, set.limit_tts_minutes, pace(sum.get('server_tts_minutes') ?? 0), 'Minutes of natural voice made this month by paying members.'),
        meter('kokoro_preview_minutes', 'Natural voice (Free)', 'minutes', sum.get('kokoro_preview_minutes') ?? 0, null, null, 'Minutes of natural voice made this month within the free daily allowance.'),
        meter('audio_exports', 'Audio exports', 'exports', sum.get('audio_exports') ?? 0, null, null, 'Audiobooks and podcast episodes made this month.'),
      ];
      const [db, storage] = await Promise.all([d.dbBytes().catch(() => null), d.storageBytes().catch(() => null)]);
      const system: Meter[] = [
        meter('database', 'Database', 'MB', db === null ? 0 : mb(db), set.limit_db_mb, null, db === null ? 'Could not be read. Run migration 0055 so the dashboard can see the database size.' : 'Shared by both apps.'),
        meter('storage', 'File storage', 'MB', storage === null ? 0 : mb(storage), set.limit_storage_mb, null, storage === null ? 'Could not be read. Run migration 0055 so the dashboard can see storage.' : 'Audio, documents and podcast files, shared by both apps.'),
      ];
      const top = [...per].map(([metric, byUser]) => ({ metric, label: labelFor(metric), people: [...byUser].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([id, used]) => ({ id, email: emails.get(id) ?? '', used: Math.round(used * 10) / 10 })) }));
      return { product: p, month: { start: m.start, end: m.end, daysLeft: m.daysLeft }, meters, system, top, limits: set };
    }),
    'POST /v1/admin/settings': guard('super_admin', async (c, who) => {
      const key = String(c.body.key ?? ''); if (!(LIMIT_KEYS as readonly string[]).includes(key)) throw bad('Unknown setting.');
      const raw = c.body.value; const value = raw === null || raw === '' ? null : Number(raw);
      if (value !== null && (!Number.isFinite(value) || value < 0 || value > 1e12)) throw bad('Enter a number, or leave it empty for no limit.');
      if (value === null) await d.rest(`admin_settings?key=eq.${key}`, { method: 'DELETE', prefer: 'return=minimal' });
      else await d.rest('admin_settings?on_conflict=key', { method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal', body: { key, value, updated_by: who.email, updated_at: new Date(d.now()).toISOString() } });
      await audit(who.email, 'setting.change', { key, value }); return { ok: true };
    }),

    'GET /v1/admin/team': guard(null, async () => {
      const rows = await d.rest<Array<{ email: string; role: Role; added_by: string | null; created_at: string }>>('admins?select=email,role,added_by,created_at&order=created_at');
      const fixed = d.superEmails.map((email) => ({ email, role: 'super_admin' as Role, added_by: null, created_at: null, fixed: true }));
      const seen = new Set(d.superEmails);
      const audit_ = await d.rest<Array<Json>>('admin_audit?select=actor,action,detail,created_at&order=created_at.desc&limit=30').catch(() => []);
      return { members: [...fixed, ...rows.filter((r) => !seen.has(r.email)).map((r) => ({ ...r, fixed: false }))], audit: audit_ };
    }),
    'POST /v1/admin/team/add': guard('super_admin', async (c, who) => {
      const email = String(c.body.email ?? '').trim().toLowerCase(); const role = c.body.role === 'super_admin' ? 'super_admin' : 'admin';
      if (!EMAIL_RE.test(email) || email.length > 200) throw bad('Enter a valid email address.');
      if (d.superEmails.includes(email)) throw bad('That person is already a super admin through the server settings.');
      await d.rest('admins?on_conflict=email', { method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal', body: { email, role, added_by: who.email } });
      roles.clear(); await audit(who.email, 'team.add', { email, role }); return { ok: true };
    }),
    'POST /v1/admin/team/remove': guard('super_admin', async (c, who) => {
      const email = String(c.body.email ?? '').trim().toLowerCase();
      if (email === who.email) throw bad('You cannot remove yourself.');
      if (d.superEmails.includes(email)) throw bad('That super admin is set on the server. Change ADMIN_SUPER_EMAILS to remove them.');
      await d.rest(`admins?email=eq.${encodeURIComponent(email)}`, { method: 'DELETE', prefer: 'return=minimal' });
      roles.clear(); await audit(who.email, 'team.remove', { email }); return { ok: true };
    }),
  };
  return { routes, loader, roleOf };
}
