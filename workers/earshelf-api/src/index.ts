import { createAuth, type AuthEnv } from "./auth";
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
    "https://earshelf.pages.dev",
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
        parsed.hostname.endsWith(".earshelf.pages.dev") &&
        parsed.origin === origin;
    } catch {
      isAllowed = false;
    }
  }

  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-AI-Gemini-Consent, X-App-Source",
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
        { headers: { ...cors, "Cache-Control": "private, max-age=60" } }
      );
    }

    // Private persistence bridge for the Oracle/Coolify service. Requests require a server-only secret.
    if (url.pathname.startsWith("/internal/v1/") || url.pathname.startsWith("/media/")) {
      const bridge = await handleInternalBridge(request, env as any, "earshelf", url);
      if (bridge) return bridge;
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
      "/v1/search",
      "/v1/index",
      "/v1/article",
      "/v1/podcast",
    ]);
    // The research pipeline, the AI features and the podcast generator live only on the Coolify API
    // (there is no copy of them in this Worker), so their whole route families are forwarded there too.
    // Without this forward a Pages build that falls back to the Worker (no VITE_API_URL) would answer
    // "not_found" for every research and AI call — the research workspace, the home research card,
    // the Help sheet and Ai panel all depend on it.
    const oraclePrefixes = ["/v1/ai/", "/v1/research/", "/v1/podcast/"];
    const isOracleRoute = oracleRoutes.has(url.pathname) || oraclePrefixes.some((p) => url.pathname.startsWith(p));
    if (isOracleRoute) {
      const origin = (env.API_ORIGIN || "https://earshelf-api-tapestry.duckdns.org").replace(/\/$/, "");
      const upstreamUrl = `${origin}${url.pathname}${url.search}`;
      const upstreamRequest = new Request(upstreamUrl, request);
      upstreamRequest.headers.set("X-App-Source", "earshelf" );
      let upstream: Response;
      try {
        upstream = await fetch(upstreamRequest);
      } catch (e) {
        // The AI server is unreachable: say so clearly instead of leaving the app to show a bare network error.
        return Response.json(
          { error: "ai_server_unreachable", message: "The AI and research server could not be reached. Check API_ORIGIN on this Worker and that the Coolify service is running." },
          { status: 502, headers: cors }
        );
      }
      const headers = new Headers(upstream.headers);
      for (const [key, value] of Object.entries(cors)) headers.set(key, value as string);
      headers.set("Vary", "Origin");
      // Read-only GET reads (capabilities, voices) change only with a server deploy: the browser may keep them briefly.
      if (request.method === "GET" && upstream.status === 200) headers.set("Cache-Control", "private, max-age=300");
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
      { error: "not_found", message: "This feature is not available on the API gateway. Data features need the EARSHELF_DB binding; AI, research and voice features need API_ORIGIN pointed at the Coolify AI server." },
      { status: 404, headers: cors }
    );
  },
};
