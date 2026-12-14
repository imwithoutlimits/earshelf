import { createAuth, type AuthEnv } from "./auth";

export interface Env extends AuthEnv {
  TAPESTRY_DB?: D1Database;
  MEDIA?: R2Bucket;
  /** Coolify/Oracle API that owns AI, TTS, streaming and export routes. */
  API_ORIGIN?: string;
}

function corsHeaders(origin: string | null): HeadersInit {
  const allowed = new Set([
    "https://tapestry-29h.pages.dev",
    "https://tapestry.lehemnetwork.org",
    "http://localhost:5174",
    "http://localhost:4174",
    "http://127.0.0.1:5174",
  ]);
  // Never reflect an arbitrary Origin when credentials are enabled.
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-AI-Gemini-Consent, X-App-Source",
    "Access-Control-Allow-Credentials": "true",
    "Access-Control-Expose-Headers": "set-auth-token",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
  if (origin && allowed.has(origin)) headers["Access-Control-Allow-Origin"] = origin;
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

    if (url.pathname.startsWith("/api/auth")) {
      if (!env.AUTH_DB || !env.BETTER_AUTH_SECRET || !env.BETTER_AUTH_URL) {
        return Response.json(
          { error: "misconfigured", message: "Worker secrets missing" },
          { status: 500, headers: cors }
        );
      }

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
    }

    // The Cloudflare Worker is the public product gateway for the Oracle/Coolify AI and TTS API.
    // Keep these routes on the existing backend; do not duplicate its provider, queue or storage logic here.
    const oracleRoutes = new Set([
      "/v1/capabilities",
      "/v1/voices",
      "/v1/chunks",
      "/v1/export/audio",
      "/v1/jobs",
      "/v1/tapestry/narrate",
    ]);
    const localActivityRoutes = new Set(["/v1/tapestry/activity", "/v1/tapestry/target"]);
    if (oracleRoutes.has(url.pathname) || (url.pathname.startsWith("/v1/tapestry/") && !localActivityRoutes.has(url.pathname))) {
      const origin = (env.API_ORIGIN || "https://earshelf-api-tapestry.duckdns.org").replace(/\/$/, "");
      const upstreamUrl = `${origin}${url.pathname}${url.search}`;
      const upstreamRequest = new Request(upstreamUrl, request);
      upstreamRequest.headers.set("X-App-Source", "tapestry" );
      const upstream = await fetch(upstreamRequest);
      const headers = new Headers(upstream.headers);
      for (const [key, value] of Object.entries(cors)) headers.set(key, value as string);
      headers.set("Vary", "Origin");
      return new Response(upstream.body, { status: upstream.status, statusText: upstream.statusText, headers });
    }

    if (url.pathname.startsWith("/v1/") && env.TAPESTRY_DB) {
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

    // Product-specific D1 routes above take precedence. Every remaining API route
    // belongs to Oracle/Coolify (AI, TTS, Scripture, billing, research, etc.).
    // Keeping this as a gateway fallback prevents new API routes from bypassing
    // Cloudflare and avoids maintaining a brittle allow-list in the browser.
    if (url.pathname.startsWith("/v1/") || url.pathname.startsWith("/api/")) {
      const origin = (env.API_ORIGIN || "https://earshelf-api-tapestry.duckdns.org").replace(/\/$/, "");
      try {
        const upstreamRequest = new Request(`${origin}${url.pathname}${url.search}`, request);
        upstreamRequest.headers.set("X-App-Source", "tapestry");
        const upstream = await fetch(upstreamRequest);
        const headers = new Headers(upstream.headers);
        for (const [key, value] of Object.entries(cors)) headers.set(key, value as string);
        headers.set("Vary", "Origin");
        return new Response(upstream.body, { status: upstream.status, statusText: upstream.statusText, headers });
      } catch (error) {
        return Response.json(
          { error: "upstream_unavailable", message: "The application server could not be reached. Please try again." },
          { status: 502, headers: cors }
        );
      }
    }

    return Response.json(
      { error: "not_found", message: "Route not found. Auth: /api/auth/*" },
      { status: 404, headers: cors }
    );
  },
};
