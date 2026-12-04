import test from 'node:test';
import assert from 'node:assert/strict';
import { emailConfigFrom, emailReady, fill, render, sendEmail, templateVars, TEMPLATES } from './email.ts';
import { compose, sendOutreach, MAX_PER_SEND, type OutreachDeps } from './outreach.ts';
import { fakeDb } from './fakedb.ts';
import { DAY, type AppUser } from './model.ts';

const NOW = Date.parse('2026-12-10T12:00:00Z');
const user = (n: number, over: Partial<AppUser> = {}): AppUser => ({
  id: `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`, email: `u${n}@example.com`, name: n === 1 ? 'Ada Obi' : '', provider: 'email', product: 'earshelf', joined: NOW - 30 * DAY, lastSeen: NOW - DAY,
  country: 'NG', countrySource: 'network', device: 'mobile', os: 'Android', browser: 'Chrome', plan: 'plus', status: 'paid', interval: 'month', monthly: 9.99, amount: 9.99, renewsAt: NOW + 3 * DAY,
  endsAt: null, trialEndsAt: null, subStatus: 'active', source: 'creem', customerId: 'cus', cancelling: false, atRisk: false, everPaid: true, ...over,
});
const cfg = (env: Record<string, string> = {}) => emailConfigFrom({ EMAIL_PROVIDER: 'resend', RESEND_API_KEY: 're_x', EMAIL_FROM: 'Earshelf <hello@example.com>', APP_URL_EARSHELF: 'https://earshelf.example.com', ...env });

test('the provider comes from settings, and is "none" until it is really usable', () => {
  assert.equal(emailConfigFrom({}).provider, 'none');
  assert.equal(emailConfigFrom({ RESEND_API_KEY: 're_x' }).provider, 'resend');
  assert.equal(emailConfigFrom({ EMAIL_PROVIDER: 'resend' }).provider, 'none');                     // chosen but no key
  assert.equal(emailConfigFrom({ EMAIL_PROVIDER: 'webhook', EMAIL_WEBHOOK_URL: 'https://hook.example.com/x' }).provider, 'webhook');
  assert.equal(emailReady(emailConfigFrom({ RESEND_API_KEY: 're_x' })), false);                      // Resend also needs a from address
  assert.equal(emailReady(cfg()), true);
});

test('templates fill in the person, the date and the amount; unknown placeholders vanish', () => {
  const v = templateVars({ name: 'Ada Obi', email: 'a@b.c', product: 'earshelf', plan: 'plus', dateMs: Date.parse('2026-12-13T00:00:00Z'), amount: 9.99, interval: 'month' }, cfg());
  assert.equal(fill('Hi {{name}}, {{plan}} on {{date}} for {{amount}} {{oops}}!', v), 'Hi Ada, Plus on 13 December 2026 for $9.99 !');
  assert.equal(templateVars({ name: '', email: '', product: 'tapestry', plan: 'pro', dateMs: null, amount: 169, interval: 'year' }, cfg()).name, 'there');
  assert.equal(templateVars({ name: '', email: '', product: 'tapestry', plan: 'pro', dateMs: null, amount: 169, interval: 'year' }, cfg()).amount, '$169.00 for the year');
});

test('an offer is added to any message that does not already place the code', () => {
  const v = templateVars({ name: 'Ada', email: '', product: 'earshelf', plan: 'plus', dateMs: NOW, amount: 9.99, interval: 'month' }, cfg(), { code: 'STAY15', percent: 15 });
  assert.match(fill(TEMPLATES.win_back.body, v), /use the code STAY15 for 15% off at checkout/);
  assert.equal((fill('Use {{code}} now', v).match(/STAY15/g) ?? []).length, 1);
  assert.doesNotMatch(fill(TEMPLATES.renewal.body, templateVars({ name: 'Ada', email: '', product: 'earshelf', plan: 'plus', dateMs: NOW, amount: 9.99, interval: 'month' }, cfg())), /code/);
});

test('HTML is safe: what a customer or an admin types cannot add tags or links to the page', () => {
  const v = templateVars({ name: '<img src=x onerror=alert(1)>', email: '', product: 'earshelf', plan: 'plus', dateMs: NOW, amount: 0, interval: 'month' }, cfg());
  const m = render('Hello {{name}}', 'Hi {{name}}\n\nSee {{link}}', v, 'Earshelf, 1 Example Street\nReply STOP to opt out');
  assert.ok(!m.html.includes('<img')); assert.ok(m.html.includes('&lt;img')); assert.match(m.html, /<a href="https:\/\/earshelf\.example\.com">/); assert.match(m.text, /Reply STOP to opt out$/);
  assert.equal(templateVars({ name: '', email: '', product: 'earshelf', plan: 'plus', dateMs: null, amount: 0, interval: null }, cfg({ APP_URL_EARSHELF: 'javascript:alert(1)' })).link, '');
});

test('Resend and webhook requests are shaped correctly, and failures are reported plainly', async () => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const ok = (async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response(JSON.stringify({ id: 'em_1' }), { status: 200 }); }) as unknown as typeof fetch;
  const msg = { to: 'a@b.c', subject: 'S', text: 'T', html: '<p>T</p>' };
  assert.deepEqual(await sendEmail(cfg({ EMAIL_REPLY_TO: 'help@example.com' }), msg, ok), { ok: true, id: 'em_1' });
  const body = JSON.parse(String(calls[0].init.body)); assert.deepEqual([calls[0].url, body.to, body.reply_to, body.from], ['https://api.resend.com/emails', ['a@b.c'], 'help@example.com', 'Earshelf <hello@example.com>']);
  assert.equal((calls[0].init.headers as Record<string, string>).Authorization, 'Bearer re_x');
  const hook = emailConfigFrom({ EMAIL_PROVIDER: 'webhook', EMAIL_WEBHOOK_URL: 'https://hook.example.com/x', EMAIL_WEBHOOK_TOKEN: 'tok' });
  assert.equal((await sendEmail(hook, msg, ok)).ok, true); assert.equal((calls[1].init.headers as Record<string, string>).Authorization, 'Bearer tok'); assert.equal(JSON.parse(String(calls[1].init.body)).subject, 'S');
  const refuse = (async () => new Response(JSON.stringify({ message: 'domain not verified' }), { status: 403 })) as unknown as typeof fetch;
  assert.deepEqual(await sendEmail(cfg(), msg, refuse), { ok: false, configured: true, error: 'Resend 403: domain not verified' });
  const boom = (async () => { throw new Error('network down'); }) as unknown as typeof fetch;
  assert.deepEqual(await sendEmail(cfg(), msg, boom), { ok: false, configured: true, error: 'network down' });
  assert.equal((await sendEmail(emailConfigFrom({}), msg, ok)).ok, false);
});

function deps(over: Partial<OutreachDeps> = {}, seed: Record<string, Array<Record<string, unknown>>> = {}) {
  const db = fakeDb(seed); const sent: Array<Record<string, unknown>> = [];
  const fetchImpl = (async (_u: string, init: RequestInit) => { sent.push(JSON.parse(String(init.body))); return new Response(JSON.stringify({ id: 'em' }), { status: 200 }); }) as unknown as typeof fetch;
  const d: OutreachDeps = { rest: db.rest, now: () => NOW, email: cfg({ ADMIN_EMAIL_FOOTER: 'Reply to unsubscribe' }), fetchImpl, push: null, pause: async () => {}, ...over };
  return { d, db, sent };
}

test('renewal reminders go out, are logged, and carry the renewal date and the offer', async () => {
  const { d, db, sent } = deps();
  const r = await sendOutreach(d, { product: 'earshelf', kind: 'renewal', channel: 'email', recipients: [user(1), user(2)], offer: { code: 'STAY15', percent: 15 }, actor: 'owner@example.com' });
  assert.deepEqual([r.sent, r.failed, r.skipped], [2, 0, 0]);
  assert.equal(String(sent[0].subject), 'Your Earshelf Plus renews on 13 December 2026');                  // the offer sentence is in the message, not the subject assert.match(String(sent[0].text), /^Hi Ada,/); assert.match(String(sent[1].text), /^Hi there,/);
  assert.match(String(sent[0].text), /STAY15.*15% off/); assert.match(String(sent[0].text), /Reply to unsubscribe$/);
  assert.equal(db.tables.admin_outreach.length, 2); assert.deepEqual([db.tables.admin_outreach[0].status, db.tables.admin_outreach[0].sent_by, db.tables.admin_outreach[0].offer_code], ['sent', 'owner@example.com', 'STAY15']);
});

test('the same reminder is not sent twice in a week, unless it is forced', async () => {
  const seed = { admin_outreach: [{ product: 'earshelf', user_id: user(1).id, kind: 'renewal', channel: 'email', status: 'sent', created_at: new Date(NOW - 2 * DAY).toISOString() }] };
  const { d, sent } = deps({}, seed);
  const r = await sendOutreach(d, { product: 'earshelf', kind: 'renewal', channel: 'email', recipients: [user(1), user(2)], actor: 'a@b.c' });
  assert.deepEqual([r.sent, r.skipped], [1, 1]); assert.equal(sent.length, 1); assert.match(r.results[0].error ?? '', /Already sent/);
  const forced = await sendOutreach(d, { product: 'earshelf', kind: 'renewal', channel: 'email', recipients: [user(1)], actor: 'a@b.c', force: true });
  assert.equal(forced.sent, 1);
  const old = deps({}, { admin_outreach: [{ product: 'earshelf', user_id: user(1).id, kind: 'renewal', channel: 'email', status: 'sent', created_at: new Date(NOW - 9 * DAY).toISOString() }] });
  assert.equal((await sendOutreach(old.d, { product: 'earshelf', kind: 'renewal', channel: 'email', recipients: [user(1)], actor: 'a@b.c' })).sent, 1);
});

test('with no email provider nothing is sent and the log says why', async () => {
  const { d, db } = deps({ email: emailConfigFrom({}) });
  const r = await sendOutreach(d, { product: 'earshelf', kind: 'renewal', channel: 'email', recipients: [user(1)], actor: 'a@b.c' });
  assert.deepEqual([r.sent, r.notConfigured], [0, 1]); assert.equal(db.tables.admin_outreach[0].status, 'not_configured');
});

test('a provider failure is recorded for that person and the rest still go', async () => {
  let n = 0; const fetchImpl = (async () => (++n === 1 ? new Response(JSON.stringify({ message: 'bounced' }), { status: 422 }) : new Response('{}', { status: 200 }))) as unknown as typeof fetch;
  const { d } = deps({ fetchImpl });
  const r = await sendOutreach(d, { product: 'earshelf', kind: 'win_back', channel: 'email', recipients: [user(1, { status: 'lapsed', endsAt: NOW - 10 * DAY }), user(2, { status: 'lapsed', endsAt: NOW - 5 * DAY })], actor: 'a@b.c' });
  assert.deepEqual([r.failed, r.sent], [1, 1]); assert.match(r.results[0].error ?? '', /bounced/);
});

test('custom messages need a subject and a body; a send is limited in size', async () => {
  const { d } = deps();
  await assert.rejects(sendOutreach(d, { product: 'earshelf', kind: 'custom', channel: 'email', recipients: [user(1)], actor: 'a@b.c' }), /needs a subject/);
  await assert.rejects(sendOutreach(d, { product: 'earshelf', kind: 'renewal', channel: 'email', recipients: Array.from({ length: MAX_PER_SEND + 1 }, (_, i) => user(i + 1)), actor: 'a@b.c' }), /at most/);
  const r = await sendOutreach(d, { product: 'earshelf', kind: 'custom', channel: 'email', recipients: [user(1)], subject: 'Hello {{name}}', body: 'Thanks, {{name}}.', actor: 'a@b.c' });
  assert.equal(r.sent, 1);
});

test('push reminders go to the devices a person turned on, skip those who did not, and clear dead devices', async () => {
  const sub = { endpoint: 'https://fcm.googleapis.com/x', keys: { p256dh: 'p', auth: 'a' } };
  const seed = { notifications: [
    { id: 'n1', user_id: user(1).id, product: 'earshelf', kind: 'push_subscription', payload: { sub } },
    { id: 'n2', user_id: user(3).id, product: 'earshelf', kind: 'push_subscription', payload: { sub: { ...sub, endpoint: 'https://fcm.googleapis.com/dead' } } },
  ] };
  const pushes: Array<{ title: string; body: string }> = [];
  const { d, db } = deps({ push: async (s, m) => { pushes.push(m); return s.endpoint.endsWith('dead') ? { ok: false, gone: true, status: 410 } : { ok: true }; } }, seed);
  const r = await sendOutreach(d, { product: 'earshelf', kind: 'renewal', channel: 'push', recipients: [user(1), user(2), user(3)], actor: 'a@b.c' });
  assert.deepEqual([r.sent, r.skipped, r.failed], [1, 1, 1]); assert.match(pushes[0].title, /renews on/); assert.ok(pushes[0].body.length <= 140);
  assert.equal(db.tables.notifications.length, 1);                                                  // the dead device was removed
  const t = await sendOutreach(d, { product: 'tapestry', kind: 'renewal', channel: 'push', recipients: [user(1, { product: 'tapestry' })], actor: 'a@b.c' });
  assert.equal(t.notConfigured, 1);
});

test('compose picks the right date for each kind', () => {
  const c = cfg();
  assert.match(compose({ kind: 'trial_ending', product: 'earshelf' }, user(1, { status: 'trial', trialEndsAt: NOW + 2 * DAY, renewsAt: null, plan: 'pro' }), c).subject, /trial ends 12 December 2026/);
  assert.match(compose({ kind: 'cancelling', product: 'earshelf' }, user(1, { cancelling: true, endsAt: NOW + 5 * DAY, renewsAt: null }), c).subject, /ends on 15 December 2026/);
  assert.match(compose({ kind: 'win_back', product: 'earshelf' }, user(1, { status: 'lapsed', plan: 'free', endsAt: NOW - 10 * DAY, renewsAt: null }), c).text, /Plus plan ended on 30 November 2026/);
});
