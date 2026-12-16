import { createAuth, type AuthEnv } from "./auth";
import { handleInternalBridge } from "./internal-bridge";

export interface Env extends AuthEnv {
  TAPESTRY_DB?: D1Database;
  MEDIA?: R2Bucket;
  SHARED_DB?: D1Database;
  /** Coolify/Oracle API that owns AI, TTS, streaming and export routes. */
  API_ORIGIN?: string;
  INTERNAL_API_SECRET?: string;
  INTERNAL_PUBLIC_URL?: string;
}


function corsHeaders(origin: string | null): HeadersInit {
  const allowed = new Set([
    "https://tapestry-29h.pages.dev",
    "https://tapestry.lehemnetwork.org",
    "http://localhost:5174",
    "http://localhost:4174",
    "http://127.0.0.1:5174",
  ]);

  let isAllowed = origin !== null && allowed.has(origin);

  if (origin && !isAllowed) {
    try {
      const parsed = new URL(origin);
      isAllowed =
        parsed.protocol === "https:" &&
        parsed.port === "" &&
        parsed.hostname.endsWith(".tapestry-29h.pages.dev") &&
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
  async fetch(
    request: Request,
    env: Env,
    _ctx: ExecutionContext
  ): Promise<Response> {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin");
    const cors = corsHeaders(origin);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }

    if (
      url.pathname === "/api/auth/ok" ||
      url.pathname === "/health" ||
      url.pathname === "/"
    ) {
      return Response.json(
        {
          ok: true,
          service: "tapestry-api",
          auth: "better-auth",
          path: url.pathname,
        },
        { headers: cors }
      );
    }

    // Private persistence bridge for the Oracle/Coolify service. Requests require a server-only secret.
    if (url.pathname.startsWith("/internal/v1/") || url.pathname.startsWith("/media/")) {
      const bridge = await handleInternalBridge(request, env as any, "tapestry", url);
      if (bridge) return bridge;
    }

    if (url.pathname.startsWith("/api/auth")) {
      if (!env.AUTH_DB || !env.BETTER_AUTH_SECRET || !(env.BETTER_AUTH_URL || env.VITE_AUTH_URL)) {
        return Response.json(
          { error: "misconfigured", message: "Worker secrets missing" },
          { status: 500, headers: cors }
        );
      }

      try {
        const auth = createAuth(env);
        const response = await auth.handler(request);
        const headers = new Headers(response.headers);

        for (const [k, v] of Object.entries(cors)) {
          headers.set(k, v as string);
        }

        return new Response(response.body, {
          status: response.status,
          statusText: response.statusText,
          headers,
        });
      } catch (error) {
        // Preserve CORS on unexpected failures so the browser can show the
        // actual auth error instead of the opaque "Failed to fetch" message.
        console.error('[tapestry-auth] request failed:', error);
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
      "/v1/tapestry/narrate",
    ]);
    // Everything under /v1/tapestry/* (wells, reflections, study guides, sermon review, journeys) and
    // the owner-gated /v1/admin/tapestry/* routes live only on the Coolify API — no copy of them runs
    // in this Worker. Forwarding the whole family means a Pages build that falls back to this Worker
    // (no VITE_API_URL at build time) still reaches them instead of answering "not_found".
    const oraclePrefixes = ["/v1/tapestry/", "/v1/admin/tapestry"];
    const isOracleRoute = oracleRoutes.has(url.pathname) || oraclePrefixes.some((p) => url.pathname.startsWith(p));
    if (isOracleRoute) {
      const origin = (env.API_ORIGIN || "https://earshelf-api-tapestry.duckdns.org").replace(/\/$/, "");
      const upstreamUrl = `${origin}${url.pathname}${url.search}`;
      const upstreamRequest = new Request(upstreamUrl, request);
      upstreamRequest.headers.set("X-App-Source", "tapestry" );
      let upstream: Response;
      try {
        upstream = await fetch(upstreamRequest);
      } catch (e) {
        // The AI server is unreachable: say so clearly instead of leaving the app to show a bare network error.
        return Response.json(
          { error: "ai_server_unreachable", message: "The AI server could not be reached. Check API_ORIGIN on this Worker and that the Coolify service is running." },
          { status: 502, headers: cors }
        );
      }
      const headers = new Headers(upstream.headers);
      for (const [key, value] of Object.entries(cors)) headers.set(key, value as string);
      headers.set("Vary", "Origin");
      return new Response(upstream.body, { status: upstream.status, statusText: upstream.statusText, headers });
    }

    if ((url.pathname.startsWith("/v1/") || url.pathname.startsWith("/api/scripture")) && env.TAPESTRY_DB) {
      try {
        const { handleProductRoutes } = await import("./routes/product");
        const auth = createAuth(env);
        const product = await handleProductRoutes(
          request,
          env as any,
          auth,
          url,
          cors
        );

        if (product) return product;
      } catch (e) {
        return Response.json(
          {
            error: "product_error",
            message: e instanceof Error ? e.message : "error",
          },
          { status: 500, headers: cors }
        );
      }
    }

    return Response.json(
      { error: "not_found", message: "This feature is not available on the API gateway. Data features need the TAPESTRY_DB binding; AI features need API_ORIGIN pointed at the Coolify AI server." },
      { status: 404, headers: cors }
    );
  },
};
