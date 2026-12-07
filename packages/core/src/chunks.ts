import type { Utterance } from './model.ts';

export interface ChunkRange { index: number; start: number; end: number } // end is inclusive

const WORDS_PER_SECOND = 2.6;

export function estimateSeconds(u: Utterance): number {
  const words = u.spoken.split(/\s+/).filter(Boolean).length;
  return words / WORDS_PER_SECOND + u.pauseAfterMs / 1000;
}

/**
 * Splits the utterance list into audio chunks of roughly maxSeconds, preferring section boundaries.
 * Client and server both call this, so chunk numbers always mean the same thing.
 */
export function planChunks(items: Utterance[], maxSeconds = 240): ChunkRange[] {
  const out: ChunkRange[] = [];
  let start = 0;
  let acc = 0;
  for (let i = 0; i < items.length; i++) {
    const sec = estimateSeconds(items[i]);
    const count = i - start;
    const newSection = i > 0 && items[i].sectionId !== items[i - 1].sectionId;
    if (count > 0 && (acc + sec > maxSeconds || (newSection && acc >= maxSeconds * 0.6))) {
      out.push({ index: out.length, start, end: i - 1 });
      start = i;
      acc = 0;
    }
    acc += sec;
  }
  if (items.length) out.push({ index: out.length, start, end: items.length - 1 });
  return out;
}

/**
 * Same idea as planChunks, but the first parts are short so the first sound starts quickly (about 15 seconds of audio to make instead of 4 minutes),
 * then they grow to the usual size. Everything that cares about part numbers must use this one plan and put STREAM_PLAN in the audio key,
 * so audio made with the older plan is never mixed up with it.
 */
export const STREAM_PLAN = 'v4';
/** Short parts: each is quick to make, so one slow part holds up very little, and the first sound still starts fast. */
export const STREAM_MAX_SECONDS = 90;
export const STREAM_RAMP_SECONDS = [15, 35, 60, 90];
export function planStreamingChunks(items: Utterance[], maxSeconds = STREAM_MAX_SECONDS, ramp: number[] = STREAM_RAMP_SECONDS): ChunkRange[] {
  const out: ChunkRange[] = [];
  let start = 0;
  let acc = 0;
  const limit = () => (out.length < ramp.length ? Math.min(maxSeconds, ramp[out.length]) : maxSeconds);
  for (let i = 0; i < items.length; i++) {
    const sec = estimateSeconds(items[i]);
    const count = i - start;
    const newSection = i > 0 && items[i].sectionId !== items[i - 1].sectionId;
    const lim = limit();
    if (count > 0 && (acc + sec > lim || (newSection && acc >= lim * 0.6))) {
      out.push({ index: out.length, start, end: i - 1 });
      start = i;
      acc = 0;
    }
    acc += sec;
  }
  if (items.length) out.push({ index: out.length, start, end: items.length - 1 });
  return out;
}

export function chunkIndexFor(plan: ChunkRange[], utteranceIndex: number): number {
  const c = plan.find((p) => utteranceIndex >= p.start && utteranceIndex <= p.end);
  return c ? c.index : -1;
}

export interface AudioKeyParams {
  docId: string;
  docUpdatedAt: number;
  provider: string;
  voice: string;
  mode: string;
  pauseScale: number;
  pronunciations: Array<{ term: string; say: string }>;
  overrides?: object;
  dialogueVoice?: string;
  /** Which way the document is cut into parts (STREAM_PLAN). Left out for the old plan, so old keys stay the same. */
  plan?: string;
}

/** Any change that would change the audio changes the key, so stale audio is never reused. */
export function audioCacheKey(p: AudioKeyParams): string {
  const parts: unknown[] = [p.docId, p.docUpdatedAt, p.provider, p.voice, p.mode, Math.round(p.pauseScale * 100), [...p.pronunciations].sort((a, b) => a.term.localeCompare(b.term)).map((x) => [x.term, x.say])];
  const ov = p.overrides && Object.keys(p.overrides).length ? Object.entries(p.overrides as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)) : null;
  if (ov || p.dialogueVoice) parts.push(ov, p.dialogueVoice ?? null);
  if (p.plan) parts.push({ plan: p.plan });
  const s = JSON.stringify(parts);
  let h1 = 5381, h2 = 52711;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = ((h1 * 33) ^ c) >>> 0; h2 = ((h2 * 33) ^ c) >>> 0; }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}
