export interface RecordedChapterAudio { mp3: Buffer; durationMs: number; verses: Array<{ n: number; startMs: number }> }
interface TimingFile { voice?: unknown; duration?: unknown; verses?: unknown }
export function isRecordedChapterRequest(input: { translation: string; provider: string; voice: string; dramatized: boolean }): boolean {
  return input.translation === 'eng-kjv2006' && input.provider === 'deepgram' && input.voice === 'aura-2-orion-en' && !input.dramatized;
}
const CACHE_TTL_MS = 6 * 60 * 60 * 1000, CACHE_MAX = 16;
const cache = new Map<string, { expiresAt: number; value: Promise<RecordedChapterAudio | null> }>();
async function fetchRecordedChapterAudio(parUrl: string, translation: string, book: number, chapter: number, fetcher: typeof fetch): Promise<RecordedChapterAudio | null> {
  const base = parUrl.replace(/\/+$/, ''), key = `tts/${translation}/orion/${book}/${chapter}`;
  try {
    const [audio, timing] = await Promise.all([
      fetcher(`${base}/${key}.mp3`, { signal: AbortSignal.timeout(30_000) }),
      fetcher(`${base}/${key}.json`, { signal: AbortSignal.timeout(15_000) }),
    ]);
    if (!audio.ok || !timing.ok) return null;
    const data = await timing.json() as TimingFile;
    if (data.voice !== 'aura-2-orion-en') return null;
    const duration = Number(data.duration);
    if (!Number.isFinite(duration) || duration <= 0 || !Array.isArray(data.verses)) return null;
    const verses = data.verses.flatMap((item) => {
      if (!item || typeof item !== 'object') return [];
      const row = item as { verse?: unknown; start?: unknown }, n = Number(row.verse), start = Number(row.start);
      return Number.isInteger(n) && n > 0 && Number.isFinite(start) && start >= 0 && start < duration ? [{ n, startMs: Math.round(start * 1000) }] : [];
    });
    if (!verses.length) return null;
    const bytes = Buffer.from(await audio.arrayBuffer());
    if (bytes.length < 128 || bytes.length > 20 * 1024 * 1024) return null;
    return { mp3: bytes, durationMs: Math.round(duration * 1000), verses };
  } catch { return null; }
}
/** Share successful Oracle reads in-process for six hours, including concurrent requests. */
export async function loadRecordedChapterAudio(parUrl: string, translation: string, book: number, chapter: number, fetcher: typeof fetch = fetch): Promise<RecordedChapterAudio | null> {
  if (!parUrl || !/^eng-[a-z0-9-]+$/.test(translation) || !Number.isInteger(book) || book < 1 || book > 66 || !Number.isInteger(chapter) || chapter < 1 || chapter > 150) return null;
  if (fetcher !== fetch) return fetchRecordedChapterAudio(parUrl, translation, book, chapter, fetcher);
  const key = `${parUrl}|${translation}|${book}|${chapter}`, now = Date.now(), hit = cache.get(key);
  if (hit && hit.expiresAt > now) return hit.value;
  if (hit) cache.delete(key);
  const value = fetchRecordedChapterAudio(parUrl, translation, book, chapter, fetcher);
  cache.set(key, { expiresAt: now + CACHE_TTL_MS, value });
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string);
  const result = await value;
  if (!result && cache.get(key)?.value === value) cache.delete(key);
  return result;
}

/** The stretch of a chapter recording that holds verses `from` to `to`, with verse times counted from its start. Null if `from` is not in it. */
export function recordedRange(recorded: RecordedChapterAudio, from: number, to: number): { startMs: number; endMs: number; verses: RecordedChapterAudio['verses'] } | null {
  const first = recorded.verses.find((v) => v.n === from);
  if (!first) return null;
  const startMs = first.startMs, endMs = recorded.verses.find((v) => v.n > to)?.startMs ?? recorded.durationMs;
  if (endMs <= startMs) return null;
  return { startMs, endMs, verses: recorded.verses.filter((v) => v.n >= from && v.n <= to).map((v) => ({ n: v.n, startMs: v.startMs - startMs })) };
}

const CUT_RATE = 24_000;
export async function cutRecording(mp3: Buffer, startMs: number, endMs: number, codec: { decode: (bytes: Buffer, rate: number) => Promise<Int16Array>; encode: (samples: Int16Array, rate: number) => Promise<Buffer> }): Promise<Buffer> {
  const samples = await codec.decode(mp3, CUT_RATE), at = (ms: number) => Math.round((ms / 1000) * CUT_RATE);
  return codec.encode(samples.subarray(at(startMs), at(endMs)), CUT_RATE);
}
