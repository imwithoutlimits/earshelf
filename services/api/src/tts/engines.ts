import { config } from '../config.ts';
import { decodeToPcm } from './ffmpeg.ts';
import { bufferToPcm } from './pcm.ts';
import type { Pcm, TtsContext, TtsEngine, Voice } from './types.ts';
import { makePoolEngine, type PoolMember } from './pool.ts';

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Providers answer 429 (slow down) or 5xx (hiccup) now and then. Try again a couple of times before giving up. */
export async function withRetry(fn: () => Promise<Response>, wait: (ms: number) => Promise<void> = sleep, tries = 3): Promise<Response> {
  let last: Response | null = null;
  for (let i = 0; i < tries; i++) {
    const res = await fn();
    if (res.status !== 429 && res.status < 500) return res;
    last = res;
    if (i < tries - 1) await wait(500 * 2 ** i);
  }
  return last as Response;
}

/* ---------- any server that speaks the OpenAI /audio/speech format (OpenAI, Kokoro-FastAPI, self-hosted) ---------- */
export interface OpenAiLikeConfig {
  id: string; label: string; base: string; key?: string; model: string; format: 'pcm' | 'mp3' | 'wav';
  voices: string[]; discoverVoices?: boolean; sampleRate: number; commercialUseAllowed: boolean;
}

export function makeOpenAiLike(c: OpenAiLikeConfig, f: typeof fetch = fetch, wait?: (ms: number) => Promise<void>): TtsEngine {
  const asVoice = (id: string): Voice => ({ id, name: id, lang: 'en' });
  return {
    id: c.id, label: c.label, commercialUseAllowed: c.commercialUseAllowed, available: () => !!c.base,
    async listVoices() {
      if (c.discoverVoices) {
        try {
          const r = await f(`${c.base}/audio/voices`);
          if (r.ok) {
            const all = ((await r.json()) as { voices?: unknown }).voices;
            const ids = (Array.isArray(all) ? all : []).filter((v): v is string => typeof v === 'string');
            const english = ids.filter((v) => /^(af|am|bf|bm)_/.test(v));
            if (ids.length) return (english.length ? english : ids).map(asVoice);
          }
        } catch { /* fall back to the configured list */ }
      }
      return c.voices.map(asVoice);
    },
    async synthesize(text: string, voice: string): Promise<Pcm> {
      let res: Response;
      try {
        res = await withRetry(() => f(`${c.base}/audio/speech`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(c.key ? { Authorization: `Bearer ${c.key}` } : {}) },
          body: JSON.stringify({ model: c.model, input: text, voice, response_format: c.format }),
        }), wait);
      } catch {
        // "fetch failed" tells nobody anything. This is almost always the voice service not running or the address being wrong.
        throw new Error(`The natural voice server (${c.label}) could not be reached. Check that its service is running and that its address setting is right, then try again.`);
      }
      if (!res.ok) throw new Error(`The voice server returned ${res.status}: ${(await res.text()).slice(0, 200)}`);
      const buf = Buffer.from(await res.arrayBuffer());
      return { samples: c.format === 'pcm' ? bufferToPcm(buf) : await decodeToPcm(buf, c.sampleRate), sampleRate: c.sampleRate };
    },
  };
}

/* ---------- ElevenLabs ---------- */
export interface ElevenConfig { key: string; base: string; model: string; voiceIds: string[]; concurrency: number; stability: number }

export function makeElevenLabs(c: ElevenConfig, f: typeof fetch = fetch, wait?: (ms: number) => Promise<void>): TtsEngine {
  let cache: { at: number; voices: Voice[] } | null = null;
  const rate = 24000;
  return {
    id: 'elevenlabs', label: 'ElevenLabs (premium voices)', commercialUseAllowed: true, concurrency: c.concurrency, available: () => !!c.key,
    async listVoices() {
      if (cache && Date.now() - cache.at < 600_000) return cache.voices;
      const res = await f(`${c.base}/v1/voices`, { headers: { 'xi-api-key': c.key } });
      if (!res.ok) throw new Error(res.status === 401 ? 'ElevenLabs rejected the API key.' : `ElevenLabs returned ${res.status} while listing voices.`);
      const data = (await res.json()) as { voices?: Array<{ voice_id: string; name: string; labels?: Record<string, string> }> };
      let voices = (data.voices ?? []).map((v) => ({ id: v.voice_id, name: [v.name, v.labels?.accent, v.labels?.gender].filter(Boolean).join(', '), lang: v.labels?.language ?? 'en' }));
      if (c.voiceIds.length) voices = voices.filter((v) => c.voiceIds.includes(v.id));
      cache = { at: Date.now(), voices };
      return voices;
    },
    async synthesize(text: string, voice: string, ctx?: TtsContext): Promise<Pcm> {
      const res = await withRetry(() => f(`${c.base}/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=pcm_${rate}`, {
        method: 'POST',
        headers: { 'xi-api-key': c.key, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text, model_id: c.model,
          // Neighbouring sentences let the voice keep the same tone from one sentence to the next.
          ...(ctx?.previous ? { previous_text: ctx.previous.slice(-500) } : {}), ...(ctx?.next ? { next_text: ctx.next.slice(0, 500) } : {}),
          voice_settings: { stability: c.stability, similarity_boost: 0.75 },
        }),
      }), wait);
      if (!res.ok) {
        const why = res.status === 401 ? 'ElevenLabs rejected the API key.' : res.status === 429 ? 'ElevenLabs is busy or your plan limit was reached.' : `ElevenLabs returned ${res.status}.`;
        throw new Error(why);
      }
      return { samples: bufferToPcm(Buffer.from(await res.arrayBuffer())), sampleRate: rate };
    },
  };
}

/* ---------- Deepgram (Aura) ---------- */
export interface DeepgramConfig { key: string; base?: string; defaultModel?: string; voices?: string[]; sampleRate: number }

const DEFAULT_DEEPGRAM_VOICES: string[] = [
  'aura-2-thalia-en',
  'aura-2-andromeda-en',
  'aura-2-apollo-en',
  'aura-2-arcas-en',
  'aura-2-athena-en',
  'aura-2-helios-en',
  'aura-2-orion-en',
  'aura-2-luna-en',
];

export function makeDeepgram(c: DeepgramConfig, f: typeof fetch = fetch, wait?: (ms: number) => Promise<void>): TtsEngine {
  const base = (c.base || 'https://api.deepgram.com').replace(/\/+$/, '');
  const fallbackModel = c.defaultModel || DEFAULT_DEEPGRAM_VOICES[0];
  const voiceList = (c.voices && c.voices.length ? c.voices : DEFAULT_DEEPGRAM_VOICES).map((id): Voice => ({
    id,
    name: id,
    lang: 'en',
  }));
  const rate = c.sampleRate || 24000;

  return {
    id: 'deepgram',
    label: 'Deepgram (natural voices)',
    commercialUseAllowed: true,
    available: () => !!c.key,
    async listVoices() {
      return voiceList;
    },
    async synthesize(text: string, voice: string): Promise<Pcm> {
      const model = voice || fallbackModel;
      const url = new URL(`${base}/v1/speak`);
      url.searchParams.set('model', model);
      url.searchParams.set('encoding', 'linear16');
      url.searchParams.set('sample_rate', String(rate));

      let res: Response;
      try {
        res = await withRetry(() => f(url.toString(), {
          method: 'POST',
          headers: {
            Authorization: `Token ${c.key}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ text }),
        }), wait);
      } catch {
        throw new Error('The Deepgram voice service could not be reached. Check your network connection and API settings, then try again.');
      }

      if (!res.ok) {
        const why = res.status === 401 || res.status === 403
          ? 'Deepgram rejected the API key.'
          : res.status === 429
            ? 'Deepgram is busy or your credit limit was reached.'
            : `Deepgram returned ${res.status}: ${(await res.text()).slice(0, 200)}`;
        throw new Error(why);
      }

      const buf = Buffer.from(await res.arrayBuffer());
      return { samples: bufferToPcm(buf), sampleRate: rate };
    },
  };
}

/* ---------- Edge voices: personal use only ---------- */
const EDGE_VOICES: Voice[] = [
  { id: 'en-US-AndrewMultilingualNeural', name: 'Andrew (US, multilingual)', lang: 'en-US' },
  { id: 'en-US-AvaMultilingualNeural', name: 'Ava (US, multilingual)', lang: 'en-US' },
  { id: 'en-US-EmmaMultilingualNeural', name: 'Emma (US, multilingual)', lang: 'en-US' },
  { id: 'en-US-BrianMultilingualNeural', name: 'Brian (US, multilingual)', lang: 'en-US' },
  { id: 'en-GB-SoniaNeural', name: 'Sonia (UK)', lang: 'en-GB' },
  { id: 'en-GB-RyanNeural', name: 'Ryan (UK)', lang: 'en-GB' },
];

/** Personal use only. Microsoft's online voices are an unofficial route and the library is AGPL. */
const edge: TtsEngine = {
  id: 'edge', label: 'Edge voices (owner only)', commercialUseAllowed: false, available: () => config.tts.edgeEnabled,
  async listVoices() { return EDGE_VOICES; },
  async synthesize(text, voice): Promise<Pcm> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const mod: any = await import('edge-tts-universal').catch(() => null);
    if (!mod?.EdgeTTS) throw new Error('The Edge voice library is not installed on the server.');
    const result = await new mod.EdgeTTS(text, voice).synthesize();
    const bytes = Buffer.from(await result.audio.arrayBuffer());
    return { samples: await decodeToPcm(bytes, config.tts.sampleRate), sampleRate: config.tts.sampleRate };
  },
};

const t = config.tts;
const kokoroBase = t.kokoroHostPort ? `http://${t.kokoroHostPort}/v1` : '';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const dgCfg = (t as any).deepgram ?? {};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const zaiCfg = (t as any).zai ?? {};
const ALL: TtsEngine[] = [
  makeOpenAiLike({ id: 'kokoro', label: 'Kokoro (free open voices)', base: kokoroBase, model: 'kokoro', format: 'pcm', voices: ['af_heart', 'af_bella', 'af_nicole', 'am_michael', 'am_fenrir', 'bf_emma', 'bm_george'], discoverVoices: true, sampleRate: t.sampleRate, commercialUseAllowed: true }),
  makeElevenLabs(t.eleven),
  makeDeepgram({
    key: dgCfg.key || process.env.DEEPGRAM_API_KEY || '',
    base: dgCfg.base,
    defaultModel: dgCfg.model || process.env.TTS_DEEPGRAM_MODEL,
    voices: dgCfg.voices,
    sampleRate: t.sampleRate,
  }),
  makeOpenAiLike({ id: 'openai-compatible', label: 'Natural voice (server)', base: t.openaiBase, key: t.openaiKey, model: t.openaiModel, format: t.openaiFormat, voices: t.openaiVoices, sampleRate: t.sampleRate, commercialUseAllowed: true }),
  // Z.ai's open-source voice model (GLM-TTS / GLM-4-Voice) behind an OpenAI-style server. The engine shape
  // (chunked synthesis, pcm/mp3/wav decode) is the shared one, so it satisfies the same streaming contract
  // as the other engines. It only exists when ZAI_TTS_BASE_URL is set (available() = !!base), so nothing
  // changes for deployments that have not turned it on.
  makeOpenAiLike({ id: 'zai-glm-voice', label: zaiCfg.label || 'Z.ai open voice (GLM)', base: zaiCfg.base, key: zaiCfg.key, model: zaiCfg.model, format: zaiCfg.format || 'mp3', voices: zaiCfg.voices || ['default'], sampleRate: t.sampleRate, commercialUseAllowed: true }),
  edge,
];

// Extra open-source engines (Qwen3-TTS, Chatterbox, Pocket TTS ... behind an OpenAI-style server), each its own choice in the Engine list.
const poolEngines: TtsEngine[] = t.pool.map((p) => ({ ...makeOpenAiLike({ id: p.id, label: p.label, base: p.base, key: p.key, model: p.model, format: p.format, voices: p.voices, discoverVoices: p.voices.length === 0, sampleRate: p.sampleRate, commercialUseAllowed: true }), concurrency: p.concurrency }));
const zaiEngine = ALL.find((e) => e.id === 'zai-glm-voice') as TtsEngine;
const kokoroEngine = ALL[0];
const poolMembers: PoolMember[] = [
  { id: 'kokoro', label: 'Kokoro', engine: kokoroEngine, female: 'af_heart', male: 'am_michael' },
  // The Z.ai GLM voice joins the Auto rotation beside Kokoro and the other open engines.
  ...(zaiEngine.available() ? [{ id: 'zai', label: 'Z.ai GLM', engine: zaiEngine, female: zaiCfg.female || zaiCfg.voices?.[0] || 'default', male: zaiCfg.male || zaiCfg.female || zaiCfg.voices?.[0] || 'default' }] : []),
  ...t.pool.map((p, i) => ({ id: p.id, label: p.label, engine: poolEngines[i], female: p.female || p.voices[0] || '', male: p.male || p.voices[1] || p.voices[0] || '' })),
].filter((m) => m.female);
/** "Auto" only appears when there are at least two engines to choose between. */
export const autoEngine = makePoolEngine(poolMembers);
ALL.push(...poolEngines);
if (t.autoEnabled && poolMembers.filter((m) => m.engine.available()).length >= 2) ALL.push(autoEngine);

export function enginesFor(userId: string): TtsEngine[] {
  return ALL.filter((e) => e.available() && (e.id !== 'edge' || config.tts.edgeUsers.has(userId)));
}
export function engineFor(id: string, userId: string): TtsEngine | null {
  return enginesFor(userId).find((e) => e.id === id) ?? null;
}
