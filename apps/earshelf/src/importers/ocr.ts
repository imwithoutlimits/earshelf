import type { Imported } from '../pipeline';
import { titleFromFileName } from '@wells/core';
import { addOcrUsed } from './ocrUsage';

export async function ocrImage(file: File, onProgress?: (done: number, total: number) => void): Promise<Imported> {
  const { createWorker } = await import('tesseract.js');
  onProgress?.(0, 1);
  const worker = await createWorker('eng');
  try {
    const { data } = await worker.recognize(file);
    onProgress?.(1, 1);
    if (data.text.trim().length < 10) throw new Error('No readable text was found in that image. Try a sharper, well-lit photo.');
    await addOcrUsed(1);
    return { pages: [data.text], meta: { title: titleFromFileName(file.name), sourceType: 'image' }, fileName: file.name, mime: file.type, blob: file };
  } finally { await worker.terminate(); }
}
