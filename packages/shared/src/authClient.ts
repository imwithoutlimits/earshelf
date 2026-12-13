export interface AuthClientSession {
  user?: {
    id: string;
    name?: string | null;
    email?: string | null;
    image?: string | null;
  } | null;
  session?: {
    id: string;
    expiresAt?: string | number | Date;
    token?: string;
  } | null;
}

/** Structural subset of the official Better Auth React client.
 * Better Auth versions differ in whether getSession resolves to a direct
 * session payload, a { data } wrapper, or null; keep this boundary version-safe.
 */
export interface BetterAuthLikeClient {
  getSession: (...args: any[]) => Promise<unknown>;
  signOut: (...args: any[]) => Promise<unknown>;
}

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

export function resolveAuthBaseUrl(explicitUrl?: string, defaultUrl?: string): string {
  const value = (explicitUrl || (typeof import.meta !== "undefined" && (import.meta as any).env?.VITE_AUTH_URL) || defaultUrl || "").trim();
  if (!value) throw new Error("Missing VITE_AUTH_URL and no product authentication Worker URL was provided.");
  return value.replace(/\/$/, "");
}

export async function getAuthBearerToken(client: Pick<BetterAuthLikeClient, "getSession">): Promise<string | null> {
  try {
    if (typeof localStorage !== "undefined") {
      const stored = localStorage.getItem("better-auth-bearer-token");
      if (stored) return stored;
    }
    const result = await client.getSession();
    const payload = result && typeof result === "object" ? result as any : null;
    // Better Auth getSession is a direct { user, session } result in current
    // clients; retain support for older { data: { user, session } } wrappers.
    const data = payload?.data && typeof payload.data === "object" ? payload.data : null;
    const session = payload?.session ?? data?.session ?? payload?.data?.data?.session ?? null;
    const token = session?.token ?? data?.token ?? payload?.token ?? null;
    return typeof token === "string" && token.length > 0 ? token : null;
  } catch {
    return null;
  }
}

/** Sign out through Better Auth, then clear the persisted Oracle bearer token. */
export async function forceSignOut(authClient: BetterAuthLikeClient, _appPrefix = "app") {
  const result = await authClient.signOut();
  const response = result && typeof result === "object"
    ? result as Record<string, unknown>
    : null;
  const error = response?.error && typeof response.error === "object"
    ? response.error as Record<string, unknown>
    : null;
  if (error) {
    const message = typeof error.message === "string"
      ? error.message
      : "Could not sign out. Please try again.";
    throw new Error(message);
  }
  if (typeof localStorage !== "undefined") {
    try { localStorage.removeItem("better-auth-bearer-token"); } catch { /* storage may be restricted */ }
  }
  return result;
}
