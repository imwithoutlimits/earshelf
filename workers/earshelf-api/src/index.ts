import { createAuth, type AuthEnv, type AuthInstance } from "./auth";
import { handleInternalBridge } from "./internal-bridge";

export interface Env extends AuthEnv {
  EARSHELF_DB?: D1Database;
  MEDIA?: R2Bucket;
  SHARED_DB?: D1Database;
  /** Coolify/Oracle API that owns AI, TTS, streaming and export routes. */
  API_ORIGIN?: string;
  INTERNAL_API_SECRET?: string;
  INTERNAL_PUBLIC_URL?: string;
}


function corsHeaders(origin: string | null): HeadersInit {
  const allowed = new Set([
    "https://finishora.app",
    "https://www.finishora.app",
    "https://web.finishora.app",
    "https://earshelf.pages.dev",
    "https://admin.finishora.app",
    "https://admin.wellgems.app",
    "https://eartapadmin.pages.dev",
    "https://earshelf.lehemnetwork.org",
    "http://localhost:5173",
    "http://localhost:4173",
    "http://127.0.0.1:5173",
  ]);

  let isAllowed = origin !== null && allowed.has(origin);

  if (origin && !isAllowed) {
    try {
      const parsed = new URL(origin);
      isAllowed =
        parsed.protocol === "https:" &&
        parsed.port === "" &&
        (parsed.hostname.endsWith(".earshelf.pages.dev") || parsed.hostname.endsWith(".eartapadmin.pages.dev")) &&
        parsed.origin === origin;
    } catch {
      isAllowed = false;
    }
  }

  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Content-Encoding, Authorization, X-AI-Gemini-Consent, X-App-Source",
    "Access-Control-Allow-Credentials": "true",
    "Access-Control-Expose-Headers": "set-auth-token",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };

  if (origin && isAllowed) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

/**
 * Better Auth keeps setPassword server-only (it has no HTTP route), so the Worker
 * exposes it. Better Auth still requires a valid session and refuses to overwrite
 * an existing password.
 */
async function setAdminPassword(auth: AuthInstance, request: Request): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { newPassword?: unknown } | null;
  if (typeof body?.newPassword !== "string") {
    return Response.json({ message: "A new password is required." }, { status: 400 });
  }
  return auth.api.setPassword({
    body: { newPassword: body.newPassword },
    headers: request.headers,
    asResponse: true,
  });
}

export default {
  async fetch(request: Request, env: Env, _ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin");
    const cors = corsHeaders(origin);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }

    // Health — must NOT be "Hello World"
    if (url.pathname === "/api/auth/ok" || url.pathname === "/health" || url.pathname === "/") {
      return Response.json(
        {
          ok: true,
          service: "earshelf-api",
          auth: "better-auth",
          path: url.pathname,
        },
        { headers: cors }
      );
    }

    // Private persistence bridge for the Oracle/Coolify service. Requests require a server-only secret.
    if (url.pathname.startsWith("/internal/v1/") || url.pathname.startsWith("/media/")) {
      const bridge = await handleInternalBridge(request, env as any, "earshelf", url);
      if (bridge) return bridge;
    }

    // Isolated admin auth namespace. Unlike product auth, this instance checks the
    // shared admin allowlist before creating identities and before issuing sessions.
    if (url.pathname.startsWith("/api/admin-auth")) {
      if (!env.AUTH_DB || !env.EARSHELF_DB || !env.BETTER_AUTH_SECRET || !(env.BETTER_AUTH_URL || env.VITE_AUTH_URL)) {
        return Response.json(
          { error: "misconfigured", message: "Admin authentication requires AUTH_DB, EARSHELF_DB, BETTER_AUTH_SECRET, and BETTER_AUTH_URL." },
          { status: 500, headers: cors }
        );
      }
      try {
        const auth = createAuth(env, { adminOnly: true });
        const isSetPassword =
          request.method === "POST" && url.pathname === "/api/admin-auth/set-password";
        // This route bypasses Better Auth's router, so check the origin here (CSRF).
        if (isSetPassword && !new Headers(cors).has("Access-Control-Allow-Origin")) {
          return Response.json({ message: "Origin not allowed." }, { status: 403, headers: cors });
        }
        const response = isSetPassword
          ? await setAdminPassword(auth, request)
          : await auth.handler(request);
        const headers = new Headers(response.headers);
        for (const [k, v] of Object.entries(cors)) headers.set(k, v as string);
        return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
      } catch (error) {
        console.error("[earshelf-admin-auth] request failed:", error);
        return Response.json(
          { error: "admin_auth_unavailable", message: "Admin authentication could not complete. Check the Worker logs." },
          { status: 500, headers: cors }
        );
      }
    }

    if (url.pathname.startsWith("/api/auth")) {
      if (!env.AUTH_DB || !env.BETTER_AUTH_SECRET || !(env.BETTER_AUTH_URL || env.VITE_AUTH_URL)) {
        return Response.json(
          {
            error: "misconfigured",
            message: "Worker configuration missing: AUTH_DB, BETTER_AUTH_SECRET, and BETTER_AUTH_URL (or VITE_AUTH_URL).",
          },
          { status: 500, headers: cors }
        );
      }
      try {
        const auth = createAuth(env);
        const response = await auth.handler(request);
        const headers = new Headers(response.headers);
        for (const [k, v] of Object.entries(cors)) headers.set(k, v as string);
        return new Response(response.body, {
          status: response.status,
          statusText: response.statusText,
          headers,
        });
      } catch (error) {
        // Cloudflare's default uncaught-error response omits our CORS headers;
        // browsers then reduce a useful server exception to "Failed to fetch".
        console.error('[earshelf-auth] request failed:', error);
        return Response.json(
          { error: 'auth_unavailable', message: 'Authentication could not complete. Check the Worker logs for the underlying error.' },
          { status: 500, headers: cors }
        );
      }
    }

    // The Cloudflare Worker is the public product gateway for the Oracle/Coolify AI and TTS API.
    // Keep these routes on the existing backend; do not duplicate its provider, queue or storage logic here.
    const oracleRoutes = new Set([
      "/v1/capabilities",
      "/v1/voices",
      "/v1/preview",
      "/v1/chunks",
      "/v1/export/audio",
      "/v1/jobs",
    ]);
    if (oracleRoutes.has(url.pathname) || url.pathname.startsWith("/v1/research/") || url.pathname.startsWith("/v1/ai/")) {
      const origin = (env.API_ORIGIN || "https://earshelf-api-wellsgem.duckdns.org").replace(/\/$/, "");
      const upstreamUrl = `${origin}${url.pathname}${url.search}`;
      const upstreamRequest = new Request(upstreamUrl, request);
      upstreamRequest.headers.set("X-App-Source", "earshelf" );
      const geminiConsent = request.headers.get("X-AI-Gemini-Consent");
      if (geminiConsent) upstreamRequest.headers.set("X-AI-Gemini-Consent", geminiConsent);
      const upstream = await fetch(upstreamRequest);
      const headers = new Headers(upstream.headers);
      for (const [key, value] of Object.entries(cors)) headers.set(key, value as string);
      headers.set("Vary", "Origin");
      return new Response(upstream.body, { status: upstream.status, statusText: upstream.statusText, headers });
    }

    // Product routes only if EARSHELF_DB bound
    if (url.pathname.startsWith("/v1/") && env.EARSHELF_DB) {
      try {
        const { handleProductRoutes } = await import("./routes/product");
        const auth = createAuth(env);
        const product = await handleProductRoutes(request, env as any, auth, url, cors);
        if (product) return product;
      } catch (e) {
        return Response.json(
          { error: "product_error", message: e instanceof Error ? e.message : "error" },
          { status: 500, headers: cors }
        );
      }
    }

    return Response.json(
      { error: "not_found", message: "Route not found. Auth: /api/auth/* Health: /api/auth/ok" },
      { status: 404, headers: cors }
    );
  },
};
