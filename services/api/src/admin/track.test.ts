import test from 'node:test';
import assert from 'node:assert/strict';
import { createTracker, featureOf, productOf, labelFor, ROUTE_FEATURES, FEATURE_LABELS } from './track.ts';
import { fakeDb } from './fakedb.ts';

const U1 = '11111111-1111-1111-1111-111111111111', U2 = '22222222-2222-2222-2222-222222222222';
const T0 = Date.parse('2026-12-02T10:00:00Z');
const android = 'Mozilla/5.0 (Linux; Android 13; SM-A346B) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36';

test('which feature a request is, and which app it belongs to', () => {
  assert.equal(featureOf('POST', '/v1/chunks', 'earshelf'), 'listen_natural');
  assert.equal(featureOf('POST', '/v1/chunks', 'tapestry'), null);                 // an Earshelf-only route is not counted for Tapestry
  assert.equal(featureOf('GET', '/v1/plan', 'earshelf'), null);                    // background calls are not features
  assert.equal(featureOf('POST', '/v1/vaults/join', 'tapestry'), 'vaults');
  assert.equal(productOf('/v1/tapestry/narrate', new URLSearchParams(), {}), 'tapestry');
  assert.equal(productOf('/v1/vaults/create', new URLSearchParams(), { product: 'tapestry' }), 'tapestry');
  assert.equal(productOf('/v1/vaults/create', new URLSearchParams('product=tapestry'), {}), 'tapestry');
  assert.equal(productOf('/v1/ai/summary', new URLSearchParams(), {}), 'earshelf');
});
test('every counted feature has a readable name', () => {
  for (const { key } of Object.values(ROUTE_FEATURES)) assert.ok(FEATURE_LABELS[key], key);
  assert.equal(labelFor('listen_natural'), 'Natural voice listening'); assert.equal(labelFor('some_new_thing'), 'some new thing');
});

test('uses are added up per day and feature, and saved on top of what is already there', async () => {
  const db = fakeDb({ admin_daily: [{ day: '2026-12-02', product: 'earshelf', kind: 'feature', key: 'ai_summary', n: 5 }] });
  const tr = createTracker({ rest: db.rest, now: () => T0 });
  tr.use('earshelf', 'ai_summary'); tr.use('earshelf', 'ai_summary'); tr.use('earshelf', 'listen_natural'); tr.use('tapestry', 'natural_voice');
  assert.deepEqual(tr.pending(), { features: 3, people: 0 });
  await tr.flush();
  const rows = db.tables.admin_daily.map((r) => `${r.product}:${r.key}=${r.n}`).sort();
  assert.deepEqual(rows, ['earshelf:ai_summary=7', 'earshelf:listen_natural=1', 'tapestry:natural_voice=1']);
  assert.deepEqual(tr.pending(), { features: 0, people: 0 });
});

test('people are recorded once with country and device, and counted as active once per day', async () => {
  const db = fakeDb({ profiles: [{ id: U1, timezone: 'Africa/Lagos' }, { id: U2, timezone: 'UTC' }] });
  let now = T0; const tr = createTracker({ rest: db.rest, now: () => now });
  tr.touch({ userId: U1, product: 'earshelf', headers: { 'user-agent': android } });
  tr.touch({ userId: U1, product: 'earshelf', headers: { 'user-agent': android } });     // same person twice in the minute
  tr.touch({ userId: U2, product: 'earshelf', headers: { 'cf-ipcountry': 'GB', 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0 Safari/537.36' } });
  await tr.flush();
  const seen = Object.fromEntries(db.tables.admin_user_seen.map((r) => [r.user_id, r]));
  assert.deepEqual([seen[U1].country, seen[U1].country_source, seen[U1].device, seen[U1].os], ['NG', 'timezone', 'mobile', 'Android']);
  assert.deepEqual([seen[U2].country, seen[U2].country_source, seen[U2].device, seen[U2].browser], ['GB', 'network', 'desktop', 'Chrome']);
  const active = () => db.tables.admin_daily.filter((r) => r.kind === 'active').map((r) => `${r.day}:${r.n}`);
  assert.deepEqual(active(), ['2026-12-02:2']);
  // later the same day: still the same two people, not four
  now += 3_600_000; tr.touch({ userId: U1, product: 'earshelf', headers: { 'user-agent': android } }); await tr.flush();
  assert.deepEqual(active(), ['2026-12-02:2']);
  assert.equal(seen[U1].first_seen, '2026-12-02T10:00:00.000Z');
  // next day: counted again
  now += 86_400_000; tr.touch({ userId: U1, product: 'earshelf', headers: {} }); await tr.flush();
  assert.deepEqual(active().sort(), ['2026-12-02:2', '2026-12-03:1']);
  assert.equal(db.tables.admin_user_seen.find((r) => r.user_id === U1)!.country, 'NG'); // a known country is not lost when this request had none
});

test('the same person in two apps is two rows, and a failed save is kept for the next try', async () => {
  const db = fakeDb(); let fail = true;
  const rest: typeof db.rest = (async (p: string, i?: never) => { if (fail && p.startsWith('admin_daily')) throw new Error('db down'); return db.rest(p, i); }) as typeof db.rest;
  const errors: unknown[] = []; const tr = createTracker({ rest, now: () => T0, onError: (e) => errors.push(e) });
  tr.touch({ userId: U1, product: 'earshelf', headers: {} }); tr.touch({ userId: U1, product: 'tapestry', headers: {} }); tr.use('tapestry', 'wells');
  await tr.flush();
  assert.equal(errors.length, 2); assert.deepEqual(tr.pending(), { features: 1, people: 2 }); assert.equal(db.tables.admin_user_seen?.length ?? 0, 0); // nothing half-saved
  fail = false; await tr.flush();
  assert.equal(db.tables.admin_user_seen.length, 2); assert.equal(db.tables.admin_daily.filter((r) => r.key === 'wells').length, 1);
  assert.equal(db.tables.admin_daily.find((r) => r.kind === 'active' && r.product === 'earshelf')!.n, 1); // counted once, not twice, after the retry
});

test('memory is bounded: past the limit new things are dropped, not stored', () => {
  const db = fakeDb(); const tr = createTracker({ rest: db.rest, now: () => T0, maxPending: 2 });
  tr.use('earshelf', 'a'); tr.use('earshelf', 'b'); tr.use('earshelf', 'c'); tr.use('earshelf', 'a');
  tr.touch({ userId: U1, product: 'earshelf', headers: {} }); tr.touch({ userId: U2, product: 'earshelf', headers: {} }); tr.touch({ userId: '33333333-3333-3333-3333-333333333333', product: 'earshelf', headers: {} });
  assert.deepEqual(tr.pending(), { features: 2, people: 2 });
});
