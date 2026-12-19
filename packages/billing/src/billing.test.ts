import test from 'node:test';
import assert from 'node:assert/strict';
import { checkUsage, hasFeature, minimumPlanFor } from './plans.ts';

test('feature gates and usage limits', () => {
  assert.equal(hasFeature('free', 'ocr'), false);
  assert.equal(hasFeature('plus', 'ocr'), true);
  assert.equal(hasFeature('plus', 'ask_document'), false);
  assert.equal(hasFeature('pro', 'quizzes'), true);
  assert.equal(minimumPlanFor('ask_document'), 'pro');
  assert.equal(checkUsage('free', 'documents', 4).allowed, true);
  assert.equal(checkUsage('free', 'documents', 5).allowed, false);
  assert.equal(checkUsage('pro', 'offline_items', 10_000).allowed, true);
  assert.equal(checkUsage('plus', 'ai_requests', 95, 10).allowed, false);
});
