import { test } from 'node:test';
import assert from 'node:assert/strict';
import { usagePeriodStart } from './entitlements.ts';

test('monthly period start is the 1st UTC, so month-boundary refunds target the consumption month', () => {
  assert.equal(usagePeriodStart('ai_requests', new Date('2026-11-30T23:59:00Z')), '2026-11-01');
  assert.equal(usagePeriodStart('ai_requests', new Date('2026-12-01T00:01:00Z')), '2026-12-01');
});
