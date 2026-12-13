import { buildAuthClient, forceSignOut, resolveApiBaseUrl } from "../../../packages/shared/src/authClient";
import type { TtsProvider } from "../../../packages/shared/src/useNaturalNarration";

const DEFAULT_EARSHELF_WORKER_URL = "https://earshelf-api.workers.dev";

export const API_BASE_URL = resolveApiBaseUrl(
  (import.meta as any).env?.VITE_API_URL,
  DEFAULT_EARSHELF_WORKER_URL
);

export const authClient = buildAuthClient(API_BASE_URL);

export async function signOutUser() {
  await forceSignOut(authClient, "earshelf");
}

async function apiFetch<T = any>(path: string, init: RequestInit = {}): Promise<T> {
  const url = `${API_BASE_URL}${path.startsWith("/") ? path : `/${path}`}`;
  const headers = new Headers(init.headers || {});
  if (!headers.has("Content-Type") && init.body && typeof init.body === "string") {
    headers.set("Content-Type", "application/json");
  }
  headers.set("X-App-Source", "earshelf");

  const res = await fetch(url, {
    ...init,
    headers,
    credentials: "include",
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Request failed (${res.status}) for ${path}`);
  }
  return data as T;
}

export const earshelfApi = {
  getProfile: () => apiFetch("/api/profile"),
  updateProfile: (payload: {
    display_name?: string;
    preferred_voice?: string;
    narration_speed?: number;
    preferences?: Record<string, unknown>;
  }) =>
    apiFetch("/api/profile", {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),

  getAudioLibrary: () => apiFetch("/api/audio"),
  deleteAudioItem: (id: string) =>
    apiFetch(`/api/audio/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),

  getVoices: () => apiFetch("/api/tts/voices"),

  narrateText: async (params: {
    text: string;
    provider?: TtsProvider; // "kokoro" OR "deepgram"
    title?: string;
    voice?: string;
    speed?: number;
    sourceType?: "article" | "scripture" | "note" | "upload";
    sourceId?: string;
    saveToLibrary?: boolean;
  }) => {
    const res = await apiFetch<{
      ok: boolean;
      cached: boolean;
      provider: TtsProvider;
      r2Key: string;
      audioUrl: string;
      voice: string;
      speed: number;
      sizeBytes: number;
    }>("/api/tts/narrate", {
      method: "POST",
      body: JSON.stringify({
        ...params,
        provider: params.provider || "kokoro",
        saveToLibrary: params.saveToLibrary ?? true,
      }),
    });

    const resolvedAudioUrl = res.audioUrl.startsWith("http")
      ? res.audioUrl
      : `${API_BASE_URL}${res.audioUrl.startsWith("/") ? "" : "/"}${res.audioUrl}`;

    return {
      ...res,
      audioUrl: resolvedAudioUrl,
    };
  },

  getPrivateFeedUrl: (userId: string) => `${API_BASE_URL}/api/feed/${encodeURIComponent(userId)}.xml`,
};
