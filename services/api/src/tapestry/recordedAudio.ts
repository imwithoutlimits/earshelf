export interface RecordedChapterAudio {
  mp3: Buffer;
  durationMs: number;
  verses: Array<{ n: number; startMs: number }>;
}

interface TimingFile {
  voice?: unknown;
  duration?: unknown;
  verses?: unknown;
}

/**
 * Read an existing chapter recording made by scripts/record-bible.mjs.
 * The configured PAR must be read-only and scoped to this audio bucket.
 * Missing objects deliberately return null so normal live narration remains the fallback.
 */
export async function loadRecordedChapterAudio(
  parUrl: string,
  translation: string,
  book: number,
  chapter: number,
  fetcher: typeof fetch = fetch,
): Promise<RecordedChapterAudio | null> {
  if (!parUrl || !/^eng-[a-z0-9-]+$/.test(translation) || !Number.isInteger(book) || book < 1 || book > 66 || !Number.isInteger(chapter) || chapter < 1 || chapter > 150) return null;
  const base = parUrl.replace(/\/+$/, '');
  const key = `tts/${translation}/orion/${book}/${chapter}`;
  try {
    const [audio, timing] = await Promise.all([
      fetcher(`${base}/${key}.mp3`, { signal: AbortSignal.timeout(30_000) }),
      fetcher(`${base}/${key}.json`, { signal: AbortSignal.timeout(15_000) }),
    ]);
    if (audio.status === 404 || timing.status === 404 || !audio.ok || !timing.ok) return null;
    const data = await timing.json() as TimingFile;
    if (data.voice !== 'aura-2-orion-en') return null;
    const duration = Number(data.duration);
    if (!Number.isFinite(duration) || duration <= 0 || !Array.isArray(data.verses)) return null;
    const verses = data.verses.flatMap((item) => {
      if (!item || typeof item !== 'object') return [];
      const row = item as { verse?: unknown; start?: unknown };
      const n = Number(row.verse), start = Number(row.start);
      return Number.isInteger(n) && n > 0 && Number.isFinite(start) && start >= 0 && start < duration
        ? [{ n, startMs: Math.round(start * 1000) }]
        : [];
    });
    if (!verses.length) return null;
    const bytes = Buffer.from(await audio.arrayBuffer());
    if (bytes.length < 128 || bytes.length > 20 * 1024 * 1024) return null;
    return { mp3: bytes, durationMs: Math.round(duration * 1000), verses };
  } catch {
    // Oracle availability must never prevent the regular live TTS fallback.
    return null;
  }
}
