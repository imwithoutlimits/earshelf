/**
 * Tapestry API + auth client.
 * Replaces the old createSupabase + makeApi setup.
 */
import { createAppAuthClient, makeApi } from "@wells/auth";
import { reportError } from "./monitor";

const API_URL = (import.meta.env.VITE_API_URL ?? "https://tapestry-api.buildingsaasapps.workers.dev").replace(/\/$/, "");

export const authClient = createAppAuthClient(API_URL);

export const api = makeApi({
  auth: authClient,
  apiUrl: API_URL,
  appName: "tapestry",
  onServerError: (p, s) => reportError(new Error(`${p} ${s}`), "api"),
});

export { ApiError } from "@wells/auth";

/** @deprecated */
export const supabase = null;
