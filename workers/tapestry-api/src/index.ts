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
  ]);
  // Cloudflare Pages deploy previews and PR builds live on random subdomains of
  // the production pages.dev domain; local dev can land on any port when the
  // default one is busy. Without these, a preview deployment gets no
  // Access-Control-Allow-Origin header and the browser turns every auth call
  // (Google button, password, sign-out) into an opaque "Failed to fetch".
  const allowedPatterns: RegExp[] = [
    /^https:\/\/[a-z0-9-]+\.tapestry-29h\.pages\.dev$/i, // Pages deploy previews
    /^https:\/\/[a-z0-9-]+\.earshelf\.pages\.dev$/i, // the shared admin dashboard preview
    /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i, // local development, any port
  ];
  // Never reflect an arbitrary Origin when credentials are enabled.
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-AI-Gemini-Consent, X-App-Source",
    "Access-Control-Allow-Credentials": "true",
    "Access-Control-Expose-Headers": "set-auth-token",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
  if (origin && (allowed.has(origin) || allowedPatterns.some((p) => p.test(origin)))) {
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
      "/v1/chunks",
      "/v1/export/audio",
      "/v1/jobs",
      "/v1/tapestry/narrate",
    ]);
    if (oracleRoutes.has(url.pathname)) {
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

    // Gateway fallback: unknown /api/*, /v1/*, /webhooks/* and /feed/* routes are
    // proxied to the Oracle/Coolify API, which owns AI, TTS, billing, podcast,
    // vault, activity and research logic. This keeps the migration incremental:
    // routes that have not been ported to the Worker keep working while
    // VITE_API_URL points at this Worker. Health and auth routes are never proxied.
    if (
      (url.pathname.startsWith("/v1/") || url.pathname.startsWith("/api/") ||
        url.pathname === "/webhooks/creem" || url.pathname === "/webhooks/lemonsqueezy" ||
        url.pathname === "/feed" || url.pathname.startsWith("/feed/") ||
        url.pathname === "/status") && env.API_ORIGIN
    ) {
      const origin = (env.API_ORIGIN || "https://earshelf-api-tapestry.duckdns.org").replace(/\/$/, "");
      const upstreamUrl = `${origin}${url.pathname}${url.search}`;
      const upstreamRequest = new Request(upstreamUrl, request);
      upstreamRequest.headers.set("X-App-Source", "tapestry");
      const upstream = await fetch(upstreamRequest);
      const headers = new Headers(upstream.headers);
      for (const [key, value] of Object.entries(cors)) headers.set(key, value as string);
      headers.set("Vary", "Origin");
      return new Response(upstream.body, { status: upstream.status, statusText: upstream.statusText, headers });
    }

    return Response.json(
      { error: "not_found", message: "Route not found. Auth: /api/auth/*" },
      { status: 404, headers: cors }
    );
  },
};
