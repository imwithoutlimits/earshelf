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

/**
 * Dedicated compatibility adapter for the shared billing store.
 *
 * Keep this separate from `supabase` below: that shim is deliberately
 * session-only and throws for database/RPC operations. The billing store
 * needs these reads and the start_trial operation, all routed through the
 * authenticated EarShelf product API (Better Auth + D1).
 */
export const planStoreClient = {
  auth: {
    async getSession() {
      const { session } = await currentSession();
      return {
        data: {
          session: session ? { user: { id: session.user.id } } : null,
        },
      };
    },
    onAuthStateChange(
      callback: (event: string, session: { user: { id: string } } | null) => void,
    ) {
      let active = true;
      let last = "";
      const check = async () => {
        if (!active) return;
        try {
          const { session } = await currentSession();
          if (!active) return;
          const next = session?.user.id ?? "";
          if (next !== last) {
            last = next;
            callback("SESSION_CHANGED", session ? { user: { id: next } } : null);
          }
        } catch {
          // A temporary session lookup failure must not break app startup.
        }
      };
      const timer = window.setInterval(() => void check(), 30_000);
      void check();
      return {
        data: {
          subscription: {
            unsubscribe: () => {
              active = false;
              window.clearInterval(timer);
            },
          },
        },
      };
    },
  },
  from(table: string) {
    let selected = "";
    return {
      select(columns: string) {
        selected = columns;
        return this;
      },
      eq(_column: string, _value: unknown) {
        return this;
      },
      async maybeSingle() {
        if (!selected) return { data: null, error: null };
        try {
          if (table === "entitlements") {
            const value = await apiGet<{
              plan: string;
              active: boolean;
              expires_at: string | null;
            }>("/v1/entitlements");
            return {
              data: {
                plan: value.plan,
                active: value.active,
                expires_at: value.expires_at,
              },
              error: null,
            };
          }
          if (table === "trials") {
            const value = await apiGet<{
              trial: {
                plan: string;
                started_at: string;
                ends_at: string;
              } | null;
            }>("/v1/trials");
            return { data: value.trial, error: null };
          }
          return { data: null, error: null };
        } catch (error) {
          return { data: null, error };
        }
      },
    };
  },
  async rpc(name: string, args?: Record<string, unknown>) {
    if (name !== "start_trial") {
      return { data: null, error: new Error(`Unsupported API operation: ${name}`) };
    }
    try {
      return {
        data: await apiPost("/v1/trials/start", {
          product: args?.p_product ?? "earshelf",
        }),
        error: null,
      };
    } catch (error) {
      return { data: null, error };
    }
  },
};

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
