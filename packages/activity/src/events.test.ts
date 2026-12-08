import test from 'node:test';
import assert from 'node:assert/strict';
import { makeActivityEvent, isProductActivityEvent } from './events.ts';

const base = { eventId: 'event-1', product: 'tapestry' as const, userId: 'user-1', eventName: 'passage_saved' as const, occurredAt: '2026-12-08T12:00:00.000Z', localDate: '2026-12-08', timezone: 'Africa/Lagos' };

test('activity event contract keeps only allowlisted metadata', () => {
  const event = makeActivityEvent({ ...base, entityType: 'passage', entityId: 'PSA.23.1-6', properties: { count: 2, kind: 'bookmark', prayerText: 'private words', documentTitle: 'private title', minutes: 4 } });
  assert.ok(event);
  assert.deepEqual(event.properties, { count: 2, kind: 'bookmark', minutes: 4 });
  assert.equal(event.schemaVersion, 1);
  assert.equal(isProductActivityEvent(event), true);
});

test('activity event contract rejects invalid dates, products and free-text property values', () => {
  assert.equal(makeActivityEvent({ ...base, localDate: 'not-a-date' }), null);
  assert.equal(makeActivityEvent({ ...base, product: 'other' as 'tapestry' }), null);
  assert.equal(makeActivityEvent({ ...base, entityId: 'a private title with spaces' }), null);
  const event = makeActivityEvent({ ...base, properties: { kind: 'A long private sentence with spaces' } });
  assert.ok(event);
  assert.equal(event.properties, undefined);
  assert.equal(isProductActivityEvent({ ...event, schemaVersion: 2 }), false);
});
