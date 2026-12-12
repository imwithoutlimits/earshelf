/**
 * Tapestry API + auth client.
 * Replaces createSupabase + makeApi.
 */
import { createAppAuthClient, makeApi, getSession, isSignedIn } from "@wells/auth";
import { reportError } from "./monitor";

const API_URL = (import.meta.env.VITE_API_URL ?? "https://tapestry-api.buildingsaasapps.workers.dev").replace(
  /\/$/,
  ""
);

export const authClient = createAppAuthClient(API_URL);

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

/**
 * Compatibility shim — same contract as Earshelf.
 * Data and storage must go through the Worker.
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
        "[auth] Profile updates must go through the Worker API (POST /v1/profile)."
      );
    },
  },
  from(_table: string) {
    throw new Error(
      `[data] Direct table access (supabase.from('${_table}')) is removed. Use api.apiGet/apiPost.`
    );
  },
  storage: {
    from(_bucket: string) {
      throw new Error(`[storage] Direct storage access is removed. Use Worker + R2 endpoints.`);
    },
  },
  rpc(_fn: string) {
    throw new Error(`[data] RPC '${_fn}' must be reimplemented as a Worker route.`);
  },
};
