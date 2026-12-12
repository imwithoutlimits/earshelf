/**
 * Tapestry — split auth URL vs product API URL.
 *
 * VITE_AUTH_URL  → Better Auth Worker
 * VITE_API_URL   → Tapestry product API (Cloudflare Worker)
 */
import { createAppAuthClient, makeApi, getSession, isSignedIn } from "@wells/auth";
import { reportError } from "./monitor";

const API_URL = (import.meta.env.VITE_API_URL ?? "").replace(/\/$/, "");

const AUTH_URL = (
  import.meta.env.VITE_AUTH_URL ??
  import.meta.env.VITE_API_URL ??
  "https://tapestry-api.buildingsaasapps.workers.dev"
).replace(/\/$/, "");

export const authClient = createAppAuthClient(AUTH_URL);

export const api = makeApi({
  auth: authClient,
  apiUrl: API_URL,
  appName: "tapestry",
  onServerError: (p, s) => reportError(new Error(`${p} ${s}`), "api"),
});

export { ApiError, getSession, isSignedIn } from "@wells/auth";

export async function currentSession() {
  return getSession(authClient);
}

/** Public Scripture endpoints intentionally do not require an account. */
export async function publicApiGet<T>(path: string): Promise<T> {
  if (!API_URL) throw new Error("The Tapestry API is not configured.");
  const response = await fetch(`${API_URL}${path}`, { credentials: "omit" });
  if (!response.ok) throw new Error(`Scripture request failed (${response.status}).`);
  return response.json() as Promise<T>;
}

/** Authenticated R2 upload/download helpers. */
export async function apiUpload(path: string, file: File): Promise<void> {
  const token = await api.accessToken();
  if (!token) throw new Error("Sign in to upload a profile photo.");
  const form = new FormData();
  form.set("file", file);
  const response = await fetch(`${API_URL}${path}`, {
    method: "POST",
    credentials: "include",
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { message?: string };
    throw new Error(body.message ?? `Upload failed (${response.status}).`);
  }
}

export async function apiDownload(path: string): Promise<Blob> {
  const token = await api.accessToken();
  if (!token) throw new Error("Sign in to access your profile photo.");
  const response = await fetch(`${API_URL}${path}`, {
    credentials: "include",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw new Error(`Download failed (${response.status}).`);
  return response.blob();
}


/** Adapter for the shared plan-store's legacy read interface; all data still comes from Better Auth and D1. */
export const planStoreClient = {
  auth: {
    async getSession() {
      const { session } = await currentSession();
      return { data: { session: session ? { user: { id: session.user.id } } : null } };
    },
    onAuthStateChange(callback: (event: string, session: { user: { id: string } } | null) => void) {
      let last = '';
      const timer = window.setInterval(() => {
        void currentSession().then(({ session }) => {
          const next = session?.user.id ?? '';
          if (next !== last) { last = next; callback('SESSION_CHANGED', session ? { user: { id: next } } : null); }
        });
      }, 30_000);
      return { data: { subscription: { unsubscribe: () => window.clearInterval(timer) } } };
    },
  },
  from(table: string) {
    let selected = '';
    return {
      select(columns: string) { selected = columns; return this; },
      eq(_column: string, _value: unknown) { return this; },
      async maybeSingle() {
        if (!selected) return { data: null, error: null };
        try {
          if (table === 'entitlements') {
            const value = await api.apiGet<{ plan: string; active: boolean; expires_at: string | null }>('/v1/entitlements');
            return { data: { plan: value.plan, active: value.active, expires_at: value.expires_at }, error: null };
          }
          if (table === 'trials') {
            const value = await api.apiGet<{ trial: { plan: string; started_at: string; ends_at: string } | null }>('/v1/trials');
            return { data: value.trial, error: null };
          }
          return { data: null, error: null };
        } catch (error) { return { data: null, error }; }
      },
    };
  },
  async rpc(name: string, args?: Record<string, unknown>) {
    if (name !== 'start_trial') return { data: null, error: new Error(`Unsupported API operation: ${name}`) };
    try { return { data: await api.apiPost('/v1/trials/start', { product: args?.p_product ?? 'tapestry' }), error: null }; }
    catch (error) { return { data: null, error }; }
  },
};
