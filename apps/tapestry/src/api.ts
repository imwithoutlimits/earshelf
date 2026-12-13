import { buildAuthClient, forceSignOut, resolveApiBaseUrl } from "../../../packages/shared/src/authClient";
import type { TtsProvider } from "../../../packages/shared/src/useNaturalNarration";

const DEFAULT_TAPESTRY_WORKER_URL = "https://tapestry-api.workers.dev";

export const API_BASE_URL = resolveApiBaseUrl(
  (import.meta as any).env?.VITE_API_URL,
  DEFAULT_TAPESTRY_WORKER_URL
);

export const authClient: any = buildAuthClient(API_BASE_URL);

// Supabase is being retired in favor of Cloudflare D1/R2/Better Auth; kept null for legacy compatibility
export const supabase: any = null;

export class ApiError extends Error {
  status: number;
  code: string;
  data: any;

  constructor(message: string, status = 500, data: any = null, code?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code || (data && typeof data === "object" && data.code) || `HTTP_${status}`;
    this.data = data;
  }
}

export function apiUrl(path: string): string {
  return `${API_BASE_URL}${path.startsWith("/") ? path : `/${path}`}`;
}

export function getErrorMessage(err: unknown, fallback = "Unexpected error"): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === "string" && err.trim().length > 0) return err;
  if (err && typeof err === "object" && "message" in err && typeof (err as any).message === "string") {
    return (err as any).message;
  }
  return fallback;
}

async function rawApiFetch<T = any>(path: string, init: RequestInit = {}): Promise<T> {
  const url = apiUrl(path);
  const headers = new Headers(init.headers || {});
  const isFormData = typeof FormData !== "undefined" && init.body instanceof FormData;

  if (!isFormData && !headers.has("Content-Type") && init.body && typeof init.body === "string") {
    headers.set("Content-Type", "application/json");
  }
  if (!headers.has("X-App-Source")) {
    headers.set("X-App-Source", "tapestry");
  }

  const res = await fetch(url, {
    ...init,
    headers,
    credentials: "include",
  });

  const contentType = res.headers.get("content-type") || "";
  const data = contentType.includes("application/json")
    ? await res.json().catch(() => null)
    : await res.text().catch(() => null);

  if (!res.ok) {
    const msg =
      (data && typeof data === "object" && (data.error || data.message)) ||
      (typeof data === "string" && data) ||
      `Request failed (${res.status}) for ${path}`;
    const errCode = (data && typeof data === "object" && data.code) || undefined;
    throw new ApiError(msg, res.status, data, errCode);
  }

  return data as T;
}

export async function apiGet<T = any>(path: string, init: RequestInit = {}): Promise<T> {
  return rawApiFetch<T>(path, { ...init, method: "GET" });
}

export async function apiPost<T = any>(
  path: string,
  body?: unknown,
  init: RequestInit = {}
): Promise<T> {
  const serialized =
    body === undefined
      ? undefined
      : typeof FormData !== "undefined" && body instanceof FormData
      ? body
      : typeof body === "string"
      ? body
      : JSON.stringify(body);

  return rawApiFetch<T>(path, {
    ...init,
    method: "POST",
    body: serialized,
  });
}

export async function apiPut<T = any>(
  path: string,
  body?: unknown,
  init: RequestInit = {}
): Promise<T> {
  const serialized =
    body === undefined
      ? undefined
      : typeof FormData !== "undefined" && body instanceof FormData
      ? body
      : typeof body === "string"
      ? body
      : JSON.stringify(body);

  return rawApiFetch<T>(path, {
    ...init,
    method: "PUT",
    body: serialized,
  });
}

export async function apiUpload<T = any>(
  path: string,
  formDataOrFile: FormData | Blob | File,
  fieldName = "file",
  init: RequestInit = {}
): Promise<T> {
  let payload: FormData;
  if (typeof FormData !== "undefined" && formDataOrFile instanceof FormData) {
    payload = formDataOrFile;
  } else {
    payload = new FormData();
    const blobPart = formDataOrFile as Blob;
    const filename = (formDataOrFile as File).name || `upload-${Date.now()}`;
    payload.append(fieldName, blobPart, filename);
  }

  return rawApiFetch<T>(path, {
    ...init,
    method: "POST",
    body: payload,
  });
}

export async function apiDownload(path: string, init: RequestInit = {}): Promise<Blob> {
  const url = apiUrl(path);
  const headers = new Headers(init.headers || {});
  if (!headers.has("X-App-Source")) {
    headers.set("X-App-Source", "tapestry");
  }

  const res = await fetch(url, {
    ...init,
    method: init.method || "GET",
    headers,
    credentials: "include",
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => `Download failed (${res.status})`);
    throw new ApiError(errText || `Download failed (${res.status})`, res.status);
  }

  return res.blob();
}

export async function apiBlob(path: string, init: RequestInit = {}): Promise<Blob> {
  return apiDownload(path, init);
}

export const planStoreClient = {
  get: (path = "/api/profile") => apiGet(path),
  post: (path: string, body?: unknown) => apiPost(path, body),
  put: (path: string, body?: unknown) => apiPut(path, body),
  checkout: (payload: Record<string, any> = {}) => apiPost("/api/billing/checkout", payload),
  portal: (payload: Record<string, any> = {}) => apiPost("/api/billing/portal", payload),
};

export async function signOutUser() {
  await forceSignOut(authClient, "tapestry");
}

export const tapestryApi = {
  getProfile: () => apiGet("/api/profile"),
  updateProfile: (payload: {
    display_name?: string;
    preferred_voice?: string;
    narration_speed?: number;
    bible_translation?: string;
    preferences?: Record<string, unknown>;
  }) =>
    apiPut("/api/profile", payload),

  getScripturePassage: (book: string, chapter: number, translation = "WEB") =>
    apiGet(
      `/api/scripture/passage?book=${encodeURIComponent(book)}&chapter=${encodeURIComponent(
        String(chapter)
      )}&translation=${encodeURIComponent(translation)}`
    ),

  getScriptureEntries: (book?: string, chapter?: number) => {
    const params = new URLSearchParams();
    if (book) params.set("book", book);
    if (chapter !== undefined) params.set("chapter", String(chapter));
    const qs = params.toString();
    return apiGet(`/api/scripture${qs ? `?${qs}` : ""}`);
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
  }) => apiPost("/api/scripture", entry),

  deleteScriptureEntry: (id: string) =>
    rawApiFetch(`/api/scripture/${encodeURIComponent(id)}`, { method: "DELETE" }),

  getBookmarks: () => apiGet("/api/bookmarks"),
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
  }) => apiPost("/api/bookmarks", bookmark),

  updateBookmark: (
    id: string,
    updates: { is_archived?: boolean; is_favorite?: boolean; audio_r2_key?: string }
  ) => rawApiFetch(`/api/bookmarks/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(updates) }),

  deleteBookmark: (id: string) =>
    rawApiFetch(`/api/bookmarks/${encodeURIComponent(id)}`, { method: "DELETE" }),

  narrateText: async (params: {
    text: string;
    provider?: TtsProvider;
    title?: string;
    voice?: string;
    speed?: number;
    sourceType?: "article" | "scripture" | "note";
    sourceId?: string;
    saveToLibrary?: boolean;
  }) => {
    const res = await apiPost<{
      ok: boolean;
      cached: boolean;
      provider: TtsProvider;
      r2Key: string;
      audioUrl: string;
      voice: string;
      speed: number;
      sizeBytes: number;
    }>("/api/tts/narrate", {
      ...params,
      provider: params.provider || "kokoro",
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

export const api = tapestryApi;
