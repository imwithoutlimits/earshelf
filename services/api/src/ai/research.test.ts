import test from 'node:test';
import assert from 'node:assert/strict';
import { buildResearchArticle, buildResearchEvidencePack, buildSectionEvidencePack, dedupeResearchSources, rankResearchSources, normalizeFirecrawlResults, normalizeSearxngResults, type ResearchSource } from './research.ts';
import type { AiProvider } from './provider.ts';
import { RESEARCH_GOLDEN_TOPICS, RESEARCH_EVALUATION_DIMENSIONS } from './research-evaluation.ts';

const sources: ResearchSource[] = [
  { id: 'S1', title: 'Official research', url: 'https://example.org/report', publishedDate: '2026-12-01', content: 'Evidence about the topic, including measured outcomes and limitations.'.repeat(30) },
  { id: 'S2', title: 'Independent review', url: 'https://example.net/review', publishedDate: '2026-11-20', content: 'Independent context, methodological limitations and alternative interpretations.'.repeat(25) },
];
function fakeAi(replies: string[]): AiProvider & { calls: number } {
  const ai = { id: 'fake', model: 'fake-model', calls: 0, async complete(_system: string, user: string) {
    const reply = replies[ai.calls++] ?? '';
    if (!user.includes('NUMBERED CLAIM UNITS:')) return reply;
    let parsed: { approved?: boolean; issues?: string[]; caveats?: string[]; claimReviews?: Array<{ claimIndex: number; status: 'verified' | 'qualified' | 'rejected' | 'needs_research'; note: string; supportingEvidence?: Array<{ sourceId: string; excerpt: string }> }> };
    let units: Array<{ index: number; kind: string; blockIndex?: number; text: string; sourceIds: string[] }>;
    try {
      parsed = JSON.parse(reply);
      const raw = user.split('NUMBERED CLAIM UNITS:\n')[1]?.split('\n\nSOURCES:')[0] ?? '[]';
      units = JSON.parse(raw);
    } catch { return reply; }
    if (!Array.isArray(parsed.claimReviews)) return reply;
    const citedBlocks = [...new Set(units.filter((unit) => unit.kind === 'article_block' && unit.sourceIds.length > 0).map((unit) => unit.blockIndex))];
    const reviews = units.map((unit) => {
      if (unit.kind === 'title' || unit.kind === 'summary' || !unit.sourceIds.length || /^#{1,6}\s/.test(unit.text)) {
        return { claimIndex: unit.index, status: 'verified' as const, note: 'NON_FACTUAL', supportingEvidence: [] };
      }
      const ordinal = citedBlocks.indexOf(unit.blockIndex);
      const original = parsed.claimReviews?.[ordinal] ?? parsed.claimReviews?.[0];
      return original ? { ...original, claimIndex: unit.index } : { claimIndex: unit.index, status: 'needs_research' as const, note: 'No matching fixture review.', supportingEvidence: [] };
    });
    return JSON.stringify({ ...parsed, claimReviews: reviews });
  } };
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

test('research article rejects an evidence audit that does not approve the draft', async () => {
  const markdown = `# A useful article\n\n${'Detailed article text. '.repeat(40)} [S1]`;
  const ai = fakeAi([
    JSON.stringify({ searchQueries: ['subject evidence'], sections: [{ heading: 'Evidence', purpose: 'Explain' }] }),
    JSON.stringify({ title: 'A useful article', summary: 'Summary', markdown, caveats: [] }),
    JSON.stringify({ approved: false, issues: ['Unsupported numerical claim.'], caveats: [] }),
  ]);
  await assert.rejects(buildResearchArticle(ai, 'Explain this subject.', async () => sources), /did not pass its evidence check/);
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
  assert.equal(out.claims.length, 5);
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
    { title: 'A full article', url: 'https://example.org/article', markdown: '# Article\n\nFull text', metadata: { publishedDate: '2026-10-10', author: 'A. Writer' } },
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


test('source ranking prioritizes relevant independent high-quality evidence and evidence packs use retrieved passages', () => {
  const rows: ResearchSource[] = [
    { id: 'S1', title: 'Low relevance', url: 'https://weak.example.org/a', publishedDate: null, content: 'Unrelated background information about a different subject.'.repeat(30), relevance: 0.1, quality: 'limited', independent: false },
    { id: 'S2', title: 'Strong primary study', url: 'https://journal.example.org/b', publishedDate: '2026-10-01', content: 'Evidence about education outcomes and causal evaluation methods. '.repeat(35), relevance: 0.95, quality: 'high', sourceType: 'peer_reviewed', independent: true },
  ];
  assert.equal(rankResearchSources(rows)[0].id, 'S2');
  const brief = { workingTitle: 'Education', audience: 'General reader', thesis: 'Education outcomes', scope: '', freshness: '', searchQueries: [], sections: [{ heading: 'Outcomes', purpose: 'Evaluate education outcomes and methods' }], assumptions: [] };
  const pack = buildResearchEvidencePack(rows, 'education outcomes evaluation', brief);
  assert.match(pack.text, /S2/);
  assert.match(pack.text, /Relevant passages/);
  assert.ok(pack.text.length < 10_000);
});

test('strict research audit reviews uncited factual blocks and attaches only verified source citations', async () => {
  const factual = 'The available study reports a measurable change in the outcome, while noting important limitations. '.repeat(5);
  const cited = 'A second finding is consistent with the reported evidence and its stated limitations. '.repeat(5) + ' [S1]';
  const ai: AiProvider & { calls: number } = {
    id: 'fixture', model: 'fixture-model', calls: 0,
    async complete(_system, user) {
      ai.calls++;
      if (user.includes('Interpret this research assignment')) return JSON.stringify({
        workingTitle: 'Evidence review', audience: 'Casual reader', thesis: 'Evidence-led review', scope: '', freshness: '',
        searchQueries: ['study outcome evidence'], sections: [{ heading: 'Findings', purpose: 'Assess the reported outcome' }], assumptions: [],
      });
      if (user.includes('Write one self-contained section of a larger evidence-led research article')) return JSON.stringify({
        title: 'Evidence review', summary: 'A short evidence-led summary.', markdown: '# Evidence review\n\n' + factual.trim() + '\n\n## Findings\n\n' + cited, caveats: [],
      });
      if (user.includes('Independently audit EVERY supplied content unit')) {
        const raw = user.split('NUMBERED CLAIM UNITS:\n')[1]?.split('\n\nSOURCES:')[0] ?? '[]';
        const units = JSON.parse(raw) as Array<{ index: number; kind: string; text: string; sourceIds: string[] }>;
        const claimReviews = units.map((unit) => {
          if (unit.kind === 'title' || unit.kind === 'summary' || /^#{1,6}\s/.test(unit.text)) return { claimIndex: unit.index, status: 'verified', note: 'NON_FACTUAL', supportingEvidence: [] };
          return { claimIndex: unit.index, status: 'verified', note: 'Exact source passage supports this statement.', supportingEvidence: [{ sourceId: 'S1', excerpt: 'Evidence about the topic, including measured outcomes and limitations.' }] };
        });
        return JSON.stringify({ approved: true, issues: [], caveats: [], claimReviews });
      }
      throw new Error('Unexpected research stage');
    },
  };
  const out = await buildResearchArticle(ai, 'Explain the study outcome and its limitations.', async () => sources, { strictVerification: true });
  const firstFactualBlock = out.markdown.split('\n\n')[0];
  assert.match(out.markdown, /measurable change.*\[S1\]/s);
  assert.match(out.markdown, /second finding.*\[S1\]/s);
  assert.equal(out.claims.length, 10);
  assert.ok(out.claims.every((claim) => claim.sourceIds.includes('S1') && claim.supportingEvidence?.length));
  assert.doesNotMatch(firstFactualBlock, /Sources/);
});



test('section evidence packs stay bounded and writing makes one focused call per outline section', async () => {
  const brief = { workingTitle: 'Evidence review', audience: 'General reader', thesis: 'Understand outcomes', scope: '', freshness: '', searchQueries: ['research findings and reported outcomes'], sections: [
    { heading: 'Measured outcomes', purpose: 'Assess measured outcomes and reported effects' },
    { heading: 'Limitations', purpose: 'Assess limitations, caveats and uncertainty' },
    { heading: 'Conclusion', purpose: 'Synthesize the findings and remaining questions' },
  ], assumptions: [] };
  const pack = buildSectionEvidencePack(sources, 'Explain the research findings', brief.sections[0]);
  assert.ok(pack.length > 0);
  assert.ok(pack.length <= 16_000);
  assert.match(pack, /\[S1\]|\[S2\]/);
  const writerCalls: string[] = [];
  const writer: AiProvider = { id: 'writer-fixture', model: 'fixture', async complete(_system, user) {
    writerCalls.push(user);
    if (writerCalls.length === 1) throw new Error('temporary provider timeout');
    const heading = /exact section heading "## ([^"]+)"/.exec(user)?.[1] ?? 'Section';
    const isFirstSection = user.includes('This is section 1 of');
    return JSON.stringify({
      title: isFirstSection ? 'Evidence review' : '',
      summary: isFirstSection ? 'A concise evidence-led summary.' : '',
      markdown: `## ${heading}\n\nThe available evidence describes the ${heading.toLowerCase()} and its limitations. [S1] ${'Further analysis considers the reported evidence and uncertainty. '.repeat(3)}`,
      caveats: [],
    });
  } };
  let auditorPromptLength = 0;
  const auditor: AiProvider = { id: 'auditor-fixture', model: 'fixture', async complete(_system, user) { auditorPromptLength = user.length; return JSON.stringify({ approved: true, issues: [], caveats: [] }); } };
  let searchCalls = 0;
  const out = await buildResearchArticle(writer, 'Explain the research findings', async () => { searchCalls++; return sources; }, {
    brief, mode: 'draft', providers: { writer, auditor },
  });
  assert.equal(writerCalls.length, brief.sections.length + 1);
  assert.equal(searchCalls, 1);
  assert.equal(writerCalls[0].match(/This is section (\d+)/)?.[1], writerCalls[1].match(/This is section (\d+)/)?.[1]);
  assert.ok(writerCalls.every((call) => call.length < 22_000));
  assert.ok(auditorPromptLength < 30_000);
  assert.match(out.markdown, /## Measured outcomes/);
  assert.match(out.markdown, /## Limitations/);
  assert.match(out.markdown, /## Conclusion/);
  assert.equal(out.title, 'Evidence review');
});

test('golden research benchmark covers varied evidence challenges and a complete quality rubric', () => {
  assert.ok(RESEARCH_GOLDEN_TOPICS.length >= 12);
  assert.equal(new Set(RESEARCH_GOLDEN_TOPICS.map((topic) => topic.id)).size, RESEARCH_GOLDEN_TOPICS.length);
  assert.ok(new Set(RESEARCH_GOLDEN_TOPICS.map((topic) => topic.category)).size >= 10);
  for (const dimension of ['factual_accuracy', 'citation_precision', 'evidence_coverage', 'source_independence', 'uncertainty_handling', 'latency', 'estimated_cost']) {
    assert.ok(RESEARCH_EVALUATION_DIMENSIONS.includes(dimension as typeof RESEARCH_EVALUATION_DIMENSIONS[number]));
  }
});
