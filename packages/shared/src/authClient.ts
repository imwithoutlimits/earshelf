import { createAuthClient } from "better-auth/react";

export function resolveApiBaseUrl(explicitUrl?: string, defaultProdUrl?: string): string {
  const envUrl =
    explicitUrl ||
    (typeof import.meta !== "undefined" && (import.meta as any).env?.VITE_API_URL) ||
    "";

  if (envUrl && envUrl.trim().length > 0) {
    return envUrl.trim().replace(/\/$/, "");
  }

  if (typeof window !== "undefined") {
    const host = window.location.hostname;
    if (host === "localhost" || host === "127.0.0.1") {
      return "http://localhost:8787";
    }
  }

  if (defaultProdUrl) {
    return defaultProdUrl.replace(/\/$/, "");
  }

  throw new Error("Missing VITE_API_URL and no production Worker fallback URL provided.");
}

export function buildAuthClient(baseURL: string) {
  return createAuthClient({
    baseURL,
    basePath: "/api/auth",
    fetchOptions: {
      credentials: "include",
    },
  });
}

/**
 * Guaranteed sign-out helper:
 * 1. Calls Better Auth `/api/auth/sign-out` on the Cloudflare Worker.
 * 2. Even if offline or un-synced local state exists, clears stale local/session storage keys
 *    so the user is NEVER trapped in an un-logoutable state.
 */
export async function forceSignOut(authClient: ReturnType<typeof buildAuthClient>, appPrefix = "app") {
  try {
    await authClient.signOut();
  } catch (err) {
    console.warn("Remote signOut failed or offline; proceeding with local session purge:", err);
  } finally {
    if (typeof window !== "undefined") {
      try {
        const keysToRemove: string[] = [];
        for (let i = 0; i < window.localStorage.length; i++) {
          const key = window.localStorage.key(i);
          if (
            key &&
            (key.startsWith("better-auth") ||
              key.startsWith("sb-") ||
              key.startsWith(`${appPrefix}_session`) ||
              key.startsWith(`${appPrefix}_user`))
          ) {
            keysToRemove.push(key);
          }
        }
        keysToRemove.forEach((k) => window.localStorage.removeItem(k));
        window.sessionStorage.clear();
      } catch {
        // Ignore storage access errors in restricted contexts
      }
    }
  }
}
