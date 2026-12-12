/**
 * Better Auth browser client.
 * baseURL must point at the product Worker (earshelf-api or tapestry-api).
 */
import { createAuthClient } from "better-auth/react";
import { magicLinkClient } from "better-auth/client/plugins";

/** Create the auth client for one product. Call once at app startup. */
export function createAppAuthClient(baseURL: string) {
  return createAuthClient({
    baseURL: baseURL.replace(/\/$/, ""),
    fetchOptions: {
      credentials: "include",
    },
    plugins: [magicLinkClient()],
  });
}

/** Preserve plugin-augmented methods on the configured client type. */
export type AuthClient = ReturnType<typeof createAppAuthClient>;

/** @deprecated — will throw if any code still tries to create a Supabase client. */
export function createSupabase(_url?: string, _key?: string): never {
  throw new Error(
    "[auth] createSupabase has been removed. Use createAppAuthClient(VITE_API_URL) and getSession(authClient)."
  );
}
