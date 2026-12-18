export type ResearchDepth = 'quick' | 'detailed' | 'comprehensive';
export interface ResearchBrief { workingTitle: string; audience: string; thesis: string; scope: string; freshness: string; searchQueries: string[]; sections: Array<{ heading: string; purpose: string }>; assumptions: string[] }
export interface ResearchArticle {
  title: string; summary: string; markdown: string; outline: ResearchBrief['sections']; brief: ResearchBrief;
  sources: Array<{ id: string; title: string; url: string; publishedDate: string | null; author: string | null; publisher: string; searchProvider?: string; sourceType: 'peer_reviewed' | 'government' | 'official_statistics' | 'news' | 'expert_commentary' | 'other'; quality: 'high' | 'moderate' | 'limited'; relevance: number; rationale: string; excerpt: string; independent: boolean; duplicateOf: string | null }>;
  claims: Array<{ text: string; sourceIds: string[]; verificationStatus: 'verified' | 'qualified'; verificationNote?: string; supportingEvidence?: Array<{ sourceId: string; excerpt: string }> }>;   caveats: string[]; researchedAt: string; execution?: Record<string, Array<{ provider: string; model: string; latencyMs: number; completedAt: string; success: boolean; error?: string }>>;
}
