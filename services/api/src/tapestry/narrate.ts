import { stitch } from '../tts/pcm.ts';
import { mapPool } from '../tts/render.ts';
import type { TtsEngine, Voice } from '../tts/types.ts';
import type { Cast, Segment } from '../../../../packages/scripture/src/index.ts';

/**
 * Natural voice narration of Scripture (WellGems Plus). Owner-approved design: the audio is made on request and sent straight back,
 * never saved (so it cannot fill up storage), and only for public domain translations. A chapter is read in short parts of a few verses.
 */
export { NARRATION_TRANSLATIONS } from '../../../../packages/scripture/src/index.ts';
export const MAX_NARRATED_VERSES = 200;
export const VERSE_PAUSE_MS = 90;

/** Voice engines pad each clip with silence, which adds up to a long gap between verses. Keeps 30 ms either side. */
function trimSilence(samples: Int16Array, rate: number): Int16Array {
  const loud = (x: number) => Math.abs(x) > 250;
  const first = samples.findIndex(loud);
  if (first < 0) return samples;
  let last = samples.length - 1;
  while (!loud(samples[last])) last--;
  const keep = Math.round(rate * 0.03);
  return samples.subarray(Math.max(0, first - keep), Math.min(samples.length, last + 1 + keep));
}

export interface NarrVerse { n: number; text: string }

/** Validate bounded verse text supplied by the device's local Scripture cache. */
export function suppliedNarrationVerses(input: unknown, from: number, to: number): NarrVerse[] | null {
  if (!Array.isArray(input) || input.length < 1 || input.length > MAX_NARRATED_VERSES) return null;
  const rows: NarrVerse[] = []; let chars = 0;
  for (const item of input) {
    if (!item || typeof item !== 'object') return null;
    const row = item as Record<string, unknown>, n = Number(row.n), text = typeof row.text === 'string' ? row.text : '';
    if (!Number.isInteger(n) || n < from || n > to || !text.trim() || text.length > 5000) return null;
    if (rows.length && n <= rows[rows.length - 1].n) return null;
    chars += text.length; if (chars > 80_000) return null;
    rows.push({ n, text });
  }
  return rows;
}

/** Groups consecutive verses into parts of up to about maxChars, never splitting a verse. */
export function planNarration(verses: readonly NarrVerse[], maxChars = 700): NarrVerse[][] {
  const parts: NarrVerse[][] = [];
  let cur: NarrVerse[] = [], size = 0;
  for (const v of verses) {
    if (cur.length && size + v.text.length > maxChars) { parts.push(cur); cur = []; size = 0; }
    cur.push(v); size += v.text.length;
  }
  if (cur.length) parts.push(cur);
  return parts;
}

/** About 150 words a minute. Used to count the part against the person's monthly voice allowance before it is made. */
export const minutesFor = (verses: readonly NarrVerse[]): number => Math.max(0.05, verses.reduce((n, v) => n + v.text.split(/\s+/).filter(Boolean).length, 0) / 150);

/** The voice to use: the one asked for if the engine has it, otherwise the first English voice, otherwise the first voice. */
export function pickVoice(voices: readonly Voice[], wanted?: unknown): string | null {
  if (typeof wanted === 'string' && voices.some((v) => v.id === wanted)) return wanted;
  return (voices.find((v) => /^en/i.test(v.lang)) ?? voices[0])?.id ?? null;
}

export interface NarratedPart { mp3: Buffer; durationMs: number; verses: Array<{ n: number; startMs: number }> }
export async function narratePart(deps: { engine: TtsEngine; voice: string; toMp3: (samples: Int16Array, rate: number) => Promise<Buffer> }, verses: readonly NarrVerse[]): Promise<NarratedPart> {
  const clips = await mapPool([...verses], 2, (v) => deps.engine.synthesize(v.text, deps.voice));
  const rate = clips[0]?.sampleRate ?? 24000;
  if (clips.some((c) => c.sampleRate !== rate)) throw new Error('The voice engine returned mixed sample rates.');
  const s = stitch(clips.map((c, i) => ({ samples: trimSilence(c.samples, rate), pauseAfterMs: i === clips.length - 1 ? 0 : VERSE_PAUSE_MS })), rate);
  return { mp3: await deps.toMp3(s.samples, rate), durationMs: s.durationMs, verses: verses.map((v, i) => ({ n: v.n, startMs: s.startMs[i] })) };
}

export const SEGMENT_PAUSE_MS = 170;
/**
 * A dramatized part: each stretch is read by the voice for its role (narrator, God and Jesus, or other speakers). The text is exactly what
 * segmentVerses() was given; this only chooses the voice and the pauses.
 */
export async function narrateSegments(deps: { engine: TtsEngine; cast: Cast; toMp3: (samples: Int16Array, rate: number) => Promise<Buffer> }, segments: readonly Segment[]): Promise<NarratedPart> {
  const clips = await mapPool([...segments], 2, (s) => deps.engine.synthesize(s.text, deps.cast[s.role]));
  const rate = clips[0]?.sampleRate ?? 24000;
  if (clips.some((c) => c.sampleRate !== rate)) throw new Error('The voice engine returned mixed sample rates.');
  const s = stitch(clips.map((c, i) => ({ samples: c.samples, pauseAfterMs: i === clips.length - 1 ? 0 : segments[i + 1].verse !== segments[i].verse ? VERSE_PAUSE_MS : SEGMENT_PAUSE_MS })), rate);
  const verses: Array<{ n: number; startMs: number }> = [];
  segments.forEach((seg, i) => { if (!verses.some((v) => v.n === seg.verse)) verses.push({ n: seg.verse, startMs: s.startMs[i] }); });
  return { mp3: await deps.toMp3(s.samples, rate), durationMs: s.durationMs, verses };
}
