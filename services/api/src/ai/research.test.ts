import test from 'node:test';
import assert from 'node:assert/strict';
import { buildResearchArticle, buildResearchEvidencePack, dedupeResearchSources, excerptMatchesSource, normalizeFirecrawlResults, normalizeSearxngResults, researchEvidenceBudget, type ResearchSource } from './research.ts';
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
    JSON.stringify({ approved: true, issues: [], caveats: ['One study is observational.'], claimReviews: [{ claimIndex: 0, status: 'verified', note: 'The cited source supports this statement.', supportingEvidence: [{ sourceId: 'S1', excerpt: 'Evidence about the topic, including measured outcomes and limitations.' }] }] }),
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

test('research article withholds when the audit leaves no claim with verifiable evidence', async () => {
  const markdown = `# A useful article\n\n${'Detailed article text. '.repeat(40)} [S1]`;
  const ai = fakeAi([
    JSON.stringify({ searchQueries: ['subject evidence'], sections: [{ heading: 'Evidence', purpose: 'Explain' }] }),
    JSON.stringify({ title: 'A useful article', summary: 'Summary', markdown, caveats: [] }),
    JSON.stringify({ approved: false, issues: ['Unsupported numerical claim.'], caveats: [] }),
  ]);
  await assert.rejects(buildResearchArticle(ai, 'Explain this subject.', async () => sources), /no cited claim with verifiable supporting evidence/);
});

test('evidence verification can reject a weak claim and retain a qualified claim with a note', async () => {
  const first = `This claim is not supported by the cited evidence. ${'The available material does not establish this conclusion. '.repeat(4)} [S1]`;
  const second = `This finding is promising but should be interpreted cautiously. ${'The available studies provide useful context but have important limits. '.repeat(4)} [S2]`;
  const ai = fakeAi([
    JSON.stringify({ searchQueries: ['subject evidence'], sections: [{ heading: 'Evidence', purpose: 'Explain' }] }),
    JSON.stringify({ title: 'A useful article', summary: 'Summary', markdown: `# A useful article\n\n${first}\n\n${second}`, caveats: [] }),
    JSON.stringify({ approved: true, issues: [], caveats: [], claimReviews: [{ claimIndex: 0, status: 'rejected', note: 'The source does not support this statement.', supportingEvidence: [] }, { claimIndex: 1, status: 'qualified', note: 'The evidence is observational and does not establish causation.', supportingEvidence: [{ sourceId: 'S2', excerpt: 'Independent context, methodological limitations and alternative interpretations.' }] }] }),
  ]);
  const out = await buildResearchArticle(ai, 'Explain this subject.', async () => sources);
  assert.doesNotMatch(out.markdown, /not supported by the cited evidence/);
  assert.match(out.markdown, /interpreted cautiously/);
  assert.equal(out.claims.length, 1);
  assert.equal(out.claims[0].verificationStatus, 'qualified');
  assert.match(out.claims[0].verificationNote ?? '', /observational/);
});

test('evidence verification requests additional research and the engine searches again before delivery', async () => {
  const firstDraft = `# A useful article\n\n${'A reported figure needs a primary source. '.repeat(12)} [S1]`;
  const secondDraft = `# A useful article\n\n${'The primary evidence supports a careful conclusion. '.repeat(12)} [S2]`;
  const ai = fakeAi([
    JSON.stringify({ searchQueries: ['subject evidence'], sections: [{ heading: 'Evidence', purpose: 'Explain' }] }),
    JSON.stringify({ title: 'A useful article', summary: 'Summary', markdown: firstDraft, caveats: [] }),
    JSON.stringify({ approved: true, issues: [], caveats: [], claimReviews: [{ claimIndex: 0, status: 'needs_research', note: 'A primary source is needed for the reported figure.', supportingEvidence: [] }] }),
    JSON.stringify({ title: 'A useful article', summary: 'Updated summary', markdown: secondDraft, caveats: [] }),
    JSON.stringify({ approved: true, issues: [], caveats: [], claimReviews: [{ claimIndex: 0, status: 'verified', note: 'The primary source supports the statement.', supportingEvidence: [{ sourceId: 'S2', excerpt: 'Independent context, methodological limitations and alternative interpretations.' }] }] }),
  ]);
  let searches = 0;
  const out = await buildResearchArticle(ai, 'Explain this subject.', async (queries) => { searches++; if (searches > 1) assert.ok(queries.some((q) => /primary source/i.test(q))); return sources; });
  assert.equal(searches, 2);
  assert.equal(out.claims[0].verificationStatus, 'verified');
  assert.equal(out.claims[0].supportingEvidence?.length, 1);
});

test('durable research mode requires an evaluation for every source and a review for every cited claim', async () => {
  const markdown = `# Evidence-led findings\n\n${'The available material supports a cautious interpretation of the subject. '.repeat(8)} [S1]`;
  const ai = fakeAi([
    JSON.stringify({ workingTitle: 'Evidence-led findings', audience: 'Student', thesis: 'Evidence first', scope: 'Defined scope', freshness: 'Recent', searchQueries: ['subject evidence', 'subject independent review'], sections: [{ heading: 'Findings', purpose: 'Synthesis' }], assumptions: [] }),
    JSON.stringify({ sources: sources.map((s) => ({ id: s.id, sourceType: 'expert_commentary', quality: 'moderate', relevance: 0.8, rationale: 'Relevant independent analysis.', independent: true, duplicateOf: null })) }),
    JSON.stringify({ title: 'Evidence-led findings', summary: 'A cautious synthesis.', markdown, caveats: [] }),
    JSON.stringify({ approved: true, issues: [], caveats: [], claimReviews: [{ claimIndex: 0, status: 'verified', note: 'The citation supports the statement.', supportingEvidence: [{ sourceId: 'S1', excerpt: 'Evidence about the topic, including measured outcomes and limitations.' }] }] }),
  ]);
  const out = await buildResearchArticle(ai, 'Explain the subject.', async () => sources, { evaluateSources: true, strictVerification: true });
  assert.equal(ai.calls, 4);
  assert.equal(out.sources[0].quality, 'moderate');
  assert.equal(out.sources[0].independent, true);
  assert.equal(out.claims[0].verificationStatus, 'verified');
});


test('source deduplication canonicalises tracking URLs and near-identical syndicated text', () => {
  const rows: ResearchSource[] = [
    { id: '', title: 'A primary report', url: 'https://www.example.org/report?utm_source=newsletter#top', publishedDate: null, content: 'The same substantive report about education outcomes and the evidence supporting policy choices.'.repeat(8) },
    { id: '', title: 'A primary report copy', url: 'https://example.org/report?fbclid=123', publishedDate: null, content: 'The same substantive report about education outcomes and the evidence supporting policy choices.'.repeat(8) },
    { id: '', title: 'An independent study', url: 'https://research.example.net/study', publishedDate: null, content: 'A separate study using a different method and a distinct sample to assess learning outcomes.'.repeat(8) },
  ];
  assert.equal(dedupeResearchSources(rows).length, 2);
});

test('source evaluation provider formatting failures fall back transparently without falsely validating authority', async () => {
  const markdown = `# A useful article\n\n${'The retrieved evidence supports a cautious explanation with clear limitations. '.repeat(8)} [S1]`;
  const ai = fakeAi([
    JSON.stringify({ searchQueries: ['subject evidence'], sections: [{ heading: 'Evidence', purpose: 'Explain' }] }),
    'not valid JSON',
    JSON.stringify({ title: 'A useful article', summary: 'A cautious summary.', markdown, caveats: [] }),
    JSON.stringify({ approved: true, issues: [], caveats: [], claimReviews: [{ claimIndex: 0, status: 'verified', note: 'The source supports the statement.', supportingEvidence: [{ sourceId: 'S1', excerpt: 'Evidence about the topic, including measured outcomes and limitations.' }] }] }),
  ]);
  const out = await buildResearchArticle(ai, 'Explain this subject.', async () => sources, { evaluateSources: true, strictVerification: true });
  assert.match(out.sources[0].rationale, /metadata-only assessment/);
  assert.equal(out.sources[0].independent, false);
  assert.ok(out.caveats.some((caveat) => /automated source evaluation was unavailable/i.test(caveat)));
});


test('SearXNG JSON results normalize into research sources', () => {
  const out = normalizeSearxngResults({ results: [
    { title: 'A study', url: 'https://example.org/study', content: 'Full search excerpt', publishedDate: '2026-11-01' },
    { title: 'Unsafe URL', url: 'javascript:alert(1)', content: 'ignore' },
  ] });
  assert.equal(out.length, 1);
  assert.equal(out[0].title, 'A study');
  assert.equal(out[0].publishedDate, '2026-11-01');
  assert.equal(out[0].content, 'Full search excerpt');
});

test('Firecrawl v2 search results retain scraped Markdown and reject non-HTTPS URLs', () => {
  const out = normalizeFirecrawlResults({ success: true, data: [
    { title: 'A full article', url: 'https://example.org/article', markdown: '# Article\\n\\nFull text', metadata: { publishedDate: '2026-10-10', author: 'A. Writer' } },
    { title: 'Bad URL', url: 'http://example.net/article', markdown: 'not secure' },
  ] });
  assert.equal(out.length, 1);
  assert.match(out[0].content, /Full text/);
  assert.equal(out[0].author, 'A. Writer');
  assert.equal(out[0].publishedDate, '2026-10-10');
});


test('Firecrawl v2 category response shape is also normalized', () => {
  const out = normalizeFirecrawlResults({ success: true, data: { web: [
    { title: 'Research paper', url: 'https://example.org/paper', description: 'Paper abstract' },
  ] } });
  assert.equal(out.length, 1);
  assert.equal(out[0].title, 'Research paper');
});

test('approved=false with a verified claim delivers caveated instead of withholding', async () => {
  const markdown = `# A useful article\n\n${'Detailed article text with evidence. '.repeat(30)} [S1]`;
  const ai = fakeAi([
    JSON.stringify({ searchQueries: ['subject evidence'], sections: [{ heading: 'Evidence', purpose: 'Explain' }] }),
    JSON.stringify({ title: 'A useful article', summary: 'Summary', markdown, caveats: [] }),
    JSON.stringify({ approved: false, issues: ['One overstatement elsewhere.'], caveats: [], claimReviews: [{ claimIndex: 0, status: 'verified', note: 'Supported.', supportingEvidence: [{ sourceId: 'S1', excerpt: 'Evidence about the topic, including measured outcomes and limitations.' }] }] }),
  ]);
  const out = await buildResearchArticle(ai, 'Explain this subject.', async () => sources);
  assert.equal(out.claims[0].verificationStatus, 'verified');
  assert.ok(out.caveats.some((c) => /did not fully approve/.test(c)));
});

test('excerpt matching normalises curly quotes, whitespace and markdown', () => {
  assert.equal(excerptMatchesSource('the  study\u2019s **measured** outcomes were clear', 'Results: the study\'s measured outcomes were clear and replicated.'), true);
  assert.equal(excerptMatchesSource('a completely invented quotation here', 'Results: the study outcomes were clear.'), false);
});

test('missing claim review marks the claim qualified, not verified, and still delivers', async () => {
  const first = `${'First supported finding with enough detail. '.repeat(10)} [S1]`;
  const second = `${'Second finding that the verifier skipped entirely. '.repeat(10)} [S2]`;
  const ai = fakeAi([
    JSON.stringify({ searchQueries: ['subject evidence'], sections: [{ heading: 'Evidence', purpose: 'Explain' }] }),
    JSON.stringify({ title: 'A useful article', summary: 'Summary', markdown: `# Title\n\n${first}\n\n${second}`, caveats: [] }),
    JSON.stringify({ approved: true, issues: [], caveats: [], claimReviews: [{ claimIndex: 0, status: 'verified', note: 'Supported.', supportingEvidence: [{ sourceId: 'S1', excerpt: 'Evidence about the topic, including measured outcomes and limitations.' }] }] }),
  ]);
  const out = await buildResearchArticle(ai, 'Explain this subject.', async () => sources);
  assert.equal(out.claims.length, 2);
  assert.equal(out.claims[0].verificationStatus, 'verified');
  assert.equal(out.claims[1].verificationStatus, 'qualified');
});

test('excerpt mismatch is claim-local: qualified claim, article still delivered', async () => {
  const first = `${'First supported finding with enough detail. '.repeat(10)} [S1]`;
  const second = `${'Second finding with a paraphrased excerpt. '.repeat(10)} [S2]`;
  const ai = fakeAi([
    JSON.stringify({ searchQueries: ['subject evidence'], sections: [{ heading: 'Evidence', purpose: 'Explain' }] }),
    JSON.stringify({ title: 'A useful article', summary: 'Summary', markdown: `# Title\n\n${first}\n\n${second}`, caveats: [] }),
    JSON.stringify({ approved: true, issues: [], caveats: [], claimReviews: [
      { claimIndex: 0, status: 'verified', note: 'Supported.', supportingEvidence: [{ sourceId: 'S1', excerpt: 'Evidence about the topic, including measured outcomes and limitations.' }] },
      { claimIndex: 1, status: 'verified', note: 'Supported.', supportingEvidence: [{ sourceId: 'S2', excerpt: 'This sentence was paraphrased and does not appear verbatim anywhere.' }] },
    ] }),
  ]);
  const out = await buildResearchArticle(ai, 'Explain this subject.', async () => sources);
  assert.equal(out.claims[1].verificationStatus, 'qualified');
  assert.ok(out.caveats.some((c) => /verifiable source excerpt/.test(c)));
});

test('writing evidence budget is a guard below the Groq 413 pack size (not proof)', () => {
  // Prod smoke 2026-12-19: 40k-char quick pack -> Groq 413 in ~25ms on
  // every attempt. Quick/detailed packs are now materially smaller.
  // NOTE: budget covers the evidence pack only; total request also includes
  // system prompt, query, outline, instructions + completion budget, so this
  // does not prove Groq accepts the request. Post-deploy smoke must verify.
  assert.equal(researchEvidenceBudget('quick'), 24_000);
  assert.equal(researchEvidenceBudget('detailed'), 32_000);
  assert.equal(researchEvidenceBudget('comprehensive'), 64_000);
});

test('assembled evidence pack never exceeds budget, formatting included', () => {
  // Per-source text budgeting alone let headers (title/URL/date/labels) and
  // separators push the formatted pack over budget. The assembled pack —
  // the thing actually sent — must fit, even with long titles/URLs and the
  // maximum source count per depth. Still a guard, not proof vs Groq 413.
  const counts = { quick: 8, detailed: 18, comprehensive: 36 } as const;
  for (const depth of ['quick', 'detailed', 'comprehensive'] as const) {
    const many: ResearchSource[] = Array.from({ length: counts[depth] }, (_, i) => ({
      id: `S${i + 1}`,
      title: `A very long source title about the topic ${'with extra words '.repeat(20)}${i}`,
      url: `https://example.org/${'long-path-segment/'.repeat(10)}report-${i}?q=${'x'.repeat(120)}`,
      publishedDate: '2026-12-01',
      sourceType: 'peer_reviewed', quality: 'high',
      content: 'Evidence sentence with measured outcomes and limitations. '.repeat(400),
    }));
    const pack = buildResearchEvidencePack(many, depth);
    assert.ok(pack.length <= researchEvidenceBudget(depth), `${depth} pack ${pack.length} exceeds budget ${researchEvidenceBudget(depth)}`);
    assert.match(pack, /\[S1\]/);
    // Few sources: per-source cap still applies, pack well under budget.
    const few = buildResearchEvidencePack(many.slice(0, 2), depth);
    assert.ok(few.length <= researchEvidenceBudget(depth));
  }
  assert.equal(buildResearchEvidencePack([], 'quick'), '');
});
