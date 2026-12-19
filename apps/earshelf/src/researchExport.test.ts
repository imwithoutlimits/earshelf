import test from 'node:test';
import assert from 'node:assert/strict';
import { buildResearchMarkdown, buildResearchPlainText, buildResearchPrintHtml, researchExportFilename } from './researchExport.ts';
import type { ResearchArticle } from './views/researchTypes.ts';

const article: ResearchArticle = {
  title: 'A <Useful> Article: Evidence!',
  summary: 'Summary sentence.',
  markdown: '## Findings\n\nBody text [S1].\n\n## Sources\n\n[S1] Old — https://old.example',
  outline: [],
  brief: { workingTitle: 'A Useful Article', audience: 'general', thesis: 'Evidence matters', scope: 'Defined', freshness: '', searchQueries: [], sections: [], assumptions: [] },
  sources: [{ id: 'S1', title: 'Official report', url: 'https://example.org/report', publishedDate: '2026-12-01', author: null, publisher: 'example.org', sourceType: 'government', quality: 'high', relevance: 0.9, rationale: 'Primary', excerpt: 'x', independent: true, duplicateOf: null }],
  claims: [{ text: 'Body text.', sourceIds: ['S1'], verificationStatus: 'qualified', verificationNote: 'Observational.' }],
  caveats: ['One study is observational.'],
  researchedAt: '2026-12-19T11:30:00.000Z',
};

test('markdown export includes title, brief, body, caveats, claims and source URLs once', () => {
  const md = buildResearchMarkdown(article, { depth: 'quick', revision: 1, exportedAt: new Date('2026-12-19T12:00:00Z') });
  assert.match(md, /^# A <Useful> Article/);
  assert.match(md, /\*\*Thesis:\*\* Evidence matters/);
  assert.match(md, /Body text \[S1\]/);
  assert.match(md, /Scope & evidence notes/);
  assert.match(md, /\*\*\[qualified\]\*\* Body text\. \(S1\) — Observational\./);
  assert.match(md, /https:\/\/example\.org\/report/);
  assert.doesNotMatch(md, /old\.example/, 'embedded sources section must not duplicate');
});

test('plain text and filename are clean; print html escapes markup', () => {
  const txt = buildResearchPlainText(article);
  assert.doesNotMatch(txt, /^#/m);
  assert.match(txt, /\[qualified\] Body text/);
  assert.equal(researchExportFilename(article, 'md'), 'a-useful-article-evidence.md');
  const html = buildResearchPrintHtml(article, { exportedAt: new Date('2026-12-20T12:00:00Z') });
  assert.match(html, /Researched 2026-12-19 · Exported 2026-12-20/, 'print metadata parity: research and export dates');
  assert.match(html, /A &lt;Useful&gt; Article/);
  assert.doesNotMatch(html, /<Useful>/);
  assert.match(html, /window\.print/);
});

test('print html includes brief and claim notes; only http(s) source URLs are links', () => {
  const unsafe: ResearchArticle = { ...article, sources: [...article.sources,
    { id: 'S2', title: 'Bad link', url: 'javascript:alert(1)', publishedDate: null, author: null, publisher: 'bad.example', sourceType: 'other', quality: 'limited', relevance: 0.1, rationale: '', excerpt: '', independent: true, duplicateOf: null },
    { id: 'S3', title: 'Data link', url: 'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==', publishedDate: null, author: null, publisher: 'bad.example', sourceType: 'other', quality: 'limited', relevance: 0.1, rationale: '', excerpt: '', independent: true, duplicateOf: null }] };
  const html = buildResearchPrintHtml(unsafe);
  assert.match(html, /Research brief/);
  assert.match(html, /<strong>Thesis:<\/strong> Evidence matters/);
  assert.match(html, /<strong>Scope:<\/strong> Defined/);
  assert.match(html, /<strong>Audience:<\/strong> general/);
  assert.match(html, /\[qualified\]<\/strong> Body text\. \(S1\) — Observational\./);
  assert.match(html, /<a href="https:\/\/example\.org\/report">/);
  assert.doesNotMatch(html, /href="javascript:/);
  assert.doesNotMatch(html, /href="data:/);
});
