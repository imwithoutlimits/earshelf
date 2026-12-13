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

export interface BetterAuthLikeClient {
  baseURL: string;
  basePath: string;
  signIn: {
    email: (params: { email: string; password: string; callbackURL?: string; [key: string]: any }) => Promise<any>;
    social?: (params: { provider: "google" | string; callbackURL?: string; [key: string]: any }) => Promise<any>;
    magicLink: (params: {
      email: string;
      name?: string;
      callbackURL?: string;
      newUserCallbackURL?: string;
      errorCallbackURL?: string;
      metadata?: Record<string, any>;
      fetchOptions?: Record<string, any>;
      [key: string]: any;
    }) => Promise<any>;
    [key: string]: any;
  };
  magicLink?: {
    verify: (params: { token: string; callbackURL?: string; [key: string]: any }) => Promise<any>;
    [key: string]: any;
  };
  signUp: {
    email: (params: {
      email: string;
      password: string;
      name: string;
      callbackURL?: string;
      signup_source?: string;
      [key: string]: any;
    }) => Promise<any>;
    [key: string]: any;
  };
  signOut: (params?: Record<string, any>) => Promise<any>;
  updateUser: (params: { name?: string; image?: string | null; [key: string]: any }) => Promise<any>;
  getSession: (params?: Record<string, any>) => Promise<{ data: AuthClientSession | null; error: any }>;
  useSession: () => { data: AuthClientSession | null; isPending: boolean; error: any; refetch?: () => Promise<any> };
  [key: string]: any;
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
    const result = await client.getSession();
    const data = (result as any)?.data;
    const session = data?.session ?? (result as any)?.session;
    const token = session?.token ?? data?.token ?? (result as any)?.token;
    return typeof token === "string" && token.length > 0 ? token : null;
  } catch {
    return null;
  }
}

export function buildAuthClient(baseURL: string): BetterAuthLikeClient {
  const normalizedBase = baseURL.replace(/\/$/, "");
  const authBase = `${normalizedBase}/api/auth`;

  async function authRequest(path: string, init: RequestInit = {}) {
    const headers = new Headers(init.headers || {});
    if (!headers.has("Content-Type") && init.body) {
      headers.set("Content-Type", "application/json");
    }

    const res = await fetch(`${authBase}${path.startsWith("/") ? path : `/${path}`}`, {
      ...init,
      headers,
      credentials: "include",
    });

    const data = await res.json().catch(() => null);
    if (!res.ok) {
      return {
        data: null,
        error: {
          status: res.status,
          code: data?.code || `HTTP_${res.status}`,
          message: data?.message || data?.error || `Auth request failed (${res.status})`,
        },
      };
    }

    return { data, error: null };
  }

  return {
    baseURL: normalizedBase,
    basePath: "/api/auth",
    signIn: {
      email: (params) =>
        authRequest("/sign-in/email", {
          method: "POST",
          body: JSON.stringify(params),
        }),
      social: (params) =>
        authRequest("/sign-in/social", {
          method: "POST",
          body: JSON.stringify(params),
        }),
      magicLink: (params) =>
        authRequest("/sign-in/magic-link", {
          method: "POST",
          body: JSON.stringify(params),
        }),
    },
    magicLink: {
      verify: (params) =>
        authRequest("/magic-link/verify", {
          method: "POST",
          body: JSON.stringify(params),
        }),
    },
    signUp: {
      email: (params) =>
        authRequest("/sign-up/email", {
          method: "POST",
          body: JSON.stringify(params),
        }),
    },
    signOut: (params) =>
      authRequest("/sign-out", {
        method: "POST",
        body: JSON.stringify(params || {}),
      }),
    updateUser: (params) =>
      authRequest("/update-user", {
        method: "POST",
        body: JSON.stringify(params),
      }),
    getSession: () => authRequest("/get-session", { method: "GET" }),
    useSession: () => ({
      data: null,
      isPending: false,
      error: null,
    }),
  };
}

/**
 * Guaranteed sign-out helper:
 * Calls Better Auth `/api/auth/sign-out` on the Cloudflare Worker and purges
 * local/session storage keys so un-synced local state never traps the user.
 */
export async function forceSignOut(authClient: BetterAuthLikeClient, appPrefix = "app") {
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
