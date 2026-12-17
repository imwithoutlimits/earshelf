import { NEW_CARD_STATE } from '@wells/core';
import { db, uid, type CardRecord } from './db';

export type AiResourceKind = 'summary' | 'answer' | 'quiz' | 'flashcards' | 'help';
export interface AiResourceRecord {
  id: string;
  docId: string;
  title: string;
  kind: AiResourceKind;
  prompt?: string;
  payload?: unknown;
  remoteId?: string;
  status: 'working' | 'complete' | 'failed';
  error?: string;
  createdAt: number;
  updatedAt: number;
  expiresAt: number;
}

export const AI_RESOURCE_RETENTION_DAYS = 90;
const DAY = 86_400_000;

export async function createAiResource(input: Pick<AiResourceRecord, 'docId' | 'title' | 'kind' | 'prompt'>): Promise<AiResourceRecord & { reused?: boolean }> {
  const now = Date.now();
  const titleKey = input.title.normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').toLowerCase().replace(/\\s+/g, ' ').trim();
  return db.transaction('rw', db.aiResources, async () => {
    const rows = await db.aiResources.where('docId').equals(input.docId).toArray();
    const existing = rows.find((row) =>
      row.kind === input.kind &&
      row.title.normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').toLowerCase().replace(/\\s+/g, ' ').trim() === titleKey &&
      row.expiresAt > now &&
      row.status !== 'failed'
    );
    if (existing) return { ...existing, reused: true };
    const failed = rows.find((row) =>
      row.kind === input.kind &&
      row.title.normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').toLowerCase().replace(/\\s+/g, ' ').trim() === titleKey
    );
    // Retry an earlier failed attempt in place instead of adding another resource row.
    const row: AiResourceRecord = failed
      ? { ...failed, ...input, status: 'working', error: undefined, payload: undefined, remoteId: undefined, updatedAt: now, expiresAt: now + AI_RESOURCE_RETENTION_DAYS * DAY }
      : { ...input, id: uid(), status: 'working', createdAt: now, updatedAt: now, expiresAt: now + AI_RESOURCE_RETENTION_DAYS * DAY };
    await db.aiResources.put(row);
    return row;
  });
}

/** Runs independently of the sheet/panel that started it. Results are committed to IndexedDB before UI callbacks run. */
export async function launchAiResource<T>(
  input: Pick<AiResourceRecord, 'docId' | 'title' | 'kind' | 'prompt'>,
  task: () => Promise<T>,
  callbacks: { onComplete?: (value: T, resource: AiResourceRecord) => void; onError?: (error: Error, resource: AiResourceRecord) => void } = {},
): Promise<AiResourceRecord> {
  const row = await createAiResource(input);
  if (row.reused) {
    if (row.status === 'complete') callbacks.onComplete?.(row.payload as T, row);
    return row;
  }
  void (async () => {
    try {
      const payload = await task();
      const findRemoteId = (value: unknown, depth = 0): string | undefined => {
        if (!value || typeof value !== 'object' || depth > 4) return undefined;
        const obj = value as Record<string, unknown>;
        if (typeof obj.generationId === 'string') return obj.generationId;
        for (const child of Object.values(obj)) { const found = findRemoteId(child, depth + 1); if (found) return found; }
        return undefined;
      };
      const remoteId = findRemoteId(payload);
      const complete: AiResourceRecord = { ...row, status: 'complete', payload, remoteId, updatedAt: Date.now() };
      await db.aiResources.put(complete);
      callbacks.onComplete?.(payload, complete);
    } catch (cause) {
      const error = cause instanceof Error ? cause : new Error('Generation failed. Please try again.');
      const failed: AiResourceRecord = { ...row, status: 'failed', error: error.message, updatedAt: Date.now() };
      await db.aiResources.put(failed);
      callbacks.onError?.(error, failed);
    }
  })();
  return row;
}

/** Generated resources expire after 90 days; spaced-repetition cards are deliberately stored separately. */
export async function pruneExpiredAiResources(now = Date.now()): Promise<number> {
  const removed = await db.aiResources.where('expiresAt').belowOrEqual(now).delete();
  const stale = await db.aiResources.where('status').equals('working').toArray();
  await Promise.all(stale.filter((r) => now - r.updatedAt > 30 * 60_000).map((r) => db.aiResources.update(r.id, { status: 'failed', error: 'This generation was interrupted when the app was closed. Please run it again.', updatedAt: now })));
  return removed;
}

export async function saveGeneratedCards(docId: string, items: Array<{ front: string; back: string; blockId: string }>): Promise<number> {
  const existing = (await db.cards.where('docId').equals(docId).toArray()).filter((c) => !c.deletedAt);
  const seen = new Set(existing.map((c) => c.front.trim().replace(/\s+/g, ' ').toLowerCase()));
  const fresh = items.filter((c) => {
    const key = c.front.trim().replace(/\s+/g, ' ').toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (!fresh.length) return 0;
  const now = Date.now();
  const rows: CardRecord[] = fresh.map((c) => ({ id: uid(), docId, front: c.front, back: c.back, blockId: c.blockId, ...NEW_CARD_STATE(now), createdAt: now, updatedAt: now }));
  await db.cards.bulkAdd(rows);
  return rows.length;
}

export function downloadAiResources(resources: AiResourceRecord[], docs: Array<{ id: string; title: string }>, format: 'json' | 'md' = 'md') {
  const titles = new Map(docs.map((d) => [d.id, d.title]));
  const rows = resources.filter((r) => r.status === 'complete').map((r) => ({ ...r, bookTitle: titles.get(r.docId) ?? 'Deleted book' }));
  const body = format === 'json' ? JSON.stringify(rows, null, 2) : rows.map((r) => {
    const payload = r.payload as any;
    const nested = payload?.type === 'answer' ? payload.value?.data?.answer : payload?.type === 'questions' ? payload.value?.map((q: any, i: number) => `${i + 1}. ${q.question}\nAnswer: ${q.answer}\n${q.explanation}`).join('\n\n') : payload?.type === 'cards' ? payload.value?.map((c: any) => `Q: ${c.front}\nA: ${c.back}`).join('\n\n') : undefined;
    const content = typeof payload === 'string' ? payload : nested || payload?.text || payload?.answer || payload?.items?.map((x: string) => `- ${x}`).join('\n') || payload?.questions?.map((q: any, i: number) => `${i + 1}. ${q.question}\nAnswer: ${q.answer}\n${q.explanation}`).join('\n\n') || payload?.cards?.map((c: any) => `Q: ${c.front}\nA: ${c.back}`).join('\n\n') || JSON.stringify(payload, null, 2);
    return `# ${r.title}\n\nBook: ${r.bookTitle}\nCreated: ${new Date(r.createdAt).toLocaleString()}\n\n${content}`;
  }).join('\n\n---\n\n');
  const blob = new Blob([body], { type: format === 'json' ? 'application/json' : 'text/markdown' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = `earshelf-ai-resources.${format}`; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

// Enforce expiry during normal app use, not only when the Activity screen is opened.
void pruneExpiredAiResources().catch(() => {});
