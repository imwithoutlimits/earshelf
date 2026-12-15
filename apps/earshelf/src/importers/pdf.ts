import * as pdfjs from 'pdfjs-dist';
import { pickTitle, titleFromFileName, cleanAuthor } from '@wells/core';
import workerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { Imported } from '../pipeline';
import { ImportError, NeedsOcrError } from './errors';
import { addOcrUsed } from './ocr';

pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;

interface Item { str: string; x: number; y: number; h: number }

const ascii = (b: Uint8Array, from: number, to: number) => { let t = ''; for (let i = Math.max(0, from); i < Math.min(b.length, to); i++) t += String.fromCharCode(b[i]); return t; };

/** Lets the browser paint between pages: the import loop runs on the main thread, and a long PDF must not freeze the progress or the page. */
const yieldToMain = () => new Promise<void>((resolve) => {
  const sched = (window as Window & { scheduler?: { yield?: () => Promise<void> } }).scheduler;
  if (sched?.yield) { void sched.yield().then(resolve).catch(resolve); } else setTimeout(resolve, 0);
});

/**
 * Some PDFs have junk in front of the "%PDF-" mark or after the last "%%EOF" (email and download tools do this), and the reader then
 * says "Invalid Root reference". Cutting those off often makes the very same file open. Returns null when there is nothing to cut.
 */
export function tidyPdfBytes(b: Uint8Array): Uint8Array | null {
  const head = ascii(b, 0, 4096).indexOf('%PDF-');
  const tailText = ascii(b, b.length - 4096, b.length);
  const eof = tailText.lastIndexOf('%%EOF');
  const end = eof >= 0 ? b.length - tailText.length + eof + 5 : b.length;
  const start = head > 0 ? head : 0;
  return start === 0 && end === b.length ? null : b.slice(start, end);
}

/** Opens a PDF, and when it cannot be opened says why in plain words instead of a technical message. */
async function openPdf(data: Uint8Array) {
  try { return await pdfjs.getDocument({ data: data.slice() }).promise; }
  catch (first) {
    const name = (first as { name?: string })?.name ?? '';
    const text = first instanceof Error ? first.message : '';
    if ((name === 'PasswordException') || /password/i.test(text)) throw new ImportError('This PDF is locked with a password. Remove the password, then add it again.');
    const tidy = tidyPdfBytes(data);
    if (tidy) { try { return await pdfjs.getDocument({ data: tidy }).promise; } catch { /* fall through to the message below */ } }
    if (ascii(data, 0, 4096).indexOf('%PDF-') < 0) throw new ImportError('This file is not a real PDF (it may be a web page or a broken download saved with a .pdf name). Download it again.');
    if (ascii(data, data.length - 4096, data.length).indexOf('%%EOF') < 0) throw new ImportError('This PDF looks incomplete: the end of the file is missing, usually because the download stopped early. Download it again.');
    if (name === 'InvalidPDFException' || /Invalid (Root|PDF)|XRef|Missing PDF|trailer/i.test(text)) throw new ImportError('The inside of this PDF is damaged, so it cannot be read here. Open it in Chrome (or any PDF viewer), choose Print, then Save as PDF, and add that new copy. If you can download the PDF again from where you got it, that works too.');
    throw first;
  }
}

function pageToText(items: Item[]): string {
  if (!items.length) return '';
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: Array<{ y: number; h: number; parts: Item[] }> = [];
  for (const it of sorted) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.y - it.y) < Math.max(2, it.h * 0.5)) last.parts.push(it);
    else lines.push({ y: it.y, h: it.h, parts: [it] });
  }
  const heights = lines.map((l) => l.h).sort((a, b) => a - b);
  const bodyH = heights[Math.floor(heights.length / 2)] || 10;
  const gaps: number[] = [];
  for (let i = 1; i < lines.length; i++) gaps.push(lines[i - 1].y - lines[i].y);
  const sortedGaps = [...gaps].sort((a, b) => a - b);
  const normalGap = sortedGaps[Math.floor(sortedGaps.length / 2)] || bodyH * 1.2;
  const out: string[] = [];
  lines.forEach((l, i) => {
    const text = l.parts.sort((a, b) => a.x - b.x).map((p) => p.str).join(' ').replace(/\s+/g, ' ').trim();
    if (!text) return;
    if (i > 0 && lines[i - 1].y - l.y > normalGap * 1.45) out.push('');
    if (l.h > bodyH * 1.25 && text.length < 90) out.push('', `# ${text}`, '');
    else out.push(text);
  });
  return out.join('\n');
}

export async function importPdf(file: File, onProgress?: (done: number, total: number) => void): Promise<Imported> {
  const data = new Uint8Array(await file.arrayBuffer());
  // The extraction worker is already configured (pdf.worker.min.mjs via ?url above); pages below are read through it,
  // and the loop yields between pages so the progress line and the rest of the page keep responding.
  const pdf = await openPdf(data);
  const pages: string[] = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const content = await page.getTextContent();
    const items: Item[] = [];
    for (const it of content.items) {
      if (!('str' in it) || !it.str.trim()) continue;
      items.push({ str: it.str, x: it.transform[4], y: it.transform[5], h: Math.abs(it.transform[3]) || it.height });
    }
    pages.push(pageToText(items));
    onProgress?.(n, pdf.numPages);
    await yieldToMain();
  }
  const chars = pages.reduce((n, p) => n + p.length, 0);
  if (chars < 40 * pdf.numPages) throw new NeedsOcrError();
  const info = (await pdf.getMetadata().catch(() => null))?.info as { Title?: string; Author?: string } | undefined;
  return {
    pages,
    meta: { title: pickTitle([info?.Title, titleFromFileName(file.name)]), author: cleanAuthor(info?.Author), sourceType: 'pdf', pageCount: pdf.numPages },
    fileName: file.name, mime: file.type || 'application/pdf', blob: file,
  };
}

/** Reads a scanned PDF by rendering each page and recognizing the text in the browser. */
export async function ocrPdf(file: File, onProgress: (done: number, total: number) => void, pagesLeft: number): Promise<Imported> {
  const pdf = await openPdf(new Uint8Array(await file.arrayBuffer()));
  if (pdf.numPages > pagesLeft) throw new ImportError(`This PDF has ${pdf.numPages} pages but you have ${pagesLeft} scanned pages left this month.`);
  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker('eng');
  const pages: string[] = [];
  try {
    for (let n = 1; n <= pdf.numPages; n++) {
      onProgress(n - 1, pdf.numPages);
      const page = await pdf.getPage(n);
      const viewport = page.getViewport({ scale: 2 });
      const canvas = document.createElement('canvas');
      canvas.width = viewport.width; canvas.height = viewport.height;
      await page.render({ canvasContext: canvas.getContext('2d')!, viewport }).promise;
      pages.push((await worker.recognize(canvas)).data.text);
      await yieldToMain();
    }
    onProgress(pdf.numPages, pdf.numPages);
  } finally { await worker.terminate(); }
  await addOcrUsed(pdf.numPages);
  return { pages, meta: { title: titleFromFileName(file.name), sourceType: 'pdf', pageCount: pdf.numPages }, fileName: file.name, mime: 'application/pdf', blob: file };
}
