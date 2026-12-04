import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CREEM_PRODUCTS } from '../../../../packages/billing/src/creem.ts';
import { createAdminRoutes, type AdminDeps } from './routes.ts';
import { emailConfigFrom } from './email.ts';
import { fakeDb } from './fakedb.ts';
import { DAY } from './model.ts';

const NOW = Date.parse('2026-12-10T12:00:00Z');
const iso = (d: number) => new Date(NOW + d * DAY).toISOString();
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const ES_PLUS_M = 'prod_4Az9oj6mf0bh6ljF7uTqV1';
const OWNER = { id: id(100), email: 'Owner@Example.com' }, TEAMMATE = { id: id(101), email: 'mate@example.com' }, STRANGER = { id: id(102), email: 'who@example.com' };

function setup(over: Partial<AdminDeps> = {}) {
  const db = fakeDb({
    admins: [{ email: 'mate@example.com', role: 'admin', added_by: 'owner@example.com', created_at: iso(-3) }],
    profiles: [{ id: id(1), display_name: 'Ada Obi', timezone: 'Africa/Lagos' }],
    entitlements: [{ user_id: id(1), product: 'earshelf', plan: 'plus', active: true, source: 'creem', expires_at: iso(6) }],
    trials: [{ user_id: id(2), product: 'earshelf', plan: 'pro', started_at: iso(-5), ends_at: iso(2) }],
    subscriptions: [{ user_id: id(1), provider: 'creem', provider_subscription_id: 's1', variant_id: ES_PLUS_M, status: 'active', renews_at: iso(3), ends_at: null, created_at: iso(-30), updated_at: iso(-1), customer_id: 'c1' }],
    admin_user_seen: [{ user_id: id(1), product: 'earshelf', first_seen: iso(-30), last_seen: iso(-0.5), country: 'NG', country_source: 'network', device: 'mobile', os: 'Android', browser: 'Chrome' }],
    admin_daily: [{ day: '2026-12-09', product: 'earshelf', kind: 'feature', key: 'ai_summary', n: 12 }, { day: '2026-12-09', product: 'earshelf', kind: 'active', key: 'users', n: 4 }],
    billing_events: [{ event_type: 'subscription.paid', processed_at: iso(-2), payload: { object: { product: { id: ES_PLUS_M } } } }],
    usage_counters: [{ user_id: id(1), product: 'earshelf', metric: 'ai_requests', period_start: '2026-12-01', used: 40 }, { user_id: id(1), product: 'earshelf', metric: 'server_tts_minutes', period_start: '2026-12-01', used: 90 }],
  });
  const auth = [1, 2].map((n) => ({ id: id(n), email: `u${n}@example.com`, created_at: iso(-60), last_sign_in_at: iso(-n), user_metadata: {}, app_metadata: { provider: 'email' } }));
  const confirmed: Record<string, { confirmed: boolean; banned: boolean }> = { [OWNER.id]: { confirmed: true, banned: false }, [TEAMMATE.id]: { confirmed: true, banned: false }, [STRANGER.id]: { confirmed: true, banned: false } };
  const limits: string[] = []; const sent: unknown[] = [];
  const deps: AdminDeps = {
    rest: db.rest, now: () => NOW, products: DEFAULT_CREEM_PRODUCTS, email: emailConfigFrom({ RESEND_API_KEY: 're_x', EMAIL_FROM: 'Earshelf <a@b.co>' }), push: null,
    fetchImpl: (async (_u: string, i: RequestInit) => { sent.push(JSON.parse(String(i.body))); return new Response('{"id":"e1"}', { status: 200 }); }) as unknown as typeof fetch,
    listAuthUsers: async () => auth, authUser: async (uid) => (confirmed[uid] ? { email: '', ...confirmed[uid] } : null),
    superEmails: ['owner@example.com'], superIds: [], dbBytes: async () => 400 * 1048576, storageBytes: async () => 100 * 1048576,
    limit: (k) => { limits.push(k); }, fail: (s, c, m) => Object.assign(new Error(m), { status: s, code: c }), pause: async () => {}, ...over,
  };
  const a = createAdminRoutes(deps);
  const call = (route: string, user: { id: string; email?: string }, input: { query?: string; body?: Record<string, unknown> } = {}) =>
    a.routes[route].run({ user, body: input.body ?? {}, query: new URLSearchParams(input.query ?? '') });
  return { call, db, deps, a, sent, limits, confirmed };
}
const code = async (p: Promise<unknown>) => p.then(() => 'ok', (e: { code?: string }) => e.code ?? 'error');

test('only the team gets in: the owner from settings, teammates from the table, nobody else', async () => {
  const { call, confirmed } = setup();
  assert.equal((await call('GET /v1/admin/me', OWNER) as { role: string }).role, 'super_admin');
  assert.equal((await call('GET /v1/admin/me', TEAMMATE) as { role: string }).role, 'admin');
  assert.equal(await code(call('GET /v1/admin/me', STRANGER)), 'not_admin');
  assert.equal(await code(call('GET /v1/admin/overview', STRANGER, { query: 'product=earshelf' })), 'not_admin');
  confirmed[TEAMMATE.id] = { confirmed: false, banned: false };
  const unconfirmed = setup(); unconfirmed.confirmed[OWNER.id] = { confirmed: false, banned: false };
  assert.equal(await code(unconfirmed.call('GET /v1/admin/me', OWNER)), 'not_admin');         // an unconfirmed email never counts, even when it matches
  const banned = setup(); banned.confirmed[OWNER.id] = { confirmed: true, banned: true };
  assert.equal(await code(banned.call('GET /v1/admin/me', OWNER)), 'not_admin');
});

test('the email on the token cannot be faked with different letter case, and the user id list also grants super admin', async () => {
  const { call } = setup({ superEmails: [], superIds: [OWNER.id] });
  assert.equal((await call('GET /v1/admin/me', { id: OWNER.id, email: 'anything@x.co' }) as { role: string }).role, 'super_admin');
  const two = setup(); assert.equal((await two.call('GET /v1/admin/me', { id: OWNER.id, email: 'OWNER@EXAMPLE.COM' }) as { role: string }).role, 'super_admin');
});

test('teammates can look and send, but only the super admin changes the team, limits and offers', async () => {
  const { call, db } = setup();
  for (const [r, body] of [['POST /v1/admin/team/add', { email: 'new@example.com' }], ['POST /v1/admin/team/remove', { email: 'mate@example.com' }], ['POST /v1/admin/settings', { key: 'limit_db_mb', value: 400 }], ['POST /v1/admin/offers/save', { code: 'STAY15', percent: 15 }]] as const)
    assert.equal(await code(call(r, TEAMMATE, { body })), 'super_admin_only', r);
  await call('POST /v1/admin/team/add', OWNER, { body: { email: ' New@Example.com ', role: 'admin' } });
  assert.deepEqual(db.tables.admins.map((r) => r.email), ['mate@example.com', 'new@example.com']);
  assert.equal(await code(call('POST /v1/admin/team/add', OWNER, { body: { email: 'not an email' } })), 'bad_request');
  assert.equal(await code(call('POST /v1/admin/team/remove', OWNER, { body: { email: 'owner@example.com' } })), 'bad_request');   // not yourself
  await call('POST /v1/admin/team/remove', OWNER, { body: { email: 'new@example.com' } });
  assert.equal(db.tables.admins.length, 1);
  assert.deepEqual(db.tables.admin_audit.map((r) => r.action), ['team.add', 'team.remove']);
  const t = await call('GET /v1/admin/team', TEAMMATE) as { members: Array<{ email: string; fixed: boolean }> };
  assert.deepEqual(t.members.map((m) => [m.email, m.fixed]), [['owner@example.com', true], ['mate@example.com', false]]);
});

test('overview, people, audience, features, revenue and renewals answer from the same data', async () => {
  const { call } = setup();
  const q = 'product=earshelf&days=30';
  const o = await call('GET /v1/admin/overview', TEAMMATE, { query: q }) as { kpis: { users: number; paid: number; trial: number; mrr: number; renewingSoon: number }; topFeatures: Array<{ key: string }>; countries: Array<{ code: string }> };
  assert.deepEqual([o.kpis.users, o.kpis.paid, o.kpis.trial, o.kpis.mrr, o.kpis.renewingSoon], [2, 1, 1, 9.99, 1]);
  assert.equal(o.topFeatures[0].key, 'ai_summary'); assert.equal(o.countries[0].code, 'NG');
  const u = await call('GET /v1/admin/users', TEAMMATE, { query: 'product=earshelf&q=ada' }) as { total: number; rows: Array<{ name: string; status: string }> };
  assert.deepEqual([u.total, u.rows[0].name, u.rows[0].status], [1, 'Ada Obi', 'paid']);
  assert.equal((await call('GET /v1/admin/features', TEAMMATE, { query: q }) as { rows: Array<{ key: string; uses: number }> }).rows[0].uses, 12);
  assert.equal((await call('GET /v1/admin/revenue', TEAMMATE, { query: 'product=earshelf' }) as { money: { thisMonth: number } }).money.thisMonth, 9.99);
  const r = await call('GET /v1/admin/renewals', TEAMMATE, { query: 'product=earshelf&days=7' }) as { counts: Record<string, number>; segments: { renewing: Array<{ email: string; lastContact: unknown }> } };
  assert.deepEqual([r.counts.renewing, r.counts.trial_ending], [1, 1]); assert.equal(r.segments.renewing[0].lastContact, null);
  assert.equal((await call('GET /v1/admin/audience', TEAMMATE, { query: 'product=earshelf' }) as { total: number }).total, 2);
  assert.equal(await code(call('GET /v1/admin/overview', TEAMMATE, { query: 'product=nope' })), 'bad_request');
  assert.equal(await code(call('GET /v1/admin/user', TEAMMATE, { query: 'product=earshelf&id=zzz' })), 'bad_request');
});

test('one person: details, usage this month and what they have been sent', async () => {
  const { call } = setup();
  const x = await call('GET /v1/admin/user', TEAMMATE, { query: `product=earshelf&id=${id(1)}` }) as { user: { email: string }; usage: Array<{ metric: string; used: number }>; outreach: unknown[] };
  assert.equal(x.user.email, 'u1@example.com'); assert.deepEqual(x.usage.map((r) => r.metric).sort(), ['ai_requests', 'server_tts_minutes']); assert.deepEqual(x.outreach, []);
});

test('sending: by segment or by ids, logged against the sender, the same reminder is not repeated, and a second preview shows it', async () => {
  const { call, sent, db } = setup();
  const prev = await call('POST /v1/admin/outreach/preview', TEAMMATE, { body: { product: 'earshelf', kind: 'renewal', channel: 'email', segment: 'renewing', days: 7, offer: { code: 'STAY15', percent: 15 } } }) as { count: number; willSkip: number; example: { subject: string; text: string }; ready: boolean };
  assert.deepEqual([prev.count, prev.willSkip, prev.ready], [1, 0, true]); assert.match(prev.example.subject, /renews on 13 December 2026/); assert.match(prev.example.text, /STAY15/);
  const r = await call('POST /v1/admin/outreach/send', TEAMMATE, { body: { product: 'earshelf', kind: 'renewal', channel: 'email', segment: 'renewing', offer: { code: 'STAY15', percent: 15 } } }) as { sent: number };
  assert.equal(r.sent, 1); assert.deepEqual((sent[0] as { to: string[] }).to, ['u1@example.com']);
  assert.equal(db.tables.admin_outreach[0].sent_by, 'mate@example.com'); assert.equal(db.tables.admin_audit.at(-1)!.action, 'outreach.send');
  const again = await call('POST /v1/admin/outreach/preview', TEAMMATE, { body: { product: 'earshelf', kind: 'renewal', channel: 'email', userIds: [id(1)] } }) as { willSkip: number };
  assert.equal(again.willSkip, 1);
  const log = await call('GET /v1/admin/outreach/log', TEAMMATE, { query: 'product=earshelf' }) as { rows: Array<{ status: string }> }; assert.equal(log.rows[0].status, 'sent');
  assert.equal(await code(call('POST /v1/admin/outreach/send', TEAMMATE, { body: { product: 'earshelf', kind: 'renewal', channel: 'email' } })), 'bad_request');
  assert.equal(await code(call('POST /v1/admin/outreach/send', TEAMMATE, { body: { product: 'earshelf', kind: 'nope', channel: 'email', userIds: [id(1)] } })), 'bad_request');
  assert.equal(await code(call('POST /v1/admin/outreach/send', TEAMMATE, { body: { product: 'earshelf', kind: 'renewal', channel: 'email', userIds: [id(1)], offer: { code: 'bad code!', percent: 10 } } })), 'bad_request');
  assert.equal(await code(call('POST /v1/admin/outreach/send', TEAMMATE, { body: { product: 'earshelf', kind: 'renewal', channel: 'email', userIds: [id(1)], offer: { code: 'OK1', percent: 400 } } })), 'bad_request');
});

test('usage: monthly meters with a pace projection, system size, top users, and limits only the owner can change', async () => {
  const { call, db } = setup();
  await call('POST /v1/admin/settings', OWNER, { body: { key: 'limit_ai_requests', value: 100 } });
  await call('POST /v1/admin/settings', OWNER, { body: { key: 'limit_db_mb', value: 450 } });
  const u = await call('GET /v1/admin/usage', TEAMMATE, { query: 'product=earshelf' }) as { meters: Array<{ key: string; used: number; limit: number | null; level: string; projected: number | null }>; system: Array<{ key: string; used: number; limit: number; level: string }>; top: Array<{ metric: string; people: Array<{ email: string }> }>; month: { start: string } };
  const ai = u.meters.find((m) => m.key === 'ai_requests')!; assert.deepEqual([ai.used, ai.limit], [40, 100]); assert.ok(ai.projected! > 100, 'the pace so far passes the limit'); assert.equal(ai.level, 'danger');
  assert.equal(u.meters.find((m) => m.key === 'server_tts_minutes')!.level, 'none');
  const dbm = u.system.find((m) => m.key === 'database')!; assert.deepEqual([dbm.used, dbm.limit, dbm.level], [400, 450, 'warn']); assert.equal(u.system.find((m) => m.key === 'storage')!.limit, 1024);
  assert.equal(u.top.find((t) => t.metric === 'ai_requests')!.people[0].email, 'u1@example.com'); assert.equal(u.month.start, '2026-12-01');
  await call('POST /v1/admin/settings', OWNER, { body: { key: 'limit_ai_requests', value: '' } });
  assert.equal(db.tables.admin_settings.some((r) => r.key === 'limit_ai_requests'), false);
  assert.equal(await code(call('POST /v1/admin/settings', OWNER, { body: { key: 'limit_x', value: 1 } })), 'bad_request');
  assert.equal(await code(call('POST /v1/admin/settings', OWNER, { body: { key: 'limit_db_mb', value: -5 } })), 'bad_request');
});

test('usage still answers when the database size functions are not installed yet', async () => {
  const { call } = setup({ dbBytes: async () => { throw new Error('function does not exist'); }, storageBytes: async () => null });
  const u = await call('GET /v1/admin/usage', TEAMMATE, { query: 'product=earshelf' }) as { system: Array<{ note: string }> }; assert.match(u.system[0].note, /migration 0055/);
});

test('offers are saved by the owner and offered in the composer for the right app only', async () => {
  const { call } = setup();
  await call('POST /v1/admin/offers/save', OWNER, { body: { code: 'STAY15', percent: 15, product: 'earshelf', note: 'win-back', expires_on: '2027-01-31' } });
  await call('POST /v1/admin/offers/save', OWNER, { body: { code: 'TAP10', percent: 10, product: 'tapestry' } });
  await call('POST /v1/admin/offers/save', OWNER, { body: { code: 'BOTH5', percent: 5 } });
  const t = await call('GET /v1/admin/templates', TEAMMATE, { query: 'product=earshelf' }) as { offers: Array<{ code: string }> };
  assert.deepEqual(t.offers.map((o) => o.code).sort(), ['BOTH5', 'STAY15']);
});

test('every request is rate limited per person', async () => {
  const { call, limits } = setup(); await call('GET /v1/admin/me', TEAMMATE); assert.ok(limits.includes(`admin:${TEAMMATE.id}`));
});
