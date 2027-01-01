import test from 'node:test';
import assert from 'node:assert/strict';
import { assertPurchaseAllowed, consumptionOnly } from './consumptionOnly.ts';

test('D19: the native shell is consumption-only, the web build is not', () => {
  assert.equal(consumptionOnly(true), true);
  assert.equal(consumptionOnly(false), false);
});

test('D19: checkout/portal entry points refuse to run in the shell', () => {
  assert.throws(() => assertPurchaseAllowed(true), /not available in this app/);
  assert.doesNotThrow(() => assertPurchaseAllowed(false));
});
