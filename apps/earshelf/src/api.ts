/**
 * Earshelf — split auth URL vs product API URL.
 *
 * VITE_AUTH_URL  → Better Auth Worker (Google / email / session)
 * VITE_API_URL   → product API (Coolify today, Worker /v1 later)
 */
import { createAppAuthClient, makeApi, getSession, isSignedIn } from "@wells/auth";
import { reportError } from "./monitor";

/** Product API (Coolify or Worker). Do not use this for auth. */
const API_URL = (import.meta.env.VITE_API_URL ?? "").replace(/\/$/, "");

/**
 * Auth Worker only.
 * Must be the Cloudflare Worker that runs Better Auth, e.g.
 * https://earshelf-api.buildingsaasapps.workers.dev
 */
const AUTH_URL = (
  import.meta.env.VITE_AUTH_URL ??
  import.meta.env.VITE_API_URL ??
  "https://earshelf-api.buildingsaasapps.workers.dev"
).replace(/\/$/, "");

export const authClient = createAppAuthClient(AUTH_URL);

const api = makeApi({
  auth: authClient,
  apiUrl: API_URL,
  appName: "earshelf",
  onServerError: (path, status) =>
    reportError(new Error(`${path} returned ${status}`), "api", { status }),
});

export const { apiUrl, accessToken, apiGet, apiPost, apiPut, apiBlob } = api;

/** Download a private R2 object through the authenticated product Worker. */
export async function apiDownload(path: string): Promise<Blob> {
  const token = await accessToken();
  if (!token) throw new Error("Sign in to download files.");
  const response = await fetch(`${API_URL}${path}`, {
    method: "GET", credentials: "include",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) {
    const result = await response.json().catch(() => ({})) as { message?: string };
    throw new Error(result.message ?? `Download failed (${response.status}).`);
  }
  return response.blob();
}

/** Upload a binary file directly to the authenticated product Worker/R2 bucket. */
export async function apiUpload(path: string, file: Blob): Promise<{ path: string }> {
  const token = await accessToken();
  if (!token) throw new Error('Sign in to upload files.');
  const response = await fetch(`${API_URL}${path}`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': file.type || 'application/octet-stream',
    },
    body: file,
  });
  if (!response.ok) {
    const result = await response.json().catch(() => ({})) as { message?: string };
    throw new Error(result.message ?? `Upload failed (${response.status}).`);
  }
  return response.json() as Promise<{ path: string }>;
}
export { ApiError, getSession, isSignedIn } from "@wells/auth";

export async function currentSession() {
  return getSession(authClient);
}

/** Transitional shim — session only. Data/storage must use apiGet/apiPost. */
// Temporary source-compatibility surface for modules not yet migrated to the
// product API. Keep it permissive so legacy query chains do not poison the
// application type graph; all new code must use apiGet/apiPost/apiPut/apiUpload/apiDownload.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const supabase: any = {
  auth: {
    async getSession() {
      const s = await getSession(authClient);
      return {
        data: {
          session: s.session
            ? { access_token: s.token ?? "", user: s.session.user }
            : null,
        },
      };
    },
    async signOut() {
      await authClient.signOut();
    },
    async updateUser() {
      throw new Error("[auth] Use POST /v1/profile on the product API.");
    },
  },
  from(table: string) {
    throw new Error(`[data] supabase.from('${table}') removed. Use apiGet/apiPost.`);
  },
  storage: {
    from() {
      throw new Error("[storage] Direct storage removed. Use product API file routes.");
    },
  },
  rpc(fn: string) {
    throw new Error(`[data] RPC '${fn}' must be a Worker/product API route.`);
  },
};
