import type { ResearchArticle } from './views/researchTypes';

export interface ResearchExportMeta { depth?: string; revision?: number; exportedAt?: Date }

const stripSourcesSection = (md: string) => md.replace(/\n#{1,3}\s+Sources\b[\s\S]*$/i, '').trim();
const plain = (md: string) => stripSourcesSection(md)
  .replace(/^#{1,6}\s+/gm, '').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/\*([^*]+)\*/g, '$1')
  .replace(/`([^`]+)`/g, '$1').trim();

export function researchExportFilename(article: ResearchArticle, ext: string): string {
  const slug = article.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 72) || 'research-article';
  return `${slug}.${ext}`;
}

export function buildResearchMarkdown(article: ResearchArticle, meta: ResearchExportMeta = {}): string {
  const date = (meta.exportedAt ?? new Date()).toISOString().slice(0, 10);
  const lines: string[] = [`# ${article.title}`, ''];
  lines.push(`> ${article.summary}`, '');
  lines.push(`_EarShelf research${meta.depth ? ` · ${meta.depth}` : ''}${meta.revision ? ` · Revision ${meta.revision}` : ''} · Researched ${article.researchedAt.slice(0, 10)} · Exported ${date}_`, '');
  if (article.brief) {
    lines.push('## Research brief', '');
    if (article.brief.thesis) lines.push(`**Thesis:** ${article.brief.thesis}`, '');
    if (article.brief.scope) lines.push(`**Scope:** ${article.brief.scope}`, '');
    if (article.brief.audience) lines.push(`**Audience:** ${article.brief.audience}`, '');
  }
  lines.push(stripSourcesSection(article.markdown), '');
  if (article.caveats.length) lines.push('## Scope & evidence notes', '', ...article.caveats.map((c) => `- ${c}`), '');
  if (article.claims.length) {
    lines.push('## Claim verification', '');
    for (const claim of article.claims) {
      lines.push(`- **[${claim.verificationStatus}]** ${claim.text}${claim.sourceIds.length ? ` (${claim.sourceIds.join(', ')})` : ''}${claim.verificationNote ? ` — ${claim.verificationNote}` : ''}`);
    }
    lines.push('');
  }
  lines.push('## Sources', '');
  for (const s of article.sources) {
    lines.push(`- **[${s.id}] ${s.title}**${s.author ? ` — ${s.author}` : ''}${s.publisher ? ` (${s.publisher})` : ''}${s.publishedDate ? `, ${s.publishedDate.slice(0, 10)}` : ''} · ${s.quality} evidence`);
    lines.push(`  ${s.url}`);
  }
  return lines.join('\n') + '\n';
}

export function buildResearchPlainText(article: ResearchArticle, meta: ResearchExportMeta = {}): string {
  return buildResearchMarkdown(article, meta)
    .replace(/^#{1,6}\s+/gm, '').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/^> /gm, '')
    .replace(/_([^_]+)_/g, '$1').trim() + '\n';
}

const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Only http(s) source URLs become links in printable HTML; anything else
 * (javascript:, data:, malformed) renders as inert text, never an href. */
const safeHttpUrl = (url: string): string | null => {
  try { const u = new URL(url); return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null; } catch { return null; }
};

export function buildResearchPrintHtml(article: ResearchArticle, meta: ResearchExportMeta = {}): string {
  const date = (meta.exportedAt ?? new Date()).toISOString().slice(0, 10);
  const body = plain(article.markdown).split(/\n\s*\n/).map((b) => `<p>${esc(b).replace(/\n/g, '<br>')}</p>`).join('\n');
  const brief = article.brief ? `<h2>Research brief</h2>${article.brief.thesis ? `<p><strong>Thesis:</strong> ${esc(article.brief.thesis)}</p>` : ''}${article.brief.scope ? `<p><strong>Scope:</strong> ${esc(article.brief.scope)}</p>` : ''}${article.brief.audience ? `<p><strong>Audience:</strong> ${esc(article.brief.audience)}</p>` : ''}` : '';
  const caveats = article.caveats.length ? `<h2>Scope &amp; evidence notes</h2><ul>${article.caveats.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>` : '';
  const claims = article.claims.length ? `<h2>Claim verification</h2><ul>${article.claims.map((c) => `<li><strong>[${esc(c.verificationStatus)}]</strong> ${esc(c.text)}${c.sourceIds.length ? ` (${esc(c.sourceIds.join(', '))})` : ''}${c.verificationNote ? ` — ${esc(c.verificationNote)}` : ''}</li>`).join('')}</ul>` : '';
  const sources = `<h2>Sources</h2><ol>${article.sources.map((s) => { const href = safeHttpUrl(s.url); return `<li>[${esc(s.id)}] ${esc(s.title)}${s.publishedDate ? ` (${esc(s.publishedDate.slice(0, 10))})` : ''}<br>${href ? `<a href="${esc(href)}">${esc(s.url)}</a>` : esc(s.url)}</li>`; }).join('')}</ol>`;
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(article.title)}</title><style>body{font-family:Georgia,serif;max-width:44rem;margin:2rem auto;padding:0 1rem;line-height:1.6;color:#111}h1{line-height:1.2}.meta{color:#555;font-size:.9rem}@media print{body{margin:0}}</style></head><body><h1>${esc(article.title)}</h1><p><em>${esc(article.summary)}</em></p><p class="meta">EarShelf research${meta.depth ? ` · ${esc(meta.depth)}` : ''}${meta.revision ? ` · Revision ${meta.revision}` : ''} · Researched ${esc(article.researchedAt.slice(0, 10))} · Exported ${date}</p>${brief}${body}${caveats}${claims}${sources}<script>window.addEventListener('load',()=>setTimeout(()=>window.print(),50))</script></body></html>`;
}

export function downloadTextFile(filename: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* fallback below */ }
  const ta = document.createElement('textarea');
  ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  ta.remove(); return ok;
}

export async function shareResearch(article: ResearchArticle, meta: ResearchExportMeta = {}): Promise<'shared' | 'copied' | 'cancelled'> {
  const markdown = buildResearchMarkdown(article, meta);
  const file = new File([markdown], researchExportFilename(article, 'md'), { type: 'text/markdown' });
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  try {
    if (nav.share && nav.canShare?.({ files: [file] })) { await nav.share({ title: article.title, text: article.summary, files: [file] }); return 'shared'; }
    if (nav.share) { await nav.share({ title: article.title, text: `${article.summary}\n\n${markdown}` }); return 'shared'; }
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return 'cancelled';
  }
  return (await copyText(markdown)) ? 'copied' : 'cancelled';
}
