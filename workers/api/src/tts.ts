import { Env } from "./auth";

export type TtsProvider = "kokoro" | "deepgram";

export interface NarrationRequest {
  text: string;
  provider?: TtsProvider; // Explicit choice: "kokoro" OR "deepgram" (no silent fallback)
  voice?: string;
  speed?: number;
  format?: "mp3" | "wav" | "opus";
  userId?: string;
  title?: string;
  sourceType?: "article" | "scripture" | "note" | "upload";
  sourceId?: string;
  saveToLibrary?: boolean;
}

/**
 * Strips HTML tags, markdown artifacts, and normalizes whitespace for natural TTS speech.
 */
export function sanitizeTextForSpeech(raw: string): string {
  return raw
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, " and ")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[#*_`~>]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function computeAudioCacheKey(
  provider: TtsProvider,
  text: string,
  voice: string,
  speed: number,
  format: string
): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(`${provider}::${voice}::${speed.toFixed(2)}::${format}::${text}`);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  const hex = hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
  return `tts-cache/${provider}/${voice}/${hex}.${format}`;
}

/**
 * Generates natural narration using the explicitly chosen provider ("kokoro" OR "deepgram")
 * hosted on Coolify. Does NOT silently fall back to the other engine.
 */
export async function generateNaturalNarration(env: Env, payload: NarrationRequest) {
  const cleanText = sanitizeTextForSpeech(payload.text || "");
  if (!cleanText) {
    throw new Error("No readable text provided for narration.");
  }

  // Respect explicit user/caller provider selection ("kokoro" or "deepgram")
  const provider: TtsProvider = payload.provider === "deepgram" ? "deepgram" : "kokoro";
  const voice =
    payload.voice || (provider === "deepgram" ? "aura-asteria-en" : "af_bella");
  const speed = Number(payload.speed) || 1.0;
  const format = payload.format || "mp3";

  const maxChars = 12000;
  const narrationText = cleanText.length > maxChars ? cleanText.slice(0, maxChars) : cleanText;

  const r2Key = await computeAudioCacheKey(provider, narrationText, voice, speed, format);
  const publicBase = (env.R2_PUBLIC_BASE_URL || "").trim().replace(/\/$/, "");
  const audioUrl = publicBase ? `${publicBase}/${r2Key}` : `/api/media/${r2Key}`;

  // 1. Check if already cached in R2 for this exact provider + voice + speed + text
  const existing = await env.MEDIA_BUCKET.head(r2Key);
  if (existing) {
    if (payload.saveToLibrary && payload.userId) {
      await upsertAudioLibraryRecord(env, {
        userId: payload.userId,
        title: payload.title || narrationText.slice(0, 60) + "...",
        voice: `${provider}:${voice}`,
        r2Key,
        audioUrl,
        sizeBytes: existing.size,
        sourceType: payload.sourceType || "article",
        sourceId: payload.sourceId,
      });
    }
    return {
      cached: true,
      provider,
      r2Key,
      audioUrl,
      voice,
      speed,
      sizeBytes: existing.size,
    };
  }

  let audioBuffer: ArrayBuffer;

  if (provider === "kokoro") {
    const kokoroBase = (env.KOKORO_URL || env.KOKORO_TTS_URL || "").trim().replace(/\/$/, "");
    if (!kokoroBase) {
      throw new Error("Kokoro was selected, but KOKORO_URL is not set on the Worker.");
    }

    const endpoint = kokoroBase.endsWith("/audio/speech")
      ? kokoroBase
      : `${kokoroBase}/v1/audio/speech`;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 25000);

    let ttsResponse: Response;
    try {
      ttsResponse = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "kokoro",
          input: narrationText,
          voice,
          speed,
          response_format: format,
        }),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeoutId);
    }

    if (!ttsResponse.ok) {
      const errText = await ttsResponse.text().catch(() => "Kokoro TTS error");
      throw new Error(`Kokoro TTS error (${ttsResponse.status}): ${errText}`);
    }

    audioBuffer = await ttsResponse.arrayBuffer();
  } else {
    // provider === "deepgram"
    const deepgramBase = (env.DEEPGRAM_URL || "").trim().replace(/\/$/, "");
    const dgEndpoint = deepgramBase
      ? deepgramBase.endsWith("/v1/speak")
        ? `${deepgramBase}?model=${encodeURIComponent(voice)}&encoding=mp3`
        : `${deepgramBase}/v1/speak?model=${encodeURIComponent(voice)}&encoding=mp3`
      : `https://api.deepgram.com/v1/speak?model=${encodeURIComponent(voice)}&encoding=mp3`;

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (env.DEEPGRAM_API_KEY) {
      headers.Authorization = `Token ${env.DEEPGRAM_API_KEY}`;
    }

    const dgResponse = await fetch(dgEndpoint, {
      method: "POST",
      headers,
      body: JSON.stringify({ text: narrationText }),
    });

    if (!dgResponse.ok) {
      const dgErr = await dgResponse.text().catch(() => "Deepgram TTS error");
      throw new Error(`Deepgram TTS error (${dgResponse.status}): ${dgErr}`);
    }

    audioBuffer = await dgResponse.arrayBuffer();
  }

  if (!audioBuffer || audioBuffer.byteLength < 128) {
    throw new Error(`${provider} returned an empty audio response.`);
  }

  const contentType =
    format === "wav" ? "audio/wav" : format === "opus" ? "audio/ogg" : "audio/mpeg";

  // 2. Cache in Cloudflare R2
  await env.MEDIA_BUCKET.put(r2Key, audioBuffer, {
    httpMetadata: {
      contentType,
      cacheControl: "public, max-age=31536000, immutable",
    },
    customMetadata: {
      provider,
      voice,
      speed: String(speed),
    },
  });

  // 3. Optionally save to D1 audio_items
  if (payload.saveToLibrary && payload.userId) {
    await upsertAudioLibraryRecord(env, {
      userId: payload.userId,
      title: payload.title || narrationText.slice(0, 60) + "...",
      voice: `${provider}:${voice}`,
      r2Key,
      audioUrl,
      sizeBytes: audioBuffer.byteLength,
      sourceType: payload.sourceType || "article",
      sourceId: payload.sourceId,
    });
  }

  return {
    cached: false,
    provider,
    r2Key,
    audioUrl,
    voice,
    speed,
    sizeBytes: audioBuffer.byteLength,
  };
}

async function upsertAudioLibraryRecord(
  env: Env,
  params: {
    userId: string;
    title: string;
    voice: string;
    r2Key: string;
    audioUrl: string;
    sizeBytes: number;
    sourceType: string;
    sourceId?: string;
  }
) {
  const id = crypto.randomUUID();
  const estDuration = Math.max(1, Math.round(params.sizeBytes / 16000));

  await env.APP_DB.prepare(
    `INSERT INTO audio_items (
      id, user_id, source_type, source_id, title, voice_id, r2_key, public_audio_url, duration_seconds, file_size_bytes, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ready')`
  )
    .bind(
      id,
      params.userId,
      params.sourceType,
      params.sourceId || null,
      params.title,
      params.voice,
      params.r2Key,
      params.audioUrl,
      estDuration,
      params.sizeBytes
    )
    .run();
}
