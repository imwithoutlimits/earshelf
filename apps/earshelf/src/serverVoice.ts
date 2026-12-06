import { useEffect, useState } from 'react';
import { audioCacheKey, chunkIndexFor, planStreamingChunks, STREAM_PLAN } from '@wells/core';
import type { ChunkRange, NarrationOverrides, Utterance } from '@wells/core';
import type { AudioChunk } from '@wells/audio-player';
import { hasFeature } from '@wells/billing/src/plans.ts';
import { apiGet, apiPost, apiUrl, supabase } from './supabase';
import { db, getSetting, type DocRecord } from './db';
import { ensureDocumentSynced } from './sync';
import { currentPlan, player } from './hooks';

interface ChunkResponse { chunkIndex: number; chunkCount: number; durationMs: number; items: AudioChunk['items']; url: string; cacheKey: string }
export interface Capabilities { plan: string; engines: Array<{ id: string; label: string; commercialUseAllowed: boolean }>; ai: boolean; embeddings: boolean }
export interface VoiceInfo { id: string; name: string; lang: string }

let active: { doc: DocRecord; utterances: Utterance[]; plan: ChunkRange[]; scale: number; prons: Array<{ term: string; say: string }>; narr: { overrides: NarrationOverrides; dialogueVoice: string } } | null = null;
const loaded = new Map<number, AudioChunk>();
let loadedKey = '';
const inflight = new Map<string, Promise<AudioChunk>>();
const blobUrls = new Map<string, string>();

const blobUrl = (key: string, blob: Blob) => { let u = blobUrls.get(key); if (!u) { u = URL.createObjectURL(blob); blobUrls.set(key, u); } return u; };

async function voiceSettings() {
  return { on: await getSetting('useServerVoice', false), provider: await getSetting('ttsProvider', ''), voice: await getSetting('ttsVoice', '') };
}

/** Tells the natural-voice layer which document is loaded in the player. */
export async function registerDocument(doc: DocRecord, utterances: Utterance[], scale: number, narr: { overrides: NarrationOverrides; dialogueVoice: string }) {
  const plan = await currentPlan();
  const prons = hasFeature(plan, 'pronunciation') ? (await db.pron.toArray()).filter((p) => !p.docId || p.docId === doc.id).map((p) => ({ term: p.term, say: p.say })) : [];
  active = { doc, utterances, plan: planStreamingChunks(utterances), scale, prons, narr };
  loaded.clear(); loadedKey = ''; lastPrefetch = -1; aheadToken++;
}

function keyFor(provider: string, voice: string): string {
  const a = active!;
  return audioCacheKey({ docId: a.doc.id, docUpdatedAt: a.doc.updatedAt, provider, voice, mode: a.doc.readingMode, pauseScale: a.scale, pronunciations: a.prons, overrides: a.narr.overrides, dialogueVoice: a.narr.dialogueVoice || undefined, plan: STREAM_PLAN });
}

/** 'play' = needed now (start from the web address at once). 'ahead' = get ready for later (kept on the device while listening). 'keep' = the person chose to download it. */
type Mode = 'play' | 'ahead' | 'keep';
const flights = new Map<string, { p: Promise<AudioChunk>; keep: boolean }>();

/** Auto-saved parts never take more than this on the device, and only for the book being listened to. */
const AUTO_CAP_BYTES = 120 * 1024 * 1024;

async function roomToSave(): Promise<boolean> {
  try { const e = await navigator.storage?.estimate?.(); if (e?.quota && e.usage !== undefined) return e.quota - e.usage > 300 * 1024 * 1024; } catch { /* unknown: allow */ }
  return true;
}

/** Keeps only a few parts either side of where the listener is, and nothing from other books, so listening ahead can never pile up. */
export async function trimAuto(docId: string, ci: number, ahead: number) {
  const rows = await db.audio.filter((r) => !!r.auto).toArray();
  let kept = 0;
  const drop: string[] = [];
  for (const r of rows.sort((x, y) => Math.abs(x.chunkIndex - ci) - Math.abs(y.chunkIndex - ci))) {
    const near = r.docId === docId && r.chunkIndex >= ci - 1 && r.chunkIndex <= ci + ahead + 1;
    if (!near || kept + r.bytes > AUTO_CAP_BYTES) drop.push(r.key); else kept += r.bytes;
  }
  if (drop.length) await db.audio.bulkDelete(drop);
}

async function ensureChunk(ci: number, mode: Mode = 'play'): Promise<AudioChunk> {
  const a = active;
  if (!a) throw new Error('No document is loaded.');
  const { provider, voice } = await voiceSettings();
  const key = keyFor(provider, voice);
  if (key !== loadedKey) { loaded.clear(); loadedKey = key; }
  const have = loaded.get(ci);
  const local = await db.audio.get(`${key}:${ci}`);
  if (local) {
    if (mode === 'keep' && local.auto) await db.audio.put({ ...local, auto: false });
    const c = { url: blobUrl(local.key, local.blob), items: local.items, durationMs: local.durationMs }; loaded.set(ci, c); return c;
  }
  if (have && mode !== 'keep') return have;
  // One request per part, whoever asks: the listener who needs it now joins the one already started while listening ahead.
  const flight = `${key}:${ci}`;
  const running = flights.get(flight);
  if (running && (mode !== 'keep' || running.keep)) return running.p;
  const save = mode === 'keep' || (mode === 'ahead' && (await getSetting('prepareAhead', true)) && (await roomToSave()));
  const p = (async () => {
    await ensureDocumentSynced(a.doc.id);
    const r = await apiPost<ChunkResponse>('/v1/chunks', { documentId: a.doc.id, updatedAt: a.doc.updatedAt, chunkIndex: ci, provider, voice, mode: a.doc.readingMode, pauseScale: a.scale, pronunciations: a.prons, narration: a.narr.overrides, dialogueVoice: a.narr.dialogueVoice, plan: STREAM_PLAN, ahead: mode === 'ahead' });
    let url = r.url;
    if (save) {
      const res = await fetch(r.url);
      if (!res.ok) throw new Error('The audio could not be downloaded. Try again.');
      const blob = await res.blob();
      const rec = { key: `${key}:${ci}`, docId: a.doc.id, chunkIndex: ci, cacheKey: key, blob, items: r.items, durationMs: r.durationMs, bytes: blob.size, auto: mode !== 'keep', savedAt: Date.now() };
      try { await db.audio.put(rec); url = blobUrl(rec.key, blob); }
      catch { if (mode === 'keep') throw new Error('There is not enough space on this device to save the audio.'); /* listening ahead just skips saving */ }
    }
    const chunk = { url, items: r.items, durationMs: r.durationMs };
    loaded.set(ci, chunk);
    return chunk;
  })().finally(() => { flights.delete(flight); });
  flights.set(flight, { p, keep: mode === 'keep' });
  return p;
}

/**
 * Gets the next few parts ready while this one plays, one at a time. How many depends on the speed (a faster listener uses parts up sooner)
 * and on the plan (the free daily allowance is small, so it only looks one part ahead). A failed part is not retried in a loop.
 */
let aheadToken = 0;
let aheadBlockedUntil = 0;
async function lookAhead(from: number) {
  const a = active;
  if (!a || !navigator.onLine || Date.now() < aheadBlockedUntil) return;
  const my = ++aheadToken;
  const full = hasFeature(await currentPlan(), 'natural_tts');
  const saveData = !!(navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
  const rate = player.getSnapshot().rate;
  const n = !full || saveData ? 1 : rate >= 1.5 ? 3 : 2;
  for (let k = 1; k <= n && from + k < a.plan.length; k++) {
    if (my !== aheadToken || active !== a) return; // the listener moved on: stop, a newer call takes over
    try { await ensureChunk(from + k, 'ahead'); publish(); }
    catch { aheadBlockedUntil = Date.now() + 15_000; return; }
  }
  void trimAuto(a.doc.id, from, n).catch(() => {});
}

const publish = () => player.setChunks([...loaded.values()]);

let lastPrefetch = -1;
export function installServerVoice() {
  player.beforePlay = async (index) => {
    const a = active;
    if (!a || player.getSnapshot().documentId !== a.doc.id) return;
    const s = await voiceSettings();
    if (!s.on || !s.provider || !s.voice) { if (loaded.size) { loaded.clear(); publish(); } return; }
    if (!supabase || !apiUrl) throw new Error('The earshelf server is not connected.');
    // Free plan: a daily preview of the free Kokoro voice only. Everything else needs Plus.
    if (!hasFeature(await currentPlan(), 'natural_tts') && s.provider !== 'kokoro') throw new Error('Natural voices are included with Plus. The free preview uses the Kokoro voice.');
    const ci = chunkIndexFor(a.plan, index);
    if (ci < 0) return;
    await ensureChunk(ci);
    publish();
    void lookAhead(ci);
  };
  player.subscribe(() => {
    const st = player.getSnapshot();
    const a = active;
    if (!a || st.status !== 'playing' || st.engine !== 'audio' || st.documentId !== a.doc.id) return;
    const ci = chunkIndexFor(a.plan, st.index);
    if (ci < 0 || ci === lastPrefetch || ci + 1 >= a.plan.length) return;
    lastPrefetch = ci;
    void lookAhead(ci);
  });
}

/* ---------- offline downloads ---------- */
export async function downloadDocumentAudio(onProgress: (done: number, total: number) => void, signal?: { cancelled: boolean }) {
  const a = active;
  if (!a) throw new Error('Open the document first.');
  const s = await voiceSettings();
  if (!s.provider || !s.voice) throw new Error('Choose a natural voice first.');
  for (let ci = 0; ci < a.plan.length; ci++) {
    if (signal?.cancelled) return;
    onProgress(ci, a.plan.length);
    await ensureChunk(ci, 'keep');
  }
  onProgress(a.plan.length, a.plan.length);
  publish();
}
export async function removeDownloads(docId: string) { await db.audio.where('docId').equals(docId).delete(); }
export async function downloadStats(docId: string) {
  const rows = (await db.audio.where('docId').equals(docId).toArray()).filter((r) => !r.auto);
  return { chunks: rows.length, bytes: rows.reduce((n, r) => n + r.bytes, 0) };
}

/* ---------- server info ---------- */
export function useCapabilities(signedIn: boolean): Capabilities | null {
  const [c, setC] = useState<Capabilities | null>(null);
  useEffect(() => {
    if (!signedIn || !apiUrl) { setC(null); return; }
    let live = true;
    apiGet<Capabilities>('/v1/capabilities').then((r) => live && setC(r)).catch(() => live && setC(null));
    return () => { live = false; };
  }, [signedIn]);
  return c;
}
export function useVoices(provider: string): VoiceInfo[] {
  const [v, setV] = useState<VoiceInfo[]>([]);
  useEffect(() => {
    if (!provider) { setV([]); return; }
    let live = true;
    apiGet<VoiceInfo[]>(`/v1/voices?provider=${encodeURIComponent(provider)}`).then((r) => live && setV(r)).catch(() => live && setV([]));
    return () => { live = false; };
  }, [provider]);
  return v;
}

/* ---------- audiobook export ---------- */
export interface ExportStatus { id: string; state: string; progress: number; error: string | null; result: { url: string; ext: string; bytes: number; durationMs: number; chapters: number } | null }

export async function startAudioExport(format: 'mp3' | 'm4b'): Promise<string> {
  const a = active;
  if (!a) throw new Error('Open the document first.');
  const { provider, voice } = await voiceSettings();
  if (!provider || !voice) throw new Error('Choose a natural voice first.');
  await ensureDocumentSynced(a.doc.id);
  const r = await apiPost<{ jobId: string }>('/v1/export/audio', { documentId: a.doc.id, updatedAt: a.doc.updatedAt, provider, voice, mode: a.doc.readingMode, pauseScale: a.scale, pronunciations: a.prons, format, narration: a.narr.overrides, dialogueVoice: a.narr.dialogueVoice });
  return r.jobId;
}
export const exportStatus = (id: string) => apiGet<ExportStatus>(`/v1/jobs?id=${encodeURIComponent(id)}`);
