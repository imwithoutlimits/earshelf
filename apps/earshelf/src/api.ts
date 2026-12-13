import { buildAuthClient, forceSignOut, getAuthBearerToken, resolveApiBaseUrl, resolveAuthBaseUrl } from "../../../packages/shared/src/authClient";
import type { TtsProvider } from "../../../packages/shared/src/useNaturalNarration";

const DEFAULT_EARSHELF_WORKER_URL = "https://earshelf-api-tapestry.duckdns.org";
const DEFAULT_EARSHELF_AUTH_URL = "https://earshelf-api.buildingsaasapps.workers.dev";

export const API_BASE_URL = resolveApiBaseUrl(
  (import.meta as any).env?.VITE_API_URL,
  DEFAULT_EARSHELF_WORKER_URL
);

export const authClient: any = (() => {
  try {
    return buildAuthClient(resolveAuthBaseUrl((import.meta as any).env?.VITE_AUTH_URL, DEFAULT_EARSHELF_AUTH_URL));
  } catch {
    return {
      getSession: async () => ({ data: null, error: null }),
      signOut: async () => ({ data: null, error: null }),
      updateUser: async () => ({ data: null, error: null }),
    };
  }
})();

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

/** Returns the current Better Auth session for sync/push feature gates. */
export async function currentSession() {
  try {
    const result = await authClient.getSession();
    return result?.data ?? (result as any)?.session ?? null;
  } catch {
    return null;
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

export const planStoreClient = {
  get: (path = "/api/profile") => apiGet(path),
  post: (path: string, body?: unknown) => apiPost(path, body),
  put: (path: string, body?: unknown) => apiPut(path, body),
  checkout: (payload: Record<string, any> = {}) => apiPost("/api/billing/checkout", payload),
  portal: (payload: Record<string, any> = {}) => apiPost("/api/billing/portal", payload),
};

export async function signOutUser() {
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

  getVoices: (provider = "kokoro") => apiGet(`/v1/voices?provider=${encodeURIComponent(provider)}`),

  narrateText: async (params: {
    text: string;
    provider?: TtsProvider;
    title?: string;
    voice?: string;
    speed?: number;
    sourceType?: "article" | "scripture" | "note" | "upload";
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
      saveToLibrary: params.saveToLibrary ?? true,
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

export const api = earshelfApi;
