import goldenTopics from './research-golden-topics.json' with { type: 'json' };

export const RESEARCH_GOLDEN_TOPICS = goldenTopics;

export const RESEARCH_EVALUATION_DIMENSIONS = [
  'factual_accuracy',
  'citation_precision',
  'citation_completeness',
  'evidence_coverage',
  'source_authority',
  'source_independence',
  'perspective_balance',
  'uncertainty_handling',
  'depth_and_usefulness',
  'repeatability',
  'latency',
  'estimated_cost',
] as const;
