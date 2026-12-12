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

export const { apiUrl, accessToken, apiGet, apiPost, apiBlob } = api;
export { ApiError, getSession, isSignedIn } from "@wells/auth";

export async function currentSession() {
  return getSession(authClient);
}

/** Transitional shim — session only. Data/storage must use apiGet/apiPost. */
export const supabase = {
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
