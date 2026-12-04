import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CREEM_PRODUCTS } from '../../../../packages/billing/src/creem.ts';
import { audience, buildAppUsers, featureRanking, inSegment, meter, monthProgress, overview, renewals, revenue, usersPage, DAY, type RawData, type AppUser } from './model.ts';

const NOW = Date.parse('2026-12-10T12:00:00Z');
const iso = (d: number) => new Date(NOW + d * DAY).toISOString();
const P = DEFAULT_CREEM_PRODUCTS;
const ES_PLUS_M = 'prod_4Az9oj6mf0bh6ljF7uTqV1', ES_PRO_Y = 'prod_2qSR42lVKSrnkWMrCoIKEd', TP_PLUS_M = 'prod_2TMOG8sySQw8VaXgL8Rc4c';
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const auth = (n: number, over: Record<string, unknown> = {}) => ({ id: id(n), email: `u${n}@example.com`, created_at: iso(-60 + n), last_sign_in_at: iso(-n), user_metadata: {}, app_metadata: { provider: 'email' }, ...over });
const sub = (n: number, variant: string, status: string, renewsIn: number | null, over: Record<string, unknown> = {}) => ({ user_id: id(n), provider: 'creem', provider_subscription_id: `sub_${n}`, variant_id: variant, status, renews_at: renewsIn === null ? null : iso(renewsIn), ends_at: null, created_at: iso(-30), updated_at: iso(-1), customer_id: `cus_${n}`, ...over });

// u1 Plus monthly (renews in 3 days) · u2 Pro yearly (renews in 200 days) · u3 Plus monthly cancelling (ends in 5 days) · u4 trial (ends in 2 days) · u5 free
// u6 Plus monthly past_due · u7 lapsed (expired 20 days ago) · u8 comped Pro (manual grant) · u9 Tapestry-only Plus · u10 Earshelf Plus renews in 40 days
const raw = (): RawData => ({
  authUsers: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => auth(n, n === 1 ? { user_metadata: { full_name: 'Ada Obi' }, app_metadata: { provider: 'google' } } : {})),
  profiles: [{ id: id(1), display_name: null, timezone: 'Africa/Lagos' }, { id: id(2), display_name: 'Grace Lee', timezone: 'Asia/Seoul' }, { id: id(5), display_name: null, timezone: 'UTC' }],
  entitlements: [
    { user_id: id(1), product: 'earshelf', plan: 'plus', active: true, source: 'creem', expires_at: iso(6) },
    { user_id: id(8), product: 'earshelf', plan: 'pro', active: true, source: 'owner', expires_at: null },
    { user_id: id(7), product: 'earshelf', plan: 'free', active: false, source: 'creem', expires_at: null },
  ],
  trials: [{ user_id: id(4), product: 'earshelf', plan: 'pro', started_at: iso(-5), ends_at: iso(2) }, { user_id: id(5), product: 'earshelf', plan: 'pro', started_at: iso(-40), ends_at: iso(-33) }],
  subscriptions: [
    sub(1, ES_PLUS_M, 'active', 3), sub(2, ES_PRO_Y, 'active', 200), sub(3, ES_PLUS_M, 'scheduled_cancel', 5), sub(6, ES_PLUS_M, 'past_due', -1),
    sub(7, ES_PLUS_M, 'expired', -20, { ends_at: iso(-20), updated_at: iso(-20) }), sub(9, TP_PLUS_M, 'active', 10), sub(10, ES_PLUS_M, 'active', 40),
  ],
  seen: [
    { user_id: id(1), product: 'earshelf', first_seen: iso(-50), last_seen: iso(-0.2), country: 'NG', country_source: 'network', device: 'mobile', os: 'Android', browser: 'Chrome' },
    { user_id: id(2), product: 'earshelf', first_seen: iso(-20), last_seen: iso(-3), country: 'KR', country_source: 'timezone', device: 'desktop', os: 'Windows', browser: 'Edge' },
    { user_id: id(5), product: 'earshelf', first_seen: iso(-40), last_seen: iso(-35), country: '', country_source: '', device: 'mobile', os: 'iOS', browser: 'Safari' },
    { user_id: id(9), product: 'tapestry', first_seen: iso(-2), last_seen: iso(-1), country: 'US', country_source: 'network', device: 'tablet', os: 'iOS', browser: 'Safari' },
  ],
  daily: [], 
});
const users = (r = raw()) => buildAppUsers(r, 'earshelf', P, NOW);
const by = (us: AppUser[], n: number) => us.find((u) => u.id === id(n))!;

test('each person lands in the right status, plan and price', () => {
  const us = users();
  assert.equal(us.length, 9); assert.equal(us.find((u) => u.id === id(9)), undefined);            // u9 is a Tapestry customer, not an Earshelf one
  const u1 = by(us, 1); assert.deepEqual([u1.status, u1.plan, u1.interval, u1.monthly, u1.amount, u1.name, u1.provider, u1.country], ['paid', 'plus', 'month', 9.99, 9.99, 'Ada Obi', 'google', 'NG']);
  const u2 = by(us, 2); assert.deepEqual([u2.status, u2.plan, u2.interval, u2.monthly, u2.amount, u2.name], ['paid', 'pro', 'year', 14.08, 169, 'Grace Lee']);
  assert.deepEqual([by(us, 3).status, by(us, 3).cancelling, by(us, 3).renewsAt], ['paid', true, null]);
  assert.deepEqual([by(us, 4).status, by(us, 4).plan], ['trial', 'pro']);
  assert.deepEqual([by(us, 5).status, by(us, 5).plan], ['free', 'free']);                          // an expired trial is simply free
  assert.deepEqual([by(us, 6).status, by(us, 6).atRisk], ['paid', true]);
  assert.deepEqual([by(us, 7).status, by(us, 7).plan], ['lapsed', 'free']);
  assert.deepEqual([by(us, 8).status, by(us, 8).plan, by(us, 8).monthly], ['comped', 'pro', 0]);  // a manual grant is not revenue
});

test('the renewal date is the real end of the period, not the end plus the grace days', () => {
  assert.equal(by(users(), 1).renewsAt, NOW + 3 * DAY);
  assert.equal(by(users(), 3).endsAt, NOW + 5 * DAY);
});

test('country falls back to the stored timezone when nothing better is known', () => {
  const r = raw(); r.seen = r.seen.filter((s) => s.user_id !== id(1));
  const u = by(users(r), 1); assert.deepEqual([u.country, u.countrySource], ['NG', 'timezone']);
});

test('overview adds up: users, plans, MRR and renewals', () => {
  const o = overview(users(), [], 'earshelf', NOW, 30);
  const k = o.kpis;
  assert.equal(k.users, 9); assert.equal(k.paid, 5); assert.equal(k.comped, 1); assert.equal(k.trial, 1);
  assert.equal(k.plus, 4); assert.equal(k.pro, 2);                                                   // plus: u1,u3,u6,u10 · pro: u2 + comped u8
  assert.equal(k.mrr, Math.round((9.99 * 4 + 169 / 12) * 100) / 100);
  assert.equal(k.arr, Math.round(k.mrr * 12 * 100) / 100); assert.equal(k.arpu, Math.round((k.mrr / 5) * 100) / 100);
  assert.equal(k.cancelling, 1); assert.equal(k.atRisk, 1);
  assert.equal(k.renewingSoon, 2);                                                                   // u1 in 3 days and u6 (past due, period ended yesterday)
  assert.deepEqual(o.plans.map((p) => p.n), [2, 1, 4, 2]);                                           // free, in trial, Plus, Pro
  assert.equal(o.signups.length, 30); assert.equal(o.signups.at(-1)!.total, 9);
  assert.equal(k.active.day, 1); assert.equal(k.active.week, 6);                                     // last seen in the app, or last sign-in when we have not seen them yet
});

test('registrations are counted into the right days and the running total ends at everyone', () => {
  const o = overview(users(), [], 'earshelf', NOW, 90);
  assert.equal(o.signups.reduce((n, d) => n + d.n, 0) + (o.signups[0].total - o.signups[0].n), 9);
});

test('the people list filters, searches, sorts and pages', () => {
  const us = users();
  assert.equal(usersPage(us, { q: 'ada' }).total, 1); assert.equal(usersPage(us, { q: 'U10@' }).total, 1);
  assert.equal(usersPage(us, { plan: 'plus' }).total, 4); assert.equal(usersPage(us, { status: 'trial' }).total, 1);
  assert.equal(usersPage(us, { country: 'NG' }).total, 1); assert.equal(usersPage(us, { country: 'unknown' }).total, us.filter((u) => !u.country).length);
  assert.equal(usersPage(us, { device: 'mobile' }).total, 2);
  const p = usersPage(us, { sort: 'monthly', dir: 'desc', pageSize: 5 }); assert.equal(p.rows[0].id, id(2)); assert.deepEqual([p.page, p.pages, p.rows.length], [1, 2, 5]);
  assert.equal(usersPage(us, { page: 99, pageSize: 5 }).page, 2);
});

test('renewal segments: due in 7 days, trial ending, cancelling, at risk, win-back', () => {
  const r = renewals(users(), NOW, 7);
  assert.deepEqual(r.renewing.map((u) => u.id), [id(1)]);                                           // u6 is past due so it is in at_risk, not here
  assert.deepEqual(r.trial_ending.map((u) => u.id), [id(4)]);
  assert.deepEqual(r.cancelling.map((u) => u.id), [id(3)]);
  assert.deepEqual(r.at_risk.map((u) => u.id), [id(6)]);
  assert.deepEqual(r.win_back.map((u) => u.id), [id(7)]);
  assert.equal(inSegment(by(users(), 10), 'renewing', NOW, 7), false);                              // renews in 40 days
  assert.deepEqual(renewals(users(), NOW, 45).renewing.map((u) => u.id), [id(1), id(10)]);           // wider window, soonest first
});

test('audience: countries, devices, and how sure the country is', () => {
  const a = audience(users());
  assert.equal(a.countries[0].n >= a.countries[1].n, true);
  assert.equal(a.countries.find((c) => c.code === 'NG')!.name, 'Nigeria'); assert.equal(a.countries.find((c) => c.code === 'NG')!.paid, 1);
  assert.deepEqual(a.countrySource, { network: 1, timezone: 1 });
  assert.equal(a.devices.find((d) => d.key === 'mobile')!.n, 2);
});

test('feature ranking: highest to lowest, with zeros included and the change since the last period', () => {
  const daily = [
    { day: '2026-12-08', product: 'earshelf', kind: 'feature', key: 'ai_summary', n: 40 }, { day: '2026-12-09', product: 'earshelf', kind: 'feature', key: 'listen_natural', n: 90 },
    { day: '2026-11-01', product: 'earshelf', kind: 'feature', key: 'ai_summary', n: 20 },            // previous 30 days (Nov 11 - Dec 10 is "now", Oct 12 - Nov 10 is before)
    { day: '2026-12-09', product: 'tapestry', kind: 'feature', key: 'natural_voice', n: 999 },       // another app: ignored
  ];
  const content = [{ key: 'bookmarks', user_id: id(1), at: NOW - DAY }, { key: 'bookmarks', user_id: id(1), at: NOW - 2 * DAY }, { key: 'bookmarks', user_id: id(2), at: NOW - 3 * DAY }];
  const f = featureRanking('earshelf', daily, content, NOW, 30);
  assert.deepEqual(f.rows.slice(0, 3).map((r) => [r.key, r.uses]), [['listen_natural', 90], ['ai_summary', 40], ['bookmarks', 3]]);
  assert.equal(f.rows[0].rank, 1); assert.equal(f.rows[0].share, 100); assert.equal(f.rows[1].share, 44);
  assert.equal(f.rows.find((r) => r.key === 'ai_summary')!.change, 100); assert.equal(f.rows.find((r) => r.key === 'bookmarks')!.people, 2);
  assert.ok(f.rows.some((r) => r.uses === 0), 'unused features still appear');
  assert.ok(!f.rows.some((r) => r.key === 'natural_voice'), 'features of the other app are not shown');
  for (let i = 1; i < f.rows.length; i++) assert.ok(f.rows[i - 1].uses >= f.rows[i].uses);
});

test('revenue: MRR by plan and interval, money in from paid events, and money at risk', () => {
  const r = raw(); const events = [
    { event_type: 'subscription.paid', processed_at: iso(-2), payload: { object: { product: { id: ES_PLUS_M } } } },
    { event_type: 'subscription.paid', processed_at: iso(-3), payload: { object: { product: ES_PRO_Y } } },       // the product may be a plain id
    { event_type: 'refund.created', processed_at: iso(-1), payload: { object: { product: { id: ES_PLUS_M } } } },
    { event_type: 'subscription.paid', processed_at: iso(-1), payload: { object: { product: { id: TP_PLUS_M } } } }, // another app
    { event_type: 'subscription.paid', processed_at: iso(-15), payload: { object: { product: { id: ES_PLUS_M } } } },
    { event_type: 'checkout.completed', processed_at: iso(-2), payload: { object: { product: { id: ES_PLUS_M } } } }, // not counted twice
  ];
  const v = revenue(users(r), r.subscriptions, events, 'earshelf', P, NOW);
  assert.equal(v.money.thisMonth, Math.round((9.99 + 169 - 9.99) * 100) / 100); assert.equal(v.money.refunds, 1); assert.equal(v.money.payments, 2);
  assert.equal(v.money.lastMonth, 9.99); assert.equal(v.grid.find((g) => g.plan === 'pro' && g.interval === 'year')!.n, 1);
  assert.equal(v.atRisk.cancelling, 1); assert.equal(v.atRisk.pastDue, 1); assert.equal(v.comped, 1); assert.equal(v.byMonth.length, 12);
  assert.equal(v.byMonth.at(-1)!.month, '2026-12');
});

test('meters warn early, using the pace so far this month', () => {
  assert.equal(meter('x', 'X', 'n', 50, 100).level, 'ok'); assert.equal(meter('x', 'X', 'n', 75, 100).level, 'warn'); assert.equal(meter('x', 'X', 'n', 95, 100).level, 'danger');
  assert.equal(meter('x', 'X', 'n', 30, 100, 130).level, 'danger');                                  // fine now, but the month's pace goes past the limit
  assert.equal(meter('x', 'X', 'n', 30, null).level, 'none');
  const m = monthProgress(NOW); assert.equal(m.start, '2026-12-01'); assert.equal(m.end, '2026-12-31'); assert.equal(m.daysLeft, 22);
});
