import test from 'node:test';
import assert from 'node:assert/strict';
import { PRODUCT_TABLES, deletionPlan } from './persistence.ts';

test("deleting one app content is scoped to the user and product", () => {
  const plan = deletionPlan('user-1', 'earshelf');
  assert.ok(plan.every((p) => p.includes('user_id=eq.user-1')));
  for (const t of PRODUCT_TABLES) assert.ok(plan.includes(`${t}?user_id=eq.user-1&product=eq.earshelf`));
  assert.ok(plan.includes('documents?user_id=eq.user-1'));
  assert.ok(!plan.some((p) => p.includes('tapestry')));
  const other = deletionPlan('user-1', 'tapestry');
  assert.ok(!other.some((p) => p.startsWith('documents?') || p.startsWith('document_pronunciations?')));
  assert.ok(other.filter((p) => PRODUCT_TABLES.some((t) => p.startsWith(`${t}?`))).every((p) => p.includes('product=eq.tapestry')));
  assert.ok(other.includes('well_items?user_id=eq.user-1'));
});
