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
  lines.push(`_Finishora research${meta.depth ? ` · ${meta.depth}` : ''}${meta.revision ? ` · Revision ${meta.revision}` : ''} · Researched ${article.researchedAt.slice(0, 10)} · Exported ${date}_`, '');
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
  const body = stripSourcesSection(article.markdown).split(/\n\s*\n/).map((b) => {
    const block = b.trim();
    const heading = /^(#{1,3})\s+(.+)$/.exec(block);
    if (heading) { const level = Math.min(3, heading[1].length + 1); return `<h${level}>${esc(plain(heading[2]))}</h${level}>`; }
    if (/^[-*]\s+/m.test(block)) return `<ul>${block.split('\n').filter(Boolean).map((line) => `<li>${esc(plain(line.replace(/^[-*]\s+/, '')))}</li>`).join('')}</ul>`;
    return `<p>${esc(plain(block)).replace(/\n/g, '<br>')}</p>`;
  }).join('\n');
  const brief = article.brief ? `<h2>Research brief</h2>${article.brief.thesis ? `<p><strong>Thesis:</strong> ${esc(article.brief.thesis)}</p>` : ''}${article.brief.scope ? `<p><strong>Scope:</strong> ${esc(article.brief.scope)}</p>` : ''}${article.brief.audience ? `<p><strong>Audience:</strong> ${esc(article.brief.audience)}</p>` : ''}` : '';
  const caveats = article.caveats.length ? `<h2>Scope &amp; evidence notes</h2><ul>${article.caveats.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>` : '';
  const claims = article.claims.length ? `<h2>Claim verification</h2><ul>${article.claims.map((c) => `<li><strong>[${esc(c.verificationStatus)}]</strong> ${esc(c.text)}${c.sourceIds.length ? ` (${esc(c.sourceIds.join(', '))})` : ''}${c.verificationNote ? ` — ${esc(c.verificationNote)}` : ''}</li>`).join('')}</ul>` : '';
  const sources = `<h2>Sources</h2><ol>${article.sources.map((s) => { const href = safeHttpUrl(s.url); return `<li>[${esc(s.id)}] ${esc(s.title)}${s.publishedDate ? ` (${esc(s.publishedDate.slice(0, 10))})` : ''}<br>${href ? `<a href="${esc(href)}">${esc(s.url)}</a>` : esc(s.url)}</li>`; }).join('')}</ol>`;
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(article.title)}</title><style>@page{size:A4;margin:18mm 16mm}*{box-sizing:border-box}body{font-family:Georgia,serif;width:100%;max-width:none;margin:0;padding:24px;line-height:1.65;color:#111;font-size:11pt}h1{line-height:1.18;font-size:24pt;margin:0 0 12px}h2{font-size:15pt;margin:24px 0 8px}h3{font-size:12.5pt;margin:18px 0 6px}p{margin:0 0 10px}li{margin:0 0 6px}a{color:#0b34b5;overflow-wrap:anywhere}.meta{color:#555;font-size:9.5pt;border-bottom:1px solid #ddd;padding-bottom:12px}.summary{font-style:italic;color:#333}@media print{body{padding:0}}</style></head><body><h1>${esc(article.title)}</h1><p class="summary">${esc(article.summary)}</p><p class="meta">Finishora research${meta.depth ? ` · ${esc(meta.depth)}` : ''}${meta.revision ? ` · Revision ${meta.revision}` : ''} · Researched ${esc(article.researchedAt.slice(0, 10))} · Exported ${date}</p>${brief}${body}${caveats}${claims}${sources}<script>window.addEventListener('load',()=>setTimeout(()=>window.print(),50))</script></body></html>`;
}

export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function downloadTextFile(filename: string, text: string, type: string): void {
  downloadBlob(filename, new Blob([text], { type }));
}

export function downloadResearchPdf(article: ResearchArticle, meta: ResearchExportMeta = {}): void {
  downloadBlob(researchExportFilename(article, 'pdf'), new Blob([buildResearchPdf(article, meta)], { type: 'application/pdf' }));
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

export type ShareResult = 'shared' | 'copied' | 'cancelled' | 'failed';

interface ShareNavigatorLike {
  share?: (data: ShareData) => Promise<void>;
  canShare?: (data: ShareData) => boolean;
}

/**
 * Share through the platform sheet whenever one exists. Android Chrome often
 * rejects a huge text payload (and some builds reject text/markdown files),
 * which previously fell through to silently copying the whole article. Share
 * a PDF file when file sharing is supported; otherwise share a concise
 * title/summary. Copying the full markdown is only the explicit last resort.
 */
export async function shareResearch(
  article: ResearchArticle,
  meta: ResearchExportMeta = {},
  nav: ShareNavigatorLike = navigator as ShareNavigatorLike,
  copy: (text: string) => Promise<boolean> = copyText,
): Promise<ShareResult> {
  const markdown = buildResearchMarkdown(article, meta);
  const summaryText = `${article.title}\n\n${article.summary}`;
  if (nav.share) {
    try {
      const pdf = new File([buildResearchPdf(article, meta)], researchExportFilename(article, 'pdf'), { type: 'application/pdf' });
      if (nav.canShare?.({ files: [pdf] })) {
        await nav.share({ title: article.title, text: article.summary, files: [pdf] });
        return 'shared';
      }
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return 'cancelled';
      // File sharing rejected despite canShare: fall through to text share.
    }
    try {
      await nav.share({ title: article.title, text: summaryText });
      return 'shared';
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return 'cancelled';
    }
  }
  return (await copy(markdown)) ? 'copied' : 'failed';
}

/* ------------------------------------------------------------------ */
/* Direct client-side PDF generation (no print dialog, no navigation) */
/* ------------------------------------------------------------------ */

interface PdfLine { text: string; font: 'F1' | 'F2' | 'F3'; size: number; leading: number; spaceBefore: number; indent: number; color: string; link?: string; keepWithNext?: boolean }

const pdfClean = (text: string): string => text
  .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-')
  .replace(/…/g, '...').replace(/•/g, '-').replace(/×/g, 'x').replace(/→/g, '->')
  .replace(/≥/g, '>=').replace(/≤/g, '<=').replace(/€/g, 'EUR ')
  .replace(/½/g, '1/2').replace(/¼/g, '1/4').replace(/¾/g, '3/4').replace(/\u00a0/g, ' ')
  // Keep Latin-1 letters (café, naïve) — WinAnsi renders them; decompose the rest.
  .split('').map((ch) => (ch.charCodeAt(0) <= 0xff ? ch : ch.normalize('NFKD').replace(/[\u0300-\u036f]/g, ''))).join('');

/** Approximate Helvetica advance widths (em fractions), so wrapping follows
 * rendered width — wide glyphs (W, M, @) and long URLs cannot overflow the
 * right margin the way a fixed characters-per-line estimate allowed. */
const charEm = (ch: string): number => {
  if (ch === ' ') return 0.278;
  if ("iIlj.,:;'|!".includes(ch)) return 0.28;
  if ('ftr()[]-'.includes(ch)) return 0.36;
  if ('MW@%'.includes(ch)) return 0.88;
  if (ch >= 'A' && ch <= 'Z') return 0.67;
  if (ch >= '0' && ch <= '9') return 0.556;
  return 0.52;
};
const textWidth = (text: string, size: number): number => [...text].reduce((sum, ch) => sum + charEm(ch) * size, 0);

function wrapPdfText(text: string, size: number, indent: number): string[] {
  const width = 595.28 - 96 - indent; // A4 with 48pt margins
  const lines: string[] = [];
  let line = '';
  const push = () => { if (line) { lines.push(line); line = ''; } };
  for (const word of pdfClean(text).split(/\s+/).filter(Boolean)) {
    // Break over-long tokens (URLs, unbroken words) by rendered width,
    // filling the current line first instead of wasting it.
    let rest = word;
    while (textWidth(rest, size) > width) {
      const room = width - (line ? textWidth(line, size) + charEm(' ') * size : 0);
      let take = 0;
      while (take < rest.length && textWidth(rest.slice(0, take + 1), size) <= Math.max(room, size)) take++;
      if (take === 0) { push(); continue; }
      line = line ? `${line} ${rest.slice(0, take)}` : rest.slice(0, take);
      rest = rest.slice(take);
      push();
    }
    if (!rest) continue;
    const candidate = line ? `${line} ${rest}` : rest;
    if (textWidth(candidate, size) <= width) line = candidate;
    else { push(); line = rest; }
  }
  push();
  return lines.length ? lines : [''];
}

function pdfLinesFor(article: ResearchArticle, meta: ResearchExportMeta): PdfLine[] {
  const out: PdfLine[] = [];
  const add = (text: string, font: PdfLine['font'], size: number, spaceBefore = 0, indent = 0, color = '0.07 0.07 0.07', link?: string) => {
    const wrapped = wrapPdfText(text, size, indent);
    wrapped.forEach((line, i) => out.push({ text: line, font, size, leading: size * 1.45, spaceBefore: i === 0 ? spaceBefore : 0, indent, color, link, keepWithNext: font === 'F2' && size >= 12 }));
  };
  const date = (meta.exportedAt ?? new Date()).toISOString().slice(0, 10);
  add(article.title, 'F2', 23, 0);
  add(article.summary, 'F3', 11.5, 10, 0, '0.22 0.22 0.22');
  add(`Finishora research${meta.depth ? ` - ${meta.depth}` : ''}${meta.revision ? ` - Revision ${meta.revision}` : ''} - Researched ${article.researchedAt.slice(0, 10)} - Exported ${date}`, 'F1', 9, 12, 0, '0.35 0.35 0.35');
  if (article.brief) {
    add('Research brief', 'F2', 15, 20);
    if (article.brief.thesis) add(`Thesis: ${article.brief.thesis}`, 'F1', 10.5, 6);
    if (article.brief.scope) add(`Scope: ${article.brief.scope}`, 'F1', 10.5, 4);
    if (article.brief.audience) add(`Audience: ${article.brief.audience}`, 'F1', 10.5, 4);
  }
  for (const block of stripSourcesSection(article.markdown).split(/\n\s*\n/)) {
    const text = block.trim();
    if (!text) continue;
    const heading = /^(#{1,3})\s+(.+)$/.exec(text);
    if (heading) { add(plain(heading[2]), 'F2', heading[1].length === 1 ? 17 : heading[1].length === 2 ? 14.5 : 12, 18); continue; }
    if (/^[-*]\s+/m.test(text)) {
      for (const item of text.split('\n').filter(Boolean)) add(`- ${plain(item.replace(/^[-*]\s+/, ''))}`, 'F1', 10.5, 3, 14);
      continue;
    }
    if (/^>\s?/m.test(text)) { add(plain(text.replace(/^>\s?/gm, '')), 'F3', 10.5, 8, 16, '0.25 0.25 0.25'); continue; }
    add(plain(text.replace(/\n/g, ' ')), 'F1', 10.5, 8);
  }
  if (article.caveats.length) {
    add('Scope & evidence notes', 'F2', 15, 20);
    for (const caveat of article.caveats) add(`- ${caveat}`, 'F1', 10.5, 3, 14);
  }
  if (article.claims.length) {
    add('Claim verification', 'F2', 15, 20);
    for (const claim of article.claims) {
      add(`[${claim.verificationStatus}] ${claim.text}${claim.sourceIds.length ? ` (${claim.sourceIds.join(', ')})` : ''}${claim.verificationNote ? ` - ${claim.verificationNote}` : ''}`, 'F1', 10, 4, 10);
    }
  }
  add('Sources', 'F2', 15, 20);
  for (const source of article.sources) {
    add(`[${source.id}] ${source.title}${source.author ? ` - ${source.author}` : ''}${source.publisher ? ` (${source.publisher})` : ''}${source.publishedDate ? `, ${source.publishedDate.slice(0, 10)}` : ''} - ${source.quality} evidence`, 'F1', 10, 7, 10);
    const href = safeHttpUrl(source.url);
    add(source.url, 'F1', 9, 1, 10, '0.04 0.20 0.71', href ?? undefined);
  }
  return out;
}

const pdfEscape = (text: string): string => pdfClean(text)
  .replace(/[^\x20-\x7e\xa1-\xff]/g, '?')
  .replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

/** Build a complete, paginated A4 PDF as bytes. Pure and testable. */
export function buildResearchPdf(article: ResearchArticle, meta: ResearchExportMeta = {}): Uint8Array<ArrayBuffer> {
  const pageWidth = 595.28; const pageHeight = 841.89; const margin = 48; const bottom = 52;
  const pages: Array<{ stream: string; links: string[] }> = [];
  let stream = ''; let links: string[] = []; let y = pageHeight - margin;
  const newPage = () => { pages.push({ stream, links }); stream = ''; links = []; y = pageHeight - margin; };
  const allLines = pdfLinesFor(article, meta);
  for (let i = 0; i < allLines.length; i++) {
    const line = allLines[i];
    let needed = line.spaceBefore + line.leading;
    // Never strand a heading at the foot of a page.
    if (line.keepWithNext && allLines[i + 1]) needed += allLines[i + 1].spaceBefore + allLines[i + 1].leading;
    if (y - needed < bottom && stream) newPage();
    y -= line.spaceBefore;
    const x = margin + line.indent;
    stream += `BT /${line.font} ${line.size} Tf ${line.color} rg ${x.toFixed(2)} ${y.toFixed(2)} Td (${pdfEscape(line.text)}) Tj ET\n`;
    if (line.link) {
      const width = Math.min(pageWidth - margin - x, line.text.length * line.size * 0.5);
      links.push(`<< /Type /Annot /Subtype /Link /Rect [${x.toFixed(2)} ${(y - 2).toFixed(2)} ${(x + width).toFixed(2)} ${(y + line.size).toFixed(2)}] /Border [0 0 0] /A << /S /URI /URI (${pdfEscape(line.link)}) >> >>`);
    }
    y -= line.leading;
  }
  pages.push({ stream, links });

  const objects: string[] = [];
  const addObject = (body: string): number => { objects.push(body); return objects.length; };
  const catalogId = 1; const pagesId = 2; const fontIds = { F1: 3, F2: 4, F3: 5 };
  objects[catalogId - 1] = ''; objects[pagesId - 1] = '';
  objects[fontIds.F1 - 1] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  objects[fontIds.F2 - 1] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
  objects[fontIds.F3 - 1] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Oblique /Encoding /WinAnsiEncoding >>';
  const pageIds: number[] = [];
  pages.forEach((page, index) => {
    const footer = `BT /F1 8 Tf 0.45 0.45 0.45 rg ${margin} 30 Td (Finishora research - page ${index + 1} of ${pages.length}) Tj ET\n`;
    const content = page.stream + footer;
    const contentId = addObject(`<< /Length ${content.length} >>\nstream\n${content}endstream`);
    const annots = page.links.length ? ` /Annots [${page.links.map((link) => `${addObject(link)} 0 R`).join(' ')}]` : '';
    const pageId = addObject(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /Font << /F1 ${fontIds.F1} 0 R /F2 ${fontIds.F2} 0 R /F3 ${fontIds.F3} 0 R >> >> /Contents ${contentId} 0 R${annots} >>`);
    pageIds.push(pageId);
  });
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;
  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;

  let pdf = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const offsets: number[] = [];
  objects.forEach((body, index) => { offsets[index] = pdf.length; pdf += `${index + 1} 0 obj\n${body}\nendobj\n`; });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  const bytes = new Uint8Array(new ArrayBuffer(pdf.length));
  for (let i = 0; i < pdf.length; i += 1) bytes[i] = pdf.charCodeAt(i) & 0xff;
  return bytes;
}
