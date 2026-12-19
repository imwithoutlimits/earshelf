import test from 'node:test';
import assert from 'node:assert/strict';
import { buildResearchArticle, buildResearchEvidencePack, buildSectionEvidencePack, rankResearchSources, dedupeResearchSources, excerptMatchesSource, normalizeFirecrawlResults, normalizeSearxngResults, researchEvidenceBudget, type ResearchSource } from './research.ts';
import type { AiProvider } from './provider.ts';

const sources: ResearchSource[] = [
  { id: 'S1', title: 'Official research', url: 'https://example.org/report', publishedDate: '2026-12-01', content: 'Evidence about the topic, including measured outcomes and limitations.'.repeat(30) },
  { id: 'S2', title: 'Independent review', url: 'https://example.net/review', publishedDate: '2026-11-20', content: 'Independent context, methodological limitations and alternative interpretations.'.repeat(25) },
];
function fakeAi(replies: string[], expandAudit = true): AiProvider & { calls: number; prompts: string[]; callOpts: Array<{ stage?: string; maxTokens?: number; deadlineAt?: number; timeoutMs?: number }> } {
  const ai = { id: 'fake', model: 'fake-model', calls: 0, lastAuditReply: '', prompts: [] as string[], callOpts: [] as Array<{ stage?: string; maxTokens?: number; deadlineAt?: number; timeoutMs?: number }>, async complete(_system: string, user: string, opts?: { stage?: string; maxTokens?: number; deadlineAt?: number; timeoutMs?: number }) {
    ai.prompts.push(user);
    ai.callOpts.push(opts ?? {});
    ai.calls++;
    // Chunked audit makes several verifying calls: audit prompts consume
    // audit-shaped replies only (reusing the last one when chunks outnumber
    // fixtures), so extra chunks never shift planning/writing reply order.
    const isAudit = user.includes('NUMBERED CLAIM UNITS:');
    const queueIndex = replies.findIndex((r) => r.includes('"approved"') === isAudit);
    let reply = queueIndex >= 0 ? replies.splice(queueIndex, 1)[0] : '';
    if (!reply && isAudit) reply = ai.lastAuditReply;
    if (isAudit && reply) ai.lastAuditReply = reply;
    if (!expandAudit || !user.includes('NUMBERED CLAIM UNITS:')) return reply;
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
      if (unit.kind === 'title' || unit.kind === 'summary' || /^#{1,6}\s/.test(unit.text)) {
        return { claimIndex: unit.index, status: 'verified' as const, note: 'NON_FACTUAL', supportingEvidence: [] };
      }
      if (!unit.sourceIds.length) {
        return { claimIndex: unit.index, status: 'rejected' as const, note: 'This uncited factual unit has no supporting source in the fixture.', supportingEvidence: [] };
      }
      const ordinal = citedBlocks.indexOf(unit.blockIndex);
      const original = parsed.claimReviews?.[ordinal] ?? parsed.claimReviews?.[0];
      return original ? { ...original, claimIndex: unit.index } : { claimIndex: unit.index, status: 'rejected' as const, note: 'No matching fixture review.', supportingEvidence: [] };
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
  assert.ok(ai.calls >= 3, 'plan + write + chunked audit calls');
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
  await assert.rejects(buildResearchArticle(ai, 'Explain this subject.', async () => sources), /valid citations|citation.*validation/);
  assert.equal(ai.calls, 3);
});

test('research article withholds when the audit leaves no claim with verifiable evidence', async () => {
  const markdown = `# A useful article\n\n${'Detailed article text. '.repeat(40)} [S1]`;
  const ai = fakeAi([
    JSON.stringify({ searchQueries: ['subject evidence'], sections: [{ heading: 'Evidence', purpose: 'Explain' }] }),
    JSON.stringify({ title: 'A useful article', summary: 'Summary', markdown, caveats: [] }),
    JSON.stringify({ approved: false, issues: ['Unsupported numerical claim.'], caveats: [], claimReviews: [] }),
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
  assert.ok(out.claims.length > 1);
  assert.ok(out.claims.every((claim) => claim.verificationStatus === 'qualified'));
  assert.match(out.claims[0].verificationNote ?? '', /observational/);
});

test('needs_research resumes from checkpoint: targeted search only, no re-plan or re-write', async () => {
  const firstDraft = `# A useful article\n\n${'A reported figure needs a primary source. '.repeat(12)} [S1]`;
  const evaluateReply = (ids: string[]) => JSON.stringify({ sources: ids.map((id) => ({ id, sourceType: 'government', quality: 'high', relevance: 0.9, rationale: 'Primary', independent: true, duplicateOf: null })) });
  const ai = fakeAi([
    JSON.stringify({ searchQueries: ['subject evidence'], sections: [{ heading: 'Evidence', purpose: 'Explain' }] }),
    evaluateReply(['S1', 'S2']),
    JSON.stringify({ title: 'A useful article', summary: 'Summary', markdown: firstDraft, caveats: [] }),
    JSON.stringify({ approved: true, issues: [], caveats: [], claimReviews: [{ claimIndex: 0, status: 'needs_research', note: 'A primary source is needed for the reported figure.', supportingEvidence: [] }] }),
    evaluateReply(['S3']),
    JSON.stringify({ approved: true, issues: [], caveats: [], claimReviews: [{ claimIndex: 0, status: 'verified', note: 'The primary source supports the statement.', supportingEvidence: [{ sourceId: 'S3', excerpt: 'Primary registry data confirms the reported figure with full methodology.' }] }] }),
  ]);
  const searches: string[][] = [];
  const progressSeen: Array<[string, number]> = [];
  const out = await buildResearchArticle(ai, 'Explain this subject.', async (queries) => {
    searches.push(queries);
    if (searches.length === 1) return sources;
    // Gap search returns a colliding S1 id on a genuinely new URL.
    return [{ id: 'S1', title: 'Primary registry', url: 'https://registry.example.org/data', publishedDate: '2026-12-10', content: 'Primary registry data confirms the reported figure with full methodology.'.repeat(20) }];
  }, { evaluateSources: true, onStage: (stage, progress) => { progressSeen.push([stage, progress]); } });
  assert.equal(searches.length, 2);
  assert.equal(searches[1].length, 1, 'only bounded gap queries');
  assert.match(searches[1][0], /primary source/i);
  assert.ok(!searches[1].includes('subject evidence'), 'original searchQueries never repeated');
  assert.equal(ai.callOpts.filter((o) => o.stage === 'planning').length, 1, 'planning must not repeat on evidence round');
  assert.equal(ai.callOpts.filter((o) => o.stage === 'writing').length, 1, 'writing must not repeat: draft is checkpointed');
  assert.match(out.markdown, /reported figure needs a primary source/, 'original draft retained');
  const evaluatingPrompts = ai.prompts.filter((p) => p.includes('Evaluate each retrieved source'));
  assert.equal(evaluatingPrompts.length, 2);
  assert.match(evaluatingPrompts[1], /Primary registry/, 'new source evaluated');
  assert.doesNotMatch(evaluatingPrompts[1], /Official research|Independent review/, 'existing sources not re-evaluated');
  const ids = out.sources.map((source) => source.id);
  assert.equal(new Set(ids).size, ids.length, 'source ids unique');
  assert.ok(ids.includes('S3'), 'new source remapped to fresh non-colliding id');
  assert.ok(out.sources.some((source) => source.id === 'S1' && source.url.includes('example.org/report')), 'original sources preserved');
  assert.equal(out.claims[0].verificationStatus, 'verified', 'verified only with exact excerpt from new source');
  assert.equal(out.claims[0].supportingEvidence?.[0]?.sourceId, 'S3');
  const verifyingOpts = ai.callOpts.filter((o) => o.stage === 'verifying');
  assert.ok(verifyingOpts.length >= 2 && verifyingOpts.every((o) => o.deadlineAt === verifyingOpts[0].deadlineAt), 'one absolute deadline across evidence rounds');
  const progresses = progressSeen.map(([, p]) => p);
  assert.ok(progresses.every((p, i) => i === 0 || p >= progresses[i - 1]), `progress monotonic, got ${progresses.join(',')}`);
  assert.ok(!progressSeen.some(([stage, p]) => p < 82 && progresses.indexOf(82) >= 0 && progressSeen.indexOf(progressSeen.find(([s2, p2]) => s2 === stage && p2 === p)!) > progresses.indexOf(82)), 'no 82 -> 40 regression');
});

test('verifying deadline is absolute across needs_research rounds, never refreshed', async () => {
  const firstDraft = `# A useful article\n\n${'A reported figure needs a primary source. '.repeat(12)} [S1]`;
  let t = 0;
  const ai = fakeAi([
    JSON.stringify({ searchQueries: ['subject evidence'], sections: [{ heading: 'Evidence', purpose: 'Explain' }] }),
    JSON.stringify({ title: 'A useful article', summary: 'Summary', markdown: firstDraft, caveats: [] }),
    JSON.stringify({ approved: true, issues: [], caveats: [], claimReviews: [{ claimIndex: 0, status: 'needs_research', note: 'A primary source is needed.', supportingEvidence: [] }] }),
    JSON.stringify({ approved: true, issues: [], caveats: [], claimReviews: [{ claimIndex: 0, status: 'verified', note: 'Supported.', supportingEvidence: [{ sourceId: 'S2', excerpt: 'Independent context, methodological limitations and alternative interpretations.' }] }] }),
  ]);
  let searches = 0;
  const out = await buildResearchArticle(ai, 'Explain this subject.', async () => { searches++; t += 5_000; return sources; },
    { depth: 'quick', auditBudgetMs: 1_000, now: () => t });
  // Gap search runs inside the SAME absolute deadline; it expires during
  // follow-up, so no recursive verifying round is started and the
  // needs_research units stay qualified (first-round exact-excerpt
  // verifications stand).
  assert.equal(searches, 2);
  const verifyingOpts = ai.callOpts.filter((o) => o.stage === 'verifying');
  assert.ok(verifyingOpts.every((o) => o.deadlineAt === 6_000), 'deadline carried, not refreshed');
  assert.ok(out.claims.filter((claim) => claim.verificationNote === 'A primary source is needed.').every((claim) => claim.verificationStatus === 'qualified'), 'unresolved needs_research units qualified, never promoted');
  assert.ok(out.caveats.some((caveat) => /time budget|qualified/.test(caveat)));
});

test('absolute deadline cancels follow-up search (abort signal) and bounds evaluation; progress monotonic', async () => {
  const firstDraft = `# A useful article\n\n${'A reported figure needs a primary source. '.repeat(12)} [S1]`;
  const mkAi = () => fakeAi([
    JSON.stringify({ searchQueries: ['subject evidence'], sections: [{ heading: 'Evidence', purpose: 'Explain' }] }),
    JSON.stringify({ title: 'A useful article', summary: 'Summary', markdown: firstDraft, caveats: [] }),
    JSON.stringify({ approved: true, issues: [], caveats: [], claimReviews: [{ claimIndex: 0, status: 'needs_research', note: 'A primary source is needed.', supportingEvidence: [] }] }),
  ]);
  // Slow follow-up search: genuinely cancelled at deadline (signal aborts,
  // underlying work stops), not merely abandoned/ignored.
  const progressSeen: number[] = [];
  let searches = 0;
  let initialSignal: AbortSignal | undefined;
  let followupSignal: AbortSignal | undefined;
  let underlyingStopped = false;
  const started = Date.now();
  const out = await buildResearchArticle(mkAi(), 'Explain this subject.', async (_queries, opts) => {
    searches++;
    if (searches === 1) { initialSignal = opts?.signal; return sources; }
    followupSignal = opts?.signal;
    assert.ok(followupSignal, 'follow-up search receives a deadline signal');
    return new Promise<ResearchSource[]>((_resolve, reject) => {
      followupSignal!.addEventListener('abort', () => { underlyingStopped = true; reject(followupSignal!.reason); }, { once: true });
    });
  }, { depth: 'quick', auditBudgetMs: 60, onStage: (_s, p) => { progressSeen.push(p); } });
  assert.ok(Date.now() - started < 2_000, 'slow follow-up search cancelled at deadline');
  assert.equal(searches, 2);
  assert.equal(initialSignal, undefined, 'pre-verifying search unchanged: no signal');
  assert.equal(followupSignal?.aborted, true, 'deadline aborts the follow-up search signal');
  assert.equal(underlyingStopped, true, 'underlying search work stops on abort, not ignored');
  assert.ok(out.claims.every((claim) => claim.verificationStatus !== 'verified'), 'unresolved claims qualified, never verified');
  assert.ok(out.caveats.some((caveat) => /time budget/.test(caveat)));
  assert.ok(progressSeen.every((p, i) => i === 0 || p >= progressSeen[i - 1]), `progress monotonic, got ${progressSeen.join(',')}`);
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
  assert.ok(ai.calls >= 4, 'chunked audit adds verifying calls');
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
    JSON.stringify({ approved: true, issues: [], caveats: [], claimReviews: [{ claimIndex: 3, status: 'verified', note: 'Supported.', supportingEvidence: [{ sourceId: 'S1', excerpt: 'Evidence about the topic, including measured outcomes and limitations.' }] }] }),
  ], false);
  const out = await buildResearchArticle(ai, 'Explain this subject.', async () => sources);
  assert.ok(out.claims.some((claim) => claim.verificationStatus === 'verified'));
  assert.ok(out.claims.some((claim) => claim.verificationStatus === 'qualified'));
  assert.ok(out.caveats.some((caveat) => /not individually reviewed/.test(caveat)));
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
  assert.ok(out.claims.some((claim) => claim.verificationStatus === 'qualified'));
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

test('BM25-backed section evidence selects relevant passages and respects the character bound', () => {
  const rows: ResearchSource[] = [
    { id: 'S1', title: 'General overview', url: 'https://example.org/overview', publishedDate: null, content: 'General background and unrelated introductory material. '.repeat(20) + '\n\n' + 'Nigeria youth employment labour-force participation survey unemployment statistics. '.repeat(18) },
    { id: 'S2', title: 'Independent context', url: 'https://example.net/context', publishedDate: null, content: 'Different context and methodological limitations for labour market measurement. '.repeat(15) },
  ];
  const ranked = rankResearchSources(rows);
  assert.equal(ranked.length, 2);
  const pack = buildSectionEvidencePack(rows, 'Nigeria youth employment statistics', { heading: 'Labour market outcomes', purpose: 'Assess youth employment and labour-force participation' }, 2400);
  assert.ok(pack.length <= 2400);
  assert.match(pack, /Nigeria youth employment labour-force participation survey unemployment statistics/);
  assert.match(pack, /S1/);
});

test('section evidence pack never invents source IDs when no passage matches', () => {
  const rows: ResearchSource[] = [
    { id: 'S1', title: 'Source', url: 'https://example.org/source', publishedDate: null, content: 'The report discusses agricultural production and rainfall patterns. '.repeat(12) },
  ];
  const pack = buildSectionEvidencePack(rows, 'quantum computing semiconductor lithography', { heading: 'Quantum computing', purpose: 'Assess qubit error correction' }, 16000);
  assert.match(pack, /\[S1\]/);
  assert.doesNotMatch(pack, /\[S99\]/);
});

test('research writer makes one bounded generation call per outline section', async () => {
  const first = '## Section One\n\n' + 'The first section explains the historical background and its evidence. '.repeat(3) + ' [S1]';
  const second = '## Section Two\n\n' + 'The second section examines competing interpretations and limitations. '.repeat(3) + ' [S1]';
  const ai = fakeAi([
    JSON.stringify({ searchQueries: ['subject evidence'], sections: [{ heading: 'Section One', purpose: 'Explain background' }, { heading: 'Section Two', purpose: 'Compare interpretations' }] }),
    JSON.stringify({ title: 'A useful article', summary: 'A concise evidence summary.', markdown: first, caveats: [] }),
    JSON.stringify({ title: '', summary: '', markdown: second, caveats: [] }),
    JSON.stringify({ approved: true, issues: [], caveats: [], claimReviews: [{ claimIndex: 0, status: 'verified', note: 'The source supports the statements.', supportingEvidence: [{ sourceId: 'S1', excerpt: 'Evidence about the topic, including measured outcomes and limitations.' }] }] }),
  ]);
  const out = await buildResearchArticle(ai, 'Explain the evidence.', async () => sources);
  assert.ok(ai.calls >= 4, 'chunked audit adds verifying calls');
  assert.match(out.markdown, /Section One/);
  assert.match(out.markdown, /Section Two/);
});

test('sentence audit can verify an uncited factual statement and attach its source', async () => {
  const uncited = ('The evidence about the topic, including measured outcomes and limitations, is important for understanding the issue; the report explains the assumptions behind the measurements and describes the limits of the available data, ').repeat(4) + 'and this statement is supported by the retrieved report.';
  const markdown = `# A useful article\n\n${uncited}`;
  const ai = fakeAi([
    JSON.stringify({ searchQueries: ['subject evidence'], sections: [{ heading: 'Evidence', purpose: 'Explain' }] }),
    JSON.stringify({ title: 'A useful article', summary: 'A concise summary.', markdown, caveats: [] }),
    JSON.stringify({ approved: true, issues: [], caveats: [], claimReviews: [
      { claimIndex: 0, status: 'verified', note: 'NON_FACTUAL', supportingEvidence: [] },
      { claimIndex: 1, status: 'verified', note: 'NON_FACTUAL', supportingEvidence: [] },
      { claimIndex: 2, status: 'verified', note: 'NON_FACTUAL', supportingEvidence: [] },
      { claimIndex: 3, status: 'verified', note: 'NON_FACTUAL', supportingEvidence: [] },
      { claimIndex: 4, status: 'verified', note: 'Supported by the retrieved report.', supportingEvidence: [{ sourceId: 'S1', excerpt: 'Evidence about the topic, including measured outcomes and limitations.' }] },
    ] }),
  ], false);
  const out = await buildResearchArticle(ai, 'Explain this subject.', async () => sources);
  assert.match(out.markdown, /and this statement is supported by the retrieved report\. \[S1\]/);
  assert.ok(out.claims.some((claim) => claim.text.includes('important for understanding') && claim.verificationStatus === 'verified'));
});


test('criticalAi (isolated pool) handles section writing and verification, general ai does not', async () => {
  const section = '## Evidence\n\n' + 'The section explains the evidence and its limitations in detail. '.repeat(10) + ' [S1]';
  const general = fakeAi([JSON.stringify({ searchQueries: ['subject evidence'], sections: [{ heading: 'Evidence', purpose: 'Explain' }] })]);
  const critical = fakeAi([
    JSON.stringify({ title: 'A useful article', summary: 'A concise summary.', markdown: section, caveats: [] }),
    JSON.stringify({ approved: true, issues: [], caveats: [], claimReviews: [{ claimIndex: 0, status: 'verified', note: 'The source supports the statements.', supportingEvidence: [{ sourceId: 'S1', excerpt: 'Evidence about the topic, including measured outcomes and limitations.' }] }] }),
  ]);
  const out = await buildResearchArticle(general, 'Explain the evidence.', async () => sources, { criticalAi: critical });
  assert.equal(general.calls, 1, 'general pool must only plan/evaluate, never write or verify');
  assert.ok(critical.calls >= 2, 'critical pool must write the section and run the audit chunks');
  assert.match(out.markdown, /Evidence/);
});

test('source ranking caps same-domain concentration in leading evidence', () => {
  const yt: ResearchSource[] = Array.from({ length: 8 }, (_, i) => ({
    id: `Y${i + 1}`, title: `Video ${i}`, url: `https://www.youtube.com/watch?v=${i}`, publishedDate: '2026-12-01',
    sourceType: 'other', quality: 'moderate', relevance: 0.95, independent: true,
    content: 'Keyword-rich discussion of the topic. '.repeat(30),
  }));
  const diverse: ResearchSource[] = Array.from({ length: 6 }, (_, i) => ({
    id: `D${i + 1}`, title: `Report ${i}`, url: `https://example${i}.org/report`, publishedDate: '2026-12-01',
    sourceType: 'news', quality: 'moderate', relevance: 0.8, independent: true,
    content: 'Independent reporting on the topic. '.repeat(30),
  }));
  const ranked = rankResearchSources([...yt, ...diverse]);
  const leading = ranked.slice(0, 8);
  assert.ok(leading.filter((s) => s.url.includes('youtube.com')).length <= 2, 'leading evidence must not be dominated by one domain');
  assert.equal(ranked.length, 14, 'deferred same-domain sources remain available, not dropped');
});

test('section evidence backfills from other sources when one source dominates BM25', () => {
  // S1's passages are short and keyword-dense, so they occupy the global
  // BM25 top ranks; other sources are relevant but diluted. Capping after
  // taking the top maxPassages would leave only maxPerSource passages.
  const dominant: ResearchSource = {
    id: 'S1', title: 'Dominant source', url: 'https://dominant.example.org/report', publishedDate: '2026-12-01',
    content: Array.from({ length: 12 }, (_, i) => `markerS1P${i + 1} Nigeria youth employment statistics labour survey unemployment Nigeria youth employment statistics.`).join('\n\n'),
  };
  const others: ResearchSource[] = Array.from({ length: 5 }, (_, s) => ({
    id: `S${s + 2}`, title: `Independent source ${s + 2}`, url: `https://source${s + 2}.example.net/report`, publishedDate: '2026-12-01',
    content: Array.from({ length: 4 }, (_, i) => `markerS${s + 2}P${i + 1} Nigeria youth employment statistics are discussed alongside broader economic context, regional variation, seasonal patterns, informal work, education pathways, migration, household income, and measurement limitations in this longer passage.`).join('\n\n'),
  }));
  const pack = buildSectionEvidencePack([dominant, ...others], 'Nigeria youth employment statistics', { heading: 'Labour market outcomes', purpose: 'Assess youth employment and labour-force participation' }, 16_000, 10, 2);
  const markers = pack.match(/markerS\d+P\d+/g) ?? [];
  assert.equal(markers.length, 10, 'passage budget must be filled by backfilling, not left at the per-source cap');
  for (const id of ['S2', 'S3', 'S4', 'S5']) assert.match(pack, new RegExp(`\\[${id}\\]`), `pack must include backfilled source ${id}`);
  assert.ok(markers.filter((m) => m.startsWith('markerS1')).length <= 2, 'per-source cap still applies to the dominant source');
  assert.ok(pack.length <= 16_000);
});

test('no-match fallback caps a dominant source and backfills from other sources', () => {
  // No passage contains any query term, so BM25 returns nothing and the
  // fallback order is ranked-source order: S1 (highest relevance) supplies
  // the first 12 fallback passages. The per-source cap must apply during
  // fallback selection too, backfilling the 8-passage fallback budget
  // from S2-S4 instead of taking 8 passages from S1 alone.
  const dominant: ResearchSource = {
    id: 'S1', title: 'Dominant fallback source', url: 'https://dominant.example.org/report', publishedDate: '2026-12-01', relevance: 0.99,
    content: Array.from({ length: 12 }, (_, i) => `markerS1P${i + 1} Agricultural production and rainfall patterns across farming regions.`).join('\n\n'),
  };
  const others: ResearchSource[] = Array.from({ length: 5 }, (_, s) => ({
    id: `S${s + 2}`, title: `Fallback source ${s + 2}`, url: `https://source${s + 2}.example.net/report`, publishedDate: '2026-12-01', relevance: 0.9 - s * 0.05,
    content: Array.from({ length: 4 }, (_, i) => `markerS${s + 2}P${i + 1} Coastal fisheries, harbour maintenance, and seasonal tides.`).join('\n\n'),
  }));
  const pack = buildSectionEvidencePack([dominant, ...others], 'quantum computing semiconductor lithography', { heading: 'Quantum computing', purpose: 'Assess qubit error correction' }, 16_000, 10, 2);
  const markers = pack.match(/markerS\d+P\d+/g) ?? [];
  assert.equal(markers.length, 8, 'fallback passage budget must be filled by backfilling');
  assert.ok(markers.filter((m) => m.startsWith('markerS1')).length <= 2, 'per-source cap applies to the dominant fallback source');
  for (const id of ['S2', 'S3', 'S4']) assert.match(pack, new RegExp(`\\[${id}\\]`), `fallback pack must include backfilled source ${id}`);
  assert.ok(pack.length <= 16_000);
});

test('character budget backfills smaller passages instead of skipping a whole grouped entry', () => {
  // S1's grouped entry (header + two long passages) exceeds maxChars, so
  // entry-level skipping would drop S1 entirely and leave most of the
  // budget unused. Passage-level selection must keep the S1 passage that
  // fits, skip the one that does not, and backfill with smaller sources.
  const long: ResearchSource = {
    id: 'S1', title: 'Long source', url: 'https://long.example.org/report', publishedDate: '2026-12-01',
    content: Array.from({ length: 2 }, (_, i) => `markerS1P${i + 1} ${'Nigeria youth employment statistics '.repeat(8)}${'context '.repeat(55)}`).join('\n\n'),
  };
  const small: ResearchSource[] = Array.from({ length: 3 }, (_, s) => ({
    id: `S${s + 2}`, title: `Small source ${s + 2}`, url: `https://small${s + 2}.example.net/report`, publishedDate: '2026-12-01',
    content: `markerS${s + 2}P1 Nigeria youth employment statistics discussed with regional context and limitations.`,
  }));
  const pack = buildSectionEvidencePack([long, ...small], 'Nigeria youth employment statistics', { heading: 'Labour market outcomes', purpose: 'Assess youth employment and labour-force participation' }, 1_400, 10, 2);
  assert.ok(pack.length <= 1_400, 'hard character limit must hold');
  assert.match(pack, /markerS1P\d/, 'the S1 passage that fits must not be lost with its whole grouped entry');
  assert.ok((pack.match(/markerS1P\d+/g) ?? []).length <= 2, 'per-source cap still applies');
  for (const id of ['S2', 'S3']) assert.match(pack, new RegExp(`\\[${id}\\]`), `pack must backfill with smaller source ${id}`);
  assert.ok(pack.length > 1_100, `remaining budget must be backfilled, not left unused (pack ${pack.length} chars)`);
});

test('failed section gets exactly one smaller retry; successful sections are not regenerated', async () => {
  const manySources: ResearchSource[] = Array.from({ length: 12 }, (_, s) => ({
    id: `S${s + 1}`, title: `Report ${s + 1}`, url: `https://report${s + 1}.example.org/evidence`, publishedDate: '2026-12-01',
    content: Array.from({ length: 6 }, (_, i) => `Evidence about the topic from report ${s + 1} passage ${i + 1}, including measured outcomes and limitations. `.repeat(11)).join('\n\n'),
  }));
  const first = '## Section One\n\n' + 'The first section explains the historical background and its evidence. '.repeat(3) + ' [S1]';
  const second = '## Section Two\n\n' + 'The second section examines competing interpretations and limitations. '.repeat(3) + ' [S1]';
  const ai = fakeAi([
    JSON.stringify({ searchQueries: ['subject evidence'], sections: [{ heading: 'Section One', purpose: 'Explain background' }, { heading: 'Section Two', purpose: 'Compare interpretations' }] }),
    JSON.stringify({ title: 'A useful article', summary: 'A concise evidence summary.', markdown: first, caveats: [] }),
    'not valid JSON for section two',
    JSON.stringify({ title: '', summary: '', markdown: second, caveats: [] }),
    JSON.stringify({ approved: true, issues: [], caveats: [], claimReviews: [{ claimIndex: 0, status: 'verified', note: 'The source supports the statements.', supportingEvidence: [{ sourceId: 'S1', excerpt: 'Evidence about the topic from report 1 passage 1, including measured outcomes and limitations.' }] }] }),
  ]);
  const out = await buildResearchArticle(ai, 'Explain the evidence about the topic.', async () => manySources);
  const writing = ai.callOpts.map((opts, i) => ({ opts, prompt: ai.prompts[i] })).filter((call) => call.opts.stage === 'writing');
  assert.equal(writing.length, 3, 'one call for section one, first attempt + exactly one retry for section two');
  assert.equal(writing.filter((call) => call.prompt.includes('section 1 of 2')).length, 1, 'successful section one must not be regenerated');
  const sectionTwo = writing.filter((call) => call.prompt.includes('section 2 of 2'));
  assert.equal(sectionTwo.length, 2);
  assert.ok((sectionTwo[1].opts.maxTokens ?? 0) < (sectionTwo[0].opts.maxTokens ?? 0), 'retry uses a smaller token budget');
  assert.ok(sectionTwo[1].prompt.length < sectionTwo[0].prompt.length, 'retry uses a smaller evidence pack');
  assert.match(out.markdown, /Section One/);
  assert.match(out.markdown, /Section Two/);
});

test('evidence audit is chunked: every unit audited once, each call well under Groq TPM', async () => {
  const sentences = Array.from({ length: 30 }, (_, i) => `Finding number ${i + 1} is supported by the retrieved evidence and its stated limitations. [S1]`).join(' ');
  const markdown = `## Evidence\n\n${sentences}`;
  const auditReply = JSON.stringify({ approved: true, issues: [], caveats: [], claimReviews: [{ claimIndex: 0, status: 'verified', note: 'Supported.', supportingEvidence: [{ sourceId: 'S1', excerpt: 'Evidence about the topic, including measured outcomes and limitations.' }] }] });
  const ai = fakeAi([
    JSON.stringify({ searchQueries: ['subject evidence'], sections: [{ heading: 'Evidence', purpose: 'Explain' }] }),
    JSON.stringify({ title: 'A useful article', summary: 'Summary sentence.', markdown, caveats: [] }),
    ...Array.from({ length: 12 }, () => auditReply),
  ]);
  const out = await buildResearchArticle(ai, 'Explain this subject.', async () => sources, { depth: 'quick' });
  const auditPrompts = ai.prompts.filter((prompt) => prompt.includes('NUMBERED CLAIM UNITS:'));
  const auditOpts = ai.callOpts.filter((opts) => opts.stage === 'verifying');
  assert.ok(auditPrompts.length > 1, 'audit must be split into multiple chunks');
  const seen: number[] = [];
  for (const prompt of auditPrompts) {
    // ~10.6k chars prompt + 900 maxTokens ≈ 3.6k tokens, well under 8,000 TPM.
    assert.ok(prompt.length <= 11_500, `audit prompt too large: ${prompt.length}`);
    assert.ok(!prompt.includes('ARTICLE:\n'), 'audit chunk must not duplicate the full article');
    const units = JSON.parse(prompt.split('NUMBERED CLAIM UNITS:\n')[1].split('\n\nSOURCES:')[0]) as Array<{ index: number }>;
    assert.ok(units.length <= 8);
    seen.push(...units.map((unit) => unit.index));
  }
  assert.deepEqual(seen, Array.from({ length: 33 }, (_, i) => i), 'chunk indices must equal the complete expected range (title, summary, heading, 30 sentences), each exactly once');
  assert.ok(auditOpts.every((opts) => (opts.maxTokens ?? 0) <= 900));
  assert.ok(out.claims.some((claim) => claim.verificationStatus === 'verified'));
});

test('one failed audit chunk retains its units as qualified instead of stranding the job', async () => {
  const sentences = Array.from({ length: 20 }, (_, i) => `Result ${i + 1} follows from the evidence presented in the retrieved report. [S1]`).join(' ');
  let auditCalls = 0;
  const ai: AiProvider = {
    id: 'fake', model: 'fake-model',
    async complete(_system: string, user: string) {
      if (user.includes('Interpret this research assignment')) return JSON.stringify({ searchQueries: ['subject evidence'], sections: [{ heading: 'Evidence', purpose: 'Explain' }] });
      if (user.includes('Write one self-contained section')) return JSON.stringify({ title: 'A useful article', summary: 'Summary sentence.', markdown: `## Evidence\n\n${sentences}`, caveats: [] });
      auditCalls++;
      if (auditCalls === 2) throw new Error('all providers failed: groq error 413; cloudflare invalid 502; openrouter invalid 502');
      const units = JSON.parse(user.split('NUMBERED CLAIM UNITS:\n')[1].split('\n\nSOURCES:')[0]) as Array<{ index: number; kind: string; text: string }>;
      return JSON.stringify({ approved: true, issues: [], caveats: [], claimReviews: units.map((unit) => unit.kind === 'article_block' && !/^#{1,6}\s/.test(unit.text)
        ? { claimIndex: unit.index, status: 'verified', note: 'Supported.', supportingEvidence: [{ sourceId: 'S1', excerpt: 'Evidence about the topic, including measured outcomes and limitations.' }] }
        : { claimIndex: unit.index, status: 'verified', note: 'NON_FACTUAL', supportingEvidence: [] }) });
    },
  };
  const out = await buildResearchArticle(ai, 'Explain this subject.', async () => sources, { depth: 'quick' });
  assert.ok(auditCalls > 2);
  assert.ok(out.claims.some((claim) => claim.verificationStatus === 'verified'));
  assert.ok(out.claims.some((claim) => claim.verificationStatus === 'qualified'), 'failed chunk units retained qualified');
  assert.ok(out.caveats.some((caveat) => /audit chunk\(s\) could not be completed/.test(caveat)));
});

test('audit reply with approved:true but missing claimReviews is incomplete, never verified', async () => {
  const markdown = `## Evidence\n\n${'The evidence supports this finding with stated limitations. '.repeat(8)} [S1]`;
  const ai = fakeAi([
    JSON.stringify({ searchQueries: ['subject evidence'], sections: [{ heading: 'Evidence', purpose: 'Explain' }] }),
    JSON.stringify({ title: 'A useful article', summary: 'Summary sentence.', markdown, caveats: [] }),
    // Exact ChatGPT shape: approved with no claimReviews at all.
    JSON.stringify({ approved: true, issues: [], caveats: [] }),
  ]);
  const out = await buildResearchArticle(ai, 'Explain this subject.', async () => sources, { depth: 'quick' });
  assert.ok(!out.claims.some((claim) => claim.verificationStatus === 'verified'), 'no claim may be verified by an audit with no reviews');
  assert.ok(out.claims.some((claim) => claim.verificationStatus === 'qualified'));
  assert.ok(out.caveats.some((caveat) => /not independently audited|audit chunk/.test(caveat)));
});

test('verifying time budget: unaudited chunks retained qualified, never verified', async () => {
  const sentences = Array.from({ length: 20 }, (_, i) => `Result ${i + 1} follows from the evidence in the retrieved report. [S1]`).join(' ');
  let auditCalls = 0;
  const ai: AiProvider = {
    id: 'fake', model: 'fake-model',
    async complete(_system: string, user: string) {
      if (user.includes('Interpret this research assignment')) return JSON.stringify({ searchQueries: ['subject evidence'], sections: [{ heading: 'Evidence', purpose: 'Explain' }] });
      if (user.includes('Write one self-contained section')) return JSON.stringify({ title: 'A useful article', summary: 'Summary sentence.', markdown: `## Evidence\n\n${sentences}`, caveats: [] });
      auditCalls++;
      const units = JSON.parse(user.split('NUMBERED CLAIM UNITS:\n')[1].split('\n\nSOURCES:')[0]) as Array<{ index: number; kind: string; text: string }>;
      return JSON.stringify({ approved: true, issues: [], caveats: [], claimReviews: units.map((unit) => unit.kind === 'article_block' && !/^#{1,6}\s/.test(unit.text)
        ? { claimIndex: unit.index, status: 'verified', note: 'Supported.', supportingEvidence: [{ sourceId: 'S1', excerpt: 'Evidence about the topic, including measured outcomes and limitations.' }] }
        : { claimIndex: unit.index, status: 'verified', note: 'NON_FACTUAL', supportingEvidence: [] }) });
    },
  };
  let t = 0;
  const out = await buildResearchArticle(ai, 'Explain this subject.', async () => sources, { depth: 'quick', auditBudgetMs: 1_000, now: () => (t += 600) });
  assert.ok(auditCalls < 4, `budget must stop chunk calls early, got ${auditCalls}`);
  assert.ok(out.claims.some((claim) => claim.verificationStatus === 'qualified'), 'unaudited units qualified');
  assert.ok(out.caveats.some((caveat) => /time budget/.test(caveat)));
});
