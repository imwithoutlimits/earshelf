/**
 * Shared API caller used by both apps.
 * Obtains the session token from Better Auth.
 */
export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Minimal shape the API needs from the auth client. */
export interface SessionSource {
  /** Better Auth returns a discriminated data/error result; callers normalize it below. */
  getSession(): Promise<unknown>;
}

export interface ApiConfig {
  /** Better Auth client (or null when running device-only). */
  auth: SessionSource | null;
  apiUrl: string;
  appName: string;
  onServerError?: (path: string, status: number) => void;
  fetchImpl?: typeof fetch;
}

/** Read the existing per-user Gemini privacy choice used by both app API clients. */
export async function getGeminiConsentHeader(auth: SessionSource | null, appName: string): Promise<"yes" | "no"> {
  let userId: string | null = null;
  try {
    if (auth) {
      const result = await auth.getSession() as {
        data?: { session?: { user?: { id?: string } | null } | null; user?: { id?: string } | null } | null;
      };
      userId = result?.data?.user?.id ?? result?.data?.session?.user?.id ?? null;
    }
  } catch { /* Missing session means device-scoped consent, defaulting to no. */ }
  try {
    return typeof localStorage !== "undefined" &&
      localStorage.getItem(`${appName}-gemini-consent:${userId ?? "device"}`) === "yes" ? "yes" : "no";
  } catch { return "no"; }
}

export function makeApi(cfg: ApiConfig) {
  const apiUrl = cfg.apiUrl.replace(/\/$/, "");
  const doFetch = cfg.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a));

  async function sessionInfo(): Promise<{ token: string | null; userId: string | null }> {
    if (!cfg.auth) return { token: null, userId: null };
    try {
      const result = await cfg.auth.getSession() as {
        data?: {
          session: { token?: string; user?: { id?: string; email?: string } } | null;
          user?: { id?: string; email?: string } | null;
        } | null;
      };
      const data = result?.data;
      if (!data) return { token: null, userId: null };
      const session = data.session;
      const user = data.user ?? session?.user;
      // Better Auth session token (used as Bearer for our API)
      const token = (session as { token?: string } | null)?.token ?? null;
      return { token, userId: user?.id ?? null };
    } catch {
      return { token: null, userId: null };
    }
  }

  async function accessToken(): Promise<string | null> {
    return (await sessionInfo()).token;
  }

  function geminiConsent(userId: string | null): "yes" | "no" {
    try {
      return typeof localStorage !== "undefined" &&
        localStorage.getItem(`${cfg.appName}-gemini-consent:${userId ?? "device"}`) === "yes"
        ? "yes"
        : "no";
    } catch {
      return "no";
    }
  }

  async function call(path: string, init: RequestInit): Promise<Response> {
    if (!apiUrl) {
      throw new ApiError(0, "no_api", `The ${cfg.appName} server is not connected yet.`);
    }
    const session = await sessionInfo();
    const token = session.token;
    if (!token) {
      throw new ApiError(401, "unauthorized", "Sign in to use this.");
    }
    let res: Response;
    try {
      res = await doFetch(`${apiUrl}${path}`, {
        ...init,
        credentials: "include",
        headers: {
          ...(init.headers ?? {}),
          Authorization: `Bearer ${token}`,
          "X-AI-Gemini-Consent": geminiConsent(session.userId),
          ...(init.body ? { "Content-Type": "application/json" } : {}),
        },
      });
    } catch {
      throw new ApiError(
        0,
        "network",
        `Could not reach the ${cfg.appName} server. Check your connection and try again.`
      );
    }
    if (!res.ok) {
      const j = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (res.status >= 500) cfg.onServerError?.(path.split("?")[0], res.status);
      throw new ApiError(res.status, j.error ?? "error", j.message ?? `Request failed (${res.status}).`);
    }
    return res;
  }

  return {
    apiUrl,
    accessToken,
    apiGet: async <T,>(path: string) => (await call(path, {})).json() as Promise<T>,
    apiPost: async <T,>(path: string, body: unknown) =>
      (await call(path, { method: "POST", body: JSON.stringify(body) })).json() as Promise<T>,
    apiPut: async <T,>(path: string, body: unknown) =>
      (await call(path, { method: "PUT", body: JSON.stringify(body) })).json() as Promise<T>,
    apiBlob: async (path: string, body: unknown) =>
      (await call(path, { method: "POST", body: JSON.stringify(body) })).blob(),
  };
}
