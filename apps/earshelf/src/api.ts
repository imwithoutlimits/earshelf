/**
 * Earshelf API + auth client.
 * Replaces the old supabase.ts.
 */
import { createAppAuthClient, makeApi } from "@wells/auth";
import { reportError } from "./monitor";

const API_URL = (import.meta.env.VITE_API_URL ?? "https://earshelf-api.buildingsaasapps.workers.dev").replace(/\/$/, "");

/** Better Auth client pointed at the Earshelf Worker. */
export const authClient = createAppAuthClient(API_URL);

const api = makeApi({
  auth: authClient,
  apiUrl: API_URL,
  appName: "earshelf",
  onServerError: (path, status) => reportError(new Error(`${path} returned ${status}`), "api", { status }),
});

export const { apiUrl, accessToken, apiGet, apiPost, apiBlob } = api;
export { ApiError } from "@wells/auth";

/** @deprecated — remove remaining imports of supabase */
export const supabase = null;
