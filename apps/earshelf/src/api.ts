/**
 * Earshelf API + auth client.
 * Replaces the old supabase.ts completely.
 *
 * - authClient: Better Auth
 * - apiGet / apiPost / apiBlob: talk to the Worker
 * - getSession / isSignedIn: replace every supabase.auth.getSession()
 */
import { createAppAuthClient, makeApi, getSession, isSignedIn } from "@wells/auth";
import { reportError } from "./monitor";

const API_URL = (import.meta.env.VITE_API_URL ?? "https://earshelf-api.buildingsaasapps.workers.dev").replace(
  /\/$/,
  ""
);

export const authClient = createAppAuthClient(API_URL);

const api = makeApi({
  auth: authClient,
  apiUrl: API_URL,
  appName: "earshelf",
  onServerError: (path, status) =>
    reportError(new Error(`${path} returned ${status}`), "api", { status }),
});

export const { apiUrl, accessToken, apiGet, apiPost, apiBlob } = api;
export { ApiError, getSession, isSignedIn } from "@wells/auth";

/** Convenience: current session snapshot. */
export async function currentSession() {
  return getSession(authClient);
}

/**
 * @deprecated Compatibility shim.
 * Any remaining code that still does `supabase.auth.getSession()` or
 * `supabase.from(...)` must be migrated. Data operations go through apiGet/apiPost.
 */
export const supabase = {
  auth: {
    async getSession() {
      const s = await getSession(authClient);
      return {
        data: {
          session: s.session
            ? {
                access_token: s.token ?? "",
                user: s.session.user,
              }
            : null,
        },
      };
    },
    async signOut() {
      await authClient.signOut();
    },
    async updateUser(_updates: unknown) {
      throw new Error(
        "[auth] Profile updates must go through the Worker API (POST /v1/profile). Direct auth.updateUser is removed."
      );
    },
  },
  from(_table: string) {
    throw new Error(
      `[data] Direct table access (supabase.from('${_table}')) is removed. Use apiGet/apiPost against the Worker.`
    );
  },
  storage: {
    from(_bucket: string) {
      throw new Error(
        `[storage] Direct storage access is removed. Use Worker + R2 endpoints (apiPost /v1/files/...).`
      );
    },
  },
  rpc(_fn: string) {
    throw new Error(`[data] RPC '${_fn}' must be reimplemented as a Worker route.`);
  },
};
