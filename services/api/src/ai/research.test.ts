import test from 'node:test';
import assert from 'node:assert/strict';
import { buildResearchArticle, type ResearchSource } from './research.ts';
import type { AiProvider } from './provider.ts';

const sources: ResearchSource[] = [
  { id: 'S1', title: 'Official research', url: 'https://example.org/report', publishedDate: '2026-12-01', content: 'Evidence about the topic, including measured outcomes and limitations.'.repeat(30) },
  { id: 'S2', title: 'Independent review', url: 'https://example.net/review', publishedDate: '2026-11-20', content: 'Independent context, methodological limitations and alternative interpretations.'.repeat(25) },
];
function fakeAi(replies: string[]): AiProvider & { calls: number } {
  const ai = { id: 'fake', model: 'fake-model', calls: 0, async complete() { return replies[ai.calls++] ?? ''; } };
  return ai;
}

test('research article uses a research outline, writes with source references, and passes an evidence audit', async () => {
  const markdown = `# A useful article\n\n${'A detailed evidence-led paragraph with context, explanation and practical implications. '.repeat(12)}\n\n## What the evidence shows\n\n${'The source supports this point, with its limitations explained. '.repeat(12)} [S1]\n\n## Conclusion\n\nA careful conclusion.`;
  const ai = fakeAi([
    JSON.stringify({ workingTitle: 'A useful article', audience: 'general', thesis: 'Evidence matters', searchQueries: ['current evidence about the topic', 'practical implications and limitations'], sections: [{ heading: 'Evidence', purpose: 'Explain findings' }], assumptions: [], researchGaps: [] }),
    JSON.stringify({ title: 'A useful article', summary: 'A concise evidence summary.', markdown, caveats: [] }),
    JSON.stringify({ approved: true, issues: [], caveats: ['One study is observational.'] }),
  ]);
  const out = await buildResearchArticle(ai, 'Explain the evidence and practical implications.', async (queries) => { assert.equal(queries.length, 2); assert.match(queries[0], /current evidence/); return sources; });
  assert.equal(ai.calls, 3);
  assert.equal(out.sources[0].id, 'S1');
  assert.equal(out.caveats[0], 'One study is observational.');
  assert.match(out.markdown, /\[S1\]/);
  assert.match(out.markdown, /https:\/\/example\.net\/review/);
});

test('research article rejects citations that do not map to retrieved sources', async () => {
  const markdown = `# A useful article\n\n${'Detailed article text. '.repeat(40)} [S99]`;
  const ai = fakeAi([
    JSON.stringify({ searchQueries: ['subject evidence'], sections: [{ heading: 'Evidence', purpose: 'Explain' }] }),
    JSON.stringify({ title: 'A useful article', summary: 'Summary', markdown, caveats: [] }),
  ]);
  await assert.rejects(buildResearchArticle(ai, 'Explain this subject.', async () => sources), /valid citations/);
  assert.equal(ai.calls, 2);
});

test('research article rejects an evidence audit that does not approve the draft', async () => {
  const markdown = `# A useful article\n\n${'Detailed article text. '.repeat(40)} [S1]`;
  const ai = fakeAi([
    JSON.stringify({ searchQueries: ['subject evidence'], sections: [{ heading: 'Evidence', purpose: 'Explain' }] }),
    JSON.stringify({ title: 'A useful article', summary: 'Summary', markdown, caveats: [] }),
    JSON.stringify({ approved: false, issues: ['Unsupported numerical claim.'], caveats: [] }),
  ]);
  await assert.rejects(buildResearchArticle(ai, 'Explain this subject.', async () => sources), /did not pass its evidence check/);
});
