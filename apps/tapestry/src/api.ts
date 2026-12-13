import { buildAuthClient, forceSignOut, resolveApiBaseUrl } from "../../../packages/shared/src/authClient";

// Production fallback prevents 404s when VITE_API_URL is omitted in Cloudflare Pages build settings
const DEFAULT_TAPESTRY_WORKER_URL = "https://tapestry-api.buildingsaasapps.workers.dev/";

export const API_BASE_URL = resolveApiBaseUrl(
  (import.meta as any).env?.VITE_API_URL,
  DEFAULT_TAPESTRY_WORKER_URL
);

export const authClient = buildAuthClient(API_BASE_URL);

export async function signOutUser() {
  await forceSignOut(authClient, "tapestry");
}

async function apiFetch<T = any>(path: string, init: RequestInit = {}): Promise<T> {
  const url = `${API_BASE_URL}${path.startsWith("/") ? path : `/${path}`}`;
  const headers = new Headers(init.headers || {});
  if (!headers.has("Content-Type") && init.body && typeof init.body === "string") {
    headers.set("Content-Type", "application/json");
  }
  headers.set("X-App-Source", "tapestry");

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

export const tapestryApi = {
  // Profile (D1)
  getProfile: () => apiFetch("/api/profile"),
  updateProfile: (payload: {
    display_name?: string;
    preferred_voice?: string;
    narration_speed?: number;
    bible_translation?: string;
    preferences?: Record<string, unknown>;
  }) =>
    apiFetch("/api/profile", {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),

  // Scripture Passage & User Highlights/Notes (D1)
  getScripturePassage: (book: string, chapter: number, translation = "WEB") =>
    apiFetch(
      `/api/scripture/passage?book=${encodeURIComponent(book)}&chapter=${encodeURIComponent(
        String(chapter)
      )}&translation=${encodeURIComponent(translation)}`
    ),

  getScriptureEntries: (book?: string, chapter?: number) => {
    const params = new URLSearchParams();
    if (book) params.set("book", book);
    if (chapter !== undefined) params.set("chapter", String(chapter));
    const qs = params.toString();
    return apiFetch(`/api/scripture${qs ? `?${qs}` : ""}`);
  },

  saveScriptureEntry: (entry: {
    id?: string;
    book: string;
    chapter: number;
    verse_start: number;
    verse_end?: number;
    translation?: string;
    verse_text: string;
    note?: string;
    highlight_color?: string;
    tags?: string[];
  }) =>
    apiFetch("/api/scripture", {
      method: "POST",
      body: JSON.stringify(entry),
    }),

  deleteScriptureEntry: (id: string) =>
    apiFetch(`/api/scripture/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),

  // Bookmarks / Reader (D1)
  getBookmarks: () => apiFetch("/api/bookmarks"),
  saveBookmark: (bookmark: {
    url: string;
    title: string;
    excerpt?: string;
    content_html?: string;
    content_text?: string;
    site_name?: string;
    author?: string;
    cover_image_url?: string;
    tags?: string[];
  }) =>
    apiFetch("/api/bookmarks", {
      method: "POST",
      body: JSON.stringify(bookmark),
    }),

  updateBookmark: (
    id: string,
    updates: { is_archived?: boolean; is_favorite?: boolean; audio_r2_key?: string }
  ) =>
    apiFetch(`/api/bookmarks/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(updates),
    }),

  deleteBookmark: (id: string) =>
    apiFetch(`/api/bookmarks/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),

  // Natural Narration via Kokoro TTS + R2
  narrateText: async (params: {
    text: string;
    title?: string;
    voice?: string;
    speed?: number;
    sourceType?: "article" | "scripture" | "note";
    sourceId?: string;
    saveToLibrary?: boolean;
  }) => {
    const res = await apiFetch<{
      ok: boolean;
      cached: boolean;
      r2Key: string;
      audioUrl: string;
      voice: string;
      speed: number;
      sizeBytes: number;
    }>("/api/tts/narrate", {
      method: "POST",
      body: JSON.stringify(params),
    });

    const resolvedAudioUrl = res.audioUrl.startsWith("http")
      ? res.audioUrl
      : `${API_BASE_URL}${res.audioUrl.startsWith("/") ? "" : "/"}${res.audioUrl}`;

    return {
      ...res,
      audioUrl: resolvedAudioUrl,
    };
  },
};
