import { createHash } from 'node:crypto';
import type { NarratedPart } from './narrate.ts';

/**
 * Narrated Scripture parts are made once and shared by every listener. The key is a hash of everything that changes the sound
 * (translation, voice engine, voice, and the exact text and roles being read), so different words can never share a file.
 * Raise VERSION whenever the way a part is rendered changes (pauses, trimming, MP3 settings).
 */
const VERSION = 'v1';

export interface NarrationStorage {
  download: (bucket: string, path: string) => Promise<Buffer | null>;
  upload: (bucket: string, path: string, body: Buffer | string, contentType: string) => Promise<void>;
}

export const narrationPath = (inputs: unknown): string =>
  `shared-narration/${VERSION}/${createHash('sha256').update(JSON.stringify(inputs)).digest('hex')}`;

/** A saved part, or null. A storage problem only means the part is made again, never that listening fails. */
export async function readNarration(storage: NarrationStorage, path: string): Promise<NarratedPart | null> {
  try {
    const side = await storage.download('audio', `${path}.json`);
    if (!side) return null;
    const meta = JSON.parse(side.toString('utf8')) as Partial<NarratedPart>;
    if (!(Number(meta.durationMs) > 0) || !Array.isArray(meta.verses)) return null;
    const mp3 = await storage.download('audio', `${path}.mp3`);
    return mp3?.length ? { mp3, durationMs: Number(meta.durationMs), verses: meta.verses } : null;
  } catch (e) {
    console.error('narration read failed', e);
    return null;
  }
}

/** The timing file is written last, so a half-finished save is never read back. */
export async function saveNarration(storage: NarrationStorage, path: string, part: NarratedPart): Promise<void> {
  await storage.upload('audio', `${path}.mp3`, part.mp3, 'audio/mpeg');
  await storage.upload('audio', `${path}.json`, JSON.stringify({ durationMs: part.durationMs, verses: part.verses }), 'application/json');
}

const making = new Map<string, Promise<NarratedPart>>();

/** Saved copy first; otherwise make it, with listeners who ask at the same moment sharing one render. */
export async function sharedNarration(storage: NarrationStorage, path: string, render: () => Promise<NarratedPart>, maySave: () => Promise<boolean>): Promise<{ part: NarratedPart; saved: boolean }> {
  const stored = await readNarration(storage, path);
  if (stored) return { part: stored, saved: true };
  let p = making.get(path);
  if (!p) {
    p = render();
    making.set(path, p);
    // The listener is answered as soon as the part is made; saving carries on behind.
    void p.then(async (part) => { if (await maySave()) await saveNarration(storage, path, part); })
      .catch((e) => console.error('narration save failed', e))
      .finally(() => making.delete(path));
  }
  return { part: await p, saved: false };
}
