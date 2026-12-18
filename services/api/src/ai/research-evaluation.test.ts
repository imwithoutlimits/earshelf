import test from 'node:test';
import assert from 'node:assert/strict';
import { RESEARCH_GOLDEN_TOPICS, RESEARCH_EVALUATION_DIMENSIONS } from './research-evaluation.ts';

test('golden research topics have unique IDs and usable prompts', () => {
  assert.equal(RESEARCH_GOLDEN_TOPICS.length, 12);
  const ids = RESEARCH_GOLDEN_TOPICS.map((topic) => topic.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const topic of RESEARCH_GOLDEN_TOPICS) {
    assert.ok(topic.category.trim());
    assert.ok(topic.prompt.trim().length >= 40);
  }
});

test('research evaluation rubric covers quality, evidence and operational dimensions', () => {
  const expectedDimensions = ['factual_accuracy', 'citation_precision', 'evidence_coverage', 'source_authority', 'uncertainty_handling', 'latency', 'estimated_cost'] as const;
  for (const dimension of expectedDimensions) {
    assert.ok(RESEARCH_EVALUATION_DIMENSIONS.includes(dimension));
  }
});
