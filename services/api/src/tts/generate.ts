import { recordRender } from './stats.ts';
import { audioCacheKey, buildUtterances, estimateSeconds, planChunks, planStreamingChunks, scaledNarration, STREAM_PLAN } from '../../../../packages/core/src/index.ts';
import type { NarrationOverrides, ParsedDocument, PronunciationEntry, ReadingMode } from '../../../../packages/core/src/index.ts';
import { HttpError } from '../entitlements.ts';
import { rest, signedUrl, storageDownload, storageUpload } from '../supa.ts';
import { pcmToMp3 } from './ffmpeg.ts';
import { renderChunk } from './render.ts';
import { makeGate, type Priority } from './gate.ts';
import { config } from '../config.ts';
import type { TtsEngine } from './types.ts';

export interface ChunkRequest {
  userId: string; dataToken?: string; docId: string; docUpdatedAt: number; chunkIndex: number;
  engine: TtsEngine; voice: string; mode: ReadingMode; pauseScale: number; prons: PronunciationEntry[];
  overrides?: NarrationOverrides; dialogueVoice?: string;
  /** STREAM_PLAN: short first parts so the first sound starts quickly. Left out by older apps and by exports, which keep the old plan. */
  planVersion?: string;
  /** Free preview: never read or write the stored audio cache (nothing may pile up on a free plan). The audio comes back inline. */
  ephemeral?: boolean;
  /** Where this person waits when the voice engine is busy. Pro listeners go first. */
  priority?: Priority;
  beforeSynthesis: (estimatedMinutes: number) => Promise<void>;
}
export interface ChunkResult {
  chunkIndex: number; chunkCount: number; start: number; end: number; durationMs: number;
  /** Work time and queue time for a part that was just made (absent when it came from the cache). */
  renderMs?: number; queuedMs?: number;
  items: Array<{ index: number; startMs: number }>; url: string; cached: boolean; cacheKey: string;
}

export async function loadDocument(userId: string, docId: string, dataToken?: string): Promise<ParsedDocument> {
  // New documents live in the user's private Cloudflare R2 bucket. The Oracle API
  // uses the same short-lived Better Auth bearer token already validated for this request.
  if (dataToken) {
    const base = config.authWorkers.earshelf.replace(/\/$/, '');
    const response = await fetch(`${base}/v1/files/download?key=${encodeURIComponent(`${docId}/content.json`)}`, {
      headers: { Authorization: `Bearer ${dataToken}`, 'X-App-Source': 'earshelf', Accept: 'application/octet-stream' },
      signal: AbortSignal.timeout(15_000),
    });
    if (response.ok) {
      const text = await response.text();
      return (JSON.parse(text) as { parsed: ParsedDocument }).parsed;
    }
    // A 404 can mean a legacy document still resides in Supabase. Do not mask
    // authentication, availability or server errors as a legacy-storage miss.
    if (response.status !== 404) throw new HttpError(response.status === 401 ? 401 : 502, 'document_storage_unavailable', `Cloud document storage returned ${response.status}.`);
  }
  const buf = await storageDownload('originals', `${userId}/${docId}/content.json`);
  if (!buf) throw new HttpError(409, 'document_not_synced', 'This document has not finished syncing yet. Wait a moment and try again.');
  return (JSON.parse(buf.toString('utf8')) as { parsed: ParsedDocument }).parsed;
}

/** One shared line for the voice engines, so Pro listeners are served first (see gate.ts). */
export const renderGate = makeGate(config.tts.renderSlots);

/**
 * The parsed document is read from storage for every part that is asked for, and a book is often several megabytes, so the last few
 * are kept in memory for a few minutes. The key includes updatedAt, so an edited document is never served from here.
 */
const docCache = new Map<string, { at: number; parsed: ParsedDocument }>();
async function loadDocumentCached(userId: string, docId: string, updatedAt: number, dataToken?: string): Promise<ParsedDocument> {
  const key = `${userId}/${docId}/${updatedAt}`;
  const hit = docCache.get(key);
  if (hit && Date.now() - hit.at < 5 * 60_000) { docCache.delete(key); docCache.set(key, hit); return hit.parsed; }
  const parsed = await loadDocument(userId, docId, dataToken);
  docCache.set(key, { at: Date.now(), parsed });
  while (docCache.size > 6) docCache.delete(docCache.keys().next().value as string);
  return parsed;
}

export async function generateChunk(r: ChunkRequest): Promise<ChunkResult> {
  const parsed = await loadDocumentCached(r.userId, r.docId, r.docUpdatedAt, r.dataToken);
  const utts = buildUtterances(parsed, scaledNarration(r.mode, r.pauseScale, r.overrides), r.prons);
  const streaming = r.planVersion === STREAM_PLAN;
  const plan = streaming ? planStreamingChunks(utts) : planChunks(utts);
  const range = plan[r.chunkIndex];
  if (!range) throw new HttpError(404, 'no_such_chunk', 'That part of the document does not exist.');

  const cacheKey = audioCacheKey({ docId: r.docId, docUpdatedAt: r.docUpdatedAt, provider: r.engine.id, voice: r.voice, mode: r.mode, pauseScale: r.pauseScale, pronunciations: r.prons, overrides: r.overrides, dialogueVoice: r.dialogueVoice, plan: streaming ? STREAM_PLAN : undefined });
  const base = `${r.userId}/${r.docId}/${cacheKey}/${range.index}`;
  const side = r.ephemeral ? null : await storageDownload('audio', `${base}.json`);
  if (side) {
    const meta = JSON.parse(side.toString('utf8')) as { durationMs: number; items: ChunkResult['items'] };
    return { chunkIndex: range.index, chunkCount: plan.length, start: range.start, end: range.end, durationMs: meta.durationMs, items: meta.items, url: await signedUrl('audio', `${base}.mp3`), cached: true, cacheKey };
  }

  const slice = utts.slice(range.start, range.end + 1);
  await r.beforeSynthesis(Math.max(1, Math.ceil(slice.reduce((n, u) => n + estimateSeconds(u), 0) / 60)));
  const asked = Date.now();
  let began = asked;
  const rendered = await renderGate.run(r.priority ?? 'normal', () => { began = Date.now(); return renderChunk(slice, range.start, r.engine, r.voice, undefined, r.dialogueVoice); });
  const mp3 = await pcmToMp3(rendered.samples, rendered.sampleRate);
  const renderMs = Date.now() - began, queuedMs = began - asked;
  recordRender({ engine: r.engine.id, audioMs: rendered.durationMs, renderMs, queuedMs, at: Date.now() });
  if (r.ephemeral) return { chunkIndex: range.index, chunkCount: plan.length, start: range.start, end: range.end, durationMs: rendered.durationMs, items: rendered.items, url: `data:audio/mpeg;base64,${mp3.toString('base64')}`, cached: false, cacheKey, renderMs, queuedMs };
  await storageUpload('audio', `${base}.mp3`, mp3, 'audio/mpeg');
  await storageUpload('audio', `${base}.json`, JSON.stringify({ durationMs: rendered.durationMs, items: rendered.items }), 'application/json');
  void rest('audio_assets', { method: 'POST', prefer: 'return=minimal', body: { user_id: r.userId, product: 'earshelf', owner_type: 'document', owner_id: r.docId, storage_path: `${base}.mp3`, provider: r.engine.id, voice_id: r.voice, duration_ms: rendered.durationMs, bytes: mp3.length } }).catch(() => {});
  return { chunkIndex: range.index, chunkCount: plan.length, start: range.start, end: range.end, durationMs: rendered.durationMs, items: rendered.items, url: await signedUrl('audio', `${base}.mp3`), cached: false, cacheKey, renderMs, queuedMs };
}
