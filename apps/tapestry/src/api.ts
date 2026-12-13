import { buildAuthClient, forceSignOut, getAuthBearerToken, resolveApiBaseUrl, resolveAuthBaseUrl } from "../../../packages/shared/src/authClient";
import type { TtsProvider } from "../../../packages/shared/src/useNaturalNarration";

const DEFAULT_TAPESTRY_WORKER_URL = "https://earshelf-api-tapestry.duckdns.org";
const DEFAULT_TAPESTRY_AUTH_URL = "https://tapestry-api.buildingsaasapps.workers.dev";

export const API_BASE_URL: string = resolveApiBaseUrl(
  (import.meta as any).env?.VITE_API_URL,
  DEFAULT_TAPESTRY_WORKER_URL
);

export const authClient: any = (() => {
  try {
    return buildAuthClient(resolveAuthBaseUrl((import.meta as any).env?.VITE_AUTH_URL, DEFAULT_TAPESTRY_AUTH_URL));
  } catch {
    return {
      getSession: async () => ({ data: null, error: null }),
      signOut: async () => ({ data: null, error: null }),
      updateUser: async () => ({ data: null, error: null }),
    };
  }
})();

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

async function rawApiFetch<T = any>(path: string, init: Record<string, any> = {}): Promise<T> {
  const url = apiUrl(path);
  const headers = new Headers(init.headers || {});
  const isFormData = typeof FormData !== "undefined" && init.body instanceof FormData;

  if (!isFormData && !headers.has("Content-Type") && init.body && typeof init.body === "string") {
    headers.set("Content-Type", "application/json");
  }
  if (!headers.has("X-App-Source")) {
    headers.set("X-App-Source", "tapestry");
  }
  if (!headers.has("Authorization")) {
    const token = await getAuthBearerToken(authClient);
    if (token) headers.set("Authorization", `Bearer ${token}`);
  }

  const res = await fetch(url, {
    ...(init as RequestInit),
    headers,
    credentials: "include",
  });

  const contentType = res.headers.get("content-type") || "";
  const data = contentType.includes("application/json")
    ? await res.json().catch(() => ({}))
    : await res.text().catch(() => "");

  if (!res.ok) {
    const msg =
      (data && typeof data === "object" && ((data as any).error || (data as any).message)) ||
      (typeof data === "string" && data) ||
      `Request failed (${res.status}) for ${path}`;
    const errCode = (data && typeof data === "object" && (data as any).code) || undefined;
    throw new ApiError(msg, res.status, data, errCode);
  }

  return data as T;
}

export async function apiGet<T = any>(path: string, init: Record<string, any> = {}): Promise<T> {
  return rawApiFetch<T>(path, { ...init, method: "GET" });
}

export async function publicApiGet<T = any>(path: string, init: Record<string, any> = {}): Promise<T> {
  return rawApiFetch<T>(path, { ...init, method: "GET" });
}

export async function apiPost<T = any>(
  path: string,
  body?: unknown,
  init: Record<string, any> = {}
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
  init: Record<string, any> = {}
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

export async function apiPatch<T = any>(
  path: string,
  body?: unknown,
  init: Record<string, any> = {}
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
    method: "PATCH",
    body: serialized,
  });
}

export async function apiDelete<T = any>(path: string, init: Record<string, any> = {}): Promise<T> {
  return rawApiFetch<T>(path, { ...init, method: "DELETE" });
}

export async function apiUpload<T = any>(
  path: string,
  formDataOrFile: FormData | Blob | File,
  fieldName = "file",
  init: Record<string, any> = {}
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

export async function apiDownload(path: string, init: Record<string, any> = {}): Promise<Blob> {
  const url = apiUrl(path);
  const headers = new Headers(init.headers || {});
  if (!headers.has("X-App-Source")) {
    headers.set("X-App-Source", "tapestry");
  }
  if (!headers.has("Authorization")) {
    const token = await getAuthBearerToken(authClient);
    if (token) headers.set("Authorization", `Bearer ${token}`);
  }

  const res = await fetch(url, {
    ...(init as RequestInit),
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

export async function apiBlob(path: string, init: Record<string, any> = {}): Promise<Blob> {
  return apiDownload(path, init);
}

export async function currentSession(): Promise<any> {
  try {
    if (authClient && typeof authClient.getSession === "function") {
      const res = await authClient.getSession();
      if (res && typeof res === "object" && "data" in res) {
        return (res as any).data ?? null;
      }
      return res ?? null;
    }
    const res = await apiGet<{ session?: any; user?: any; data?: any }>("/api/auth/get-session");
    return res?.data ?? res?.session ?? (res?.user ? { user: res.user } : null);
  } catch {
    return null;
  }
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
  API_BASE_URL,
  apiUrl: API_BASE_URL,
  apiGet,
  publicApiGet,
  apiPost,
  apiPut,
  apiPatch,
  apiDelete,
  apiUpload,
  apiDownload,
  apiBlob,
  currentSession,
  signOutUser,

  getProfile: () => apiGet<any>("/api/profile"),
  updateProfile: (payload: {
    display_name?: string;
    preferred_voice?: string;
    narration_speed?: number;
    bible_translation?: string;
    preferences?: Record<string, unknown>;
  }) => apiPut<any>("/api/profile", payload),

  getScripturePassage: (book: string, chapter: number, translation = "WEB") =>
    apiGet<any>(
      `/api/scripture/passage?book=${encodeURIComponent(book)}&chapter=${encodeURIComponent(
        String(chapter)
      )}&translation=${encodeURIComponent(translation)}`
    ),

  getScriptureEntries: (book?: string, chapter?: number) => {
    const params = new URLSearchParams();
    if (book) params.set("book", book);
    if (chapter !== undefined) params.set("chapter", String(chapter));
    const qs = params.toString();
    return apiGet<any>(`/api/scripture${qs ? `?${qs}` : ""}`);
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
  }) => apiPost<any>("/api/scripture", entry),

  deleteScriptureEntry: (id: string) =>
    apiDelete<any>(`/api/scripture/${encodeURIComponent(id)}`),

  getBookmarks: () => apiGet<any>("/api/bookmarks"),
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
  }) => apiPost<any>("/api/bookmarks", bookmark),

  updateBookmark: (
    id: string,
    updates: { is_archived?: boolean; is_favorite?: boolean; audio_r2_key?: string }
  ) => apiPatch<any>(`/api/bookmarks/${encodeURIComponent(id)}`, updates),

  deleteBookmark: (id: string) =>
    apiDelete<any>(`/api/bookmarks/${encodeURIComponent(id)}`),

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
