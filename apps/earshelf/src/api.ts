import { createAppAuthClient, geminiConsentHeader } from "@wells/auth";
import { forceSignOut, getAuthBearerToken, resolveApiBaseUrl, resolveAuthBaseUrl } from "../../../packages/shared/src/authClient";
import { mirrorBearerToken, clearMirroredToken, nativeBearerToken } from "./native/nativeAuth";
import { isNativeShell } from "./native/capacitor";

// Spike only: native shell talks to preview Worker trusting https://localhost.
// Production Worker allowlist unchanged. Web build keeps production default.
const SPIKE_PREVIEW_WORKER_URL = "https://earshelf-api-spike.buildingsaasapps.workers.dev";
const DEFAULT_EARSHELF_WORKER_URL = isNativeShell() ? SPIKE_PREVIEW_WORKER_URL : "https://earshelf-api.buildingsaasapps.workers.dev";
const DEFAULT_EARSHELF_AUTH_URL = DEFAULT_EARSHELF_WORKER_URL;

export const API_BASE_URL = resolveApiBaseUrl(
  (import.meta as any).env?.VITE_API_URL || (isNativeShell() ? DEFAULT_EARSHELF_WORKER_URL : undefined),
  DEFAULT_EARSHELF_WORKER_URL
);

export const authClient = createAppAuthClient(
  resolveAuthBaseUrl((import.meta as any).env?.VITE_AUTH_URL, DEFAULT_EARSHELF_AUTH_URL)
);


/** Return the live Better Auth session in the same shape used by Tapestry.
 * Kept as a compatibility export for activity sync and other legacy callers.
 */
export async function currentSession(): Promise<any> {
  try {
    const result = await authClient.getSession();
    return result?.data ?? { session: null, user: null };
  } catch {
    return { session: null, user: null };
  }
}

async function sessionUserId(): Promise<string | null> {
  try {
    const data = await currentSession();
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
    headers.set("X-App-Source", "earshelf");
  }
  if (!headers.has("X-AI-Gemini-Consent")) {
    headers.set("X-AI-Gemini-Consent", geminiConsentHeader("earshelf", await sessionUserId()));
  }
  if (!headers.has("Authorization")) {
    const token = nativeBearerToken() ?? await getAuthBearerToken(authClient);
    if (token) {
      headers.set("Authorization", `Bearer ${token}`);
      // Bearer mirror (spike work item 4): copy the token this call just used into the
      // Keystore-backed store, so the shell survives WebView storage loss and the token
      // never depends on backup-excluded storage alone. No-op on the plain web build.
      // Mapping details: docs/android-spike/AUTH-MAP.md section 2.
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

export async function apiGet<T = any>(path: string, init: Record<string, any> = {}): Promise<T> {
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
    headers.set("X-App-Source", "earshelf");
  }
  if (!headers.has("X-AI-Gemini-Consent")) {
    headers.set("X-AI-Gemini-Consent", geminiConsentHeader("earshelf", await sessionUserId()));
  }
  if (!headers.has("Authorization")) {
    const token = nativeBearerToken() ?? await getAuthBearerToken(authClient);
    if (token) {
      headers.set("Authorization", `Bearer ${token}`);
      // Bearer mirror, download path: downloads run outside rawApiFetch and still see
      // the freshest token, so they mirror it too. No-op on the plain web build.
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

export const planStoreClient = {
  get: (path = "/api/profile") => apiGet(path),
  post: (path: string, body?: unknown) => apiPost(path, body),
  put: (path: string, body?: unknown) => apiPut(path, body),
  checkout: (payload: Record<string, any> = {}) => apiPost("/api/billing/checkout", payload),
  portal: (payload: Record<string, any> = {}) => apiPost("/api/billing/portal", payload),
};

export async function signOutUser() {
  // Drop the Keystore-backed mirror copy first (no-op on the plain web build), then the
  // shared forceSignOut clears localStorage/session. See docs/android-spike/AUTH-MAP.md.
  await clearMirroredToken();
  await forceSignOut(authClient, "earshelf");
}

export const earshelfApi = {
  getProfile: () => apiGet("/api/profile"),
  updateProfile: (payload: {
    display_name?: string;
    preferred_voice?: string;
    narration_speed?: number;
    preferences?: Record<string, unknown>;
  }) => apiPost("/api/profile", payload),

  getAudioLibrary: () => apiGet("/api/audio"),
  deleteAudioItem: (id: string) =>
    rawApiFetch(`/api/audio/${encodeURIComponent(id)}`, { method: "DELETE" }),

  /** Voice discovery is served by the same provider registry as streaming TTS. */
  getVoices: (provider = "kokoro") => apiGet(`/v1/voices?provider=${encodeURIComponent(provider)}`),

  /**
   * Legacy convenience alias retained for callers: this is a preview only,
   * returned as audio bytes from the canonical Oracle endpoint. Long-form
   * listening and exports use /v1/chunks and /v1/export/audio.
   */
  narrateText: (params: { text: string; provider?: string; voice?: string }) =>
    apiDownload("/v1/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: params.text, provider: params.provider || "kokoro", voice: params.voice || "" }),
    }),

  getPrivateFeedUrl: (userId: string) => `${API_BASE_URL}/api/feed/${encodeURIComponent(userId)}.xml`,
};

export const api = earshelfApi;
