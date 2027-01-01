import { createAppAuthClient, geminiConsentHeader } from "@wells/auth";
import { forceSignOut, getAuthBearerToken, resolveApiBaseUrl, resolveAuthBaseUrl } from "../../../packages/shared/src/authClient";
import { mirrorBearerToken, clearMirroredToken, nativeBearerToken } from "./native/nativeAuth";
import { isNativeShell } from "./native/capacitor";

const DEFAULT_WELLSGEM_WORKER_URL = "https://tapestry-api.buildingsaasapps.workers.dev";
// Spike only: the native shell talks to a preview Worker that trusts https://localhost
// (deployed with SPIKE_TRUST_LOCALHOST=1; see docs/android-spike-wellgems/AUTH-MAP.md).
// The production Worker allowlist is unchanged; the web build keeps the production default.
const SPIKE_PREVIEW_WORKER_URL = "https://tapestry-api-spike.buildingsaasapps.workers.dev";
const SHELL_WORKER_URL = (import.meta as any).env?.VITE_SPIKE_WORKER_URL || SPIKE_PREVIEW_WORKER_URL;
const DEFAULT_WELLSGEM_AUTH_URL = "https://tapestry-api.buildingsaasapps.workers.dev";

export const API_BASE_URL: string = resolveApiBaseUrl(
  (import.meta as any).env?.VITE_API_URL || (isNativeShell() ? SHELL_WORKER_URL : undefined),
  DEFAULT_WELLSGEM_WORKER_URL
);

export const authClient = createAppAuthClient(
  resolveAuthBaseUrl((import.meta as any).env?.VITE_AUTH_URL, DEFAULT_WELLSGEM_AUTH_URL)
);


/** Signed-in user id, whichever shape this Better Auth version returns ({user} beside {session}, or nested). */
export async function sessionUserId(): Promise<string | null> {
  try {
    const result: any = await authClient.getSession();
    const data = result?.data ?? result;
    return data?.user?.id ?? data?.session?.user?.id ?? null;
  } catch { return null; }
}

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
  if (!headers.has("X-AI-Gemini-Consent")) {
    headers.set("X-AI-Gemini-Consent", geminiConsentHeader("tapestry", await sessionUserId()));
  }
  if (!headers.has("Authorization")) {
    const token = nativeBearerToken() ?? await getAuthBearerToken(authClient);
    if (token) {
      headers.set("Authorization", `Bearer ${token}`);
      // Bearer mirror (Android spike): copy the token this call just used into the
      // Keystore-backed store, so the shell survives WebView storage loss and the token
      // never depends on backup-exposed storage alone. No-op on the plain web build.
      // Mapping details: docs/android-spike-wellgems/AUTH-MAP.md section 2.
      void mirrorBearerToken(token);
    }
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
  if (!headers.has("X-AI-Gemini-Consent")) {
    headers.set("X-AI-Gemini-Consent", geminiConsentHeader("tapestry", await sessionUserId()));
  }
  if (!headers.has("Authorization")) {
    const token = nativeBearerToken() ?? await getAuthBearerToken(authClient);
    if (token) {
      headers.set("Authorization", `Bearer ${token}`);
      // Bearer mirror (Android spike): copy the token this call just used into the
      // Keystore-backed store, so the shell survives WebView storage loss and the token
      // never depends on backup-exposed storage alone. No-op on the plain web build.
      // Mapping details: docs/android-spike-wellgems/AUTH-MAP.md section 2.
      void mirrorBearerToken(token);
    }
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

let lastGoodSession: any = null;
export async function currentSession(): Promise<any> {
  try {
    const result: any = await authClient.getSession();
    if (result?.data?.session) { lastGoodSession = result.data; return result.data; }
    // Transient empty/error reads keep the persisted sign-in; only sign-out clears it.
    if (lastGoodSession && (result?.error || !result?.data)) return lastGoodSession;
    return result?.data ?? { session: null, user: null };
  } catch {
    return lastGoodSession ?? { session: null, user: null };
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
  lastGoodSession = null;
  // Drop the Keystore-backed mirror copy first (no-op on the plain web build), then the
  // shared forceSignOut clears localStorage/session. See docs/android-spike-wellgems/AUTH-MAP.md.
  await clearMirroredToken();
  await forceSignOut(authClient, "tapestry");
}

export const wellsgemApi = {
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

  /**
   * Compatibility preview helper. Long-form WellGems playback uses
   * /v1/tapestry/narrate; short previews share the Oracle voice registry.
   */
  narrateText: (params: { text: string; provider?: string; voice?: string }) =>
    apiDownload("/v1/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: params.text, provider: params.provider || "kokoro", voice: params.voice || "" }),
    }),
};

export const api = wellsgemApi;
