/**
 * Better Auth browser client.
 * baseURL must point at the product Worker (earshelf-api or tapestry-api).
 */
import { createAuthClient } from "better-auth/react";

export type AuthClient = ReturnType<typeof createAuthClient>;

/** Create the auth client for one product. Call once at app startup. */
export function createAppAuthClient(baseURL: string) {
  return createAuthClient({
    baseURL: baseURL.replace(/\/$/, ""),
    // Cookies + credentials so sessions work cross-origin (Pages → Worker)
    fetchOptions: {
      credentials: "include",
    },
  });
}

/** @deprecated Kept only so old import sites fail loudly during migration. */
export function createSupabase(_url?: string, _key?: string): null {
  console.warn("[auth] createSupabase is removed. Use createAppAuthClient + Better Auth.");
  return null;
}
