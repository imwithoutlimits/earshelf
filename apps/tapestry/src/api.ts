/**
 * Tapestry — split auth URL vs product API URL.
 *
 * VITE_AUTH_URL  → Better Auth Worker
 * VITE_API_URL   → product API (Coolify today)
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
    throw new Error(`[data] supabase.from('${table}') removed. Use api.apiGet/apiPost.`);
  },
  storage: {
    from() {
      throw new Error("[storage] Direct storage removed.");
    },
  },
  rpc(fn: string) {
    throw new Error(`[data] RPC '${fn}' must be a product API route.`);
  },
};
