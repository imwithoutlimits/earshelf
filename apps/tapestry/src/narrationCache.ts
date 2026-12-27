/**
 * Narration audio kept on this device, so a part that has been heard or saved plays again with no network at all.
 * Parts the person chose to save (kept) stay; parts saved while listening are trimmed oldest first.
 */
export interface SavedPart {
  key: string; blob: Blob; bytes: number; durationMs: number; chunkCount: number; verses: Array<{ n: number; startMs: number }>;
  recorded: boolean; kept: boolean; savedAt: number;
}
export interface PartTable {
  get(key: string): Promise<SavedPart | undefined>;
  put(row: SavedPart): Promise<unknown>;
  toArray(): Promise<SavedPart[]>;
  bulkDelete(keys: string[]): Promise<unknown>;
}

export const AUTO_CAP_BYTES = 150 * 1024 * 1024;

/** A short fingerprint of the words being read, so changed text never plays old audio. */
function fingerprint(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return `${(h >>> 0).toString(36)}-${text.length}`;
}
export const partKey = (p: { trId: string; key: string; style: string; engine: string; voice: string; text: string }, chunk: number): string =>
  [p.trId, p.key, p.style, p.engine || 'kokoro', p.voice, fingerprint(p.text), chunk].join('|');

export function narrationCache(table: PartTable, now: () => number = Date.now) {
  return {
    /** A broken local store only means the part is fetched again. */
    async get(key: string): Promise<SavedPart | null> { try { return (await table.get(key)) ?? null; } catch { return null; } },
    async put(row: Omit<SavedPart, 'savedAt' | 'bytes'>): Promise<boolean> {
      try { await table.put({ ...row, bytes: row.blob.size, savedAt: now() }); return true; } catch { return false; }
    },
    /** Marks a saved part as one the person wants to keep. False if it is not on the device. */
    async keep(key: string): Promise<boolean> {
      try { const row = await table.get(key); if (!row) return false; if (!row.kept) await table.put({ ...row, kept: true }); return true; } catch { return false; }
    },
    async trim(cap = AUTO_CAP_BYTES): Promise<void> {
      try {
        let total = 0; const drop: string[] = [];
        for (const r of (await table.toArray()).filter((x) => !x.kept).sort((a, b) => b.savedAt - a.savedAt)) { total += r.bytes; if (total > cap) drop.push(r.key); }
        if (drop.length) await table.bulkDelete(drop);
      } catch { /* trimmed another time */ }
    },
  };
}

/** A lost connection or a request that ran out of time: worth another try, and no reason to give up on the chosen voice. */
export const isConnectionError = (e: unknown): boolean => {
  const x = e as { code?: string; name?: string };
  return x?.code === 'offline' || x?.code === 'timeout' || x?.name === 'TypeError' || x?.name === 'AbortError';
};

/** Runs a request with a time limit, and tries again after a lost connection, a timeout or a server error. Never waits for ever. */
export async function withTimeLimit<T>(run: (signal: AbortSignal) => Promise<T>, ms: number, tries = 2): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const stop = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        run(stop.signal),
        new Promise<never>((_, reject) => { timer = setTimeout(() => { reject(Object.assign(new Error('The request took too long.'), { code: 'timeout' })); stop.abort(); }, ms); }),
      ]);
    } catch (e) {
      const status = Number((e as { status?: number })?.status) || 0;
      if (attempt >= tries || !(isConnectionError(e) || status >= 500)) throw e;
    } finally { clearTimeout(timer); }
  }
}
