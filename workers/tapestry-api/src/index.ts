import { createAuth, type AuthEnv } from "./auth";
import { handleInternalBridge } from "./internal-bridge";
import { forwardOracleRequest } from "./oracle-proxy";

export interface Env extends AuthEnv {
  TAPESTRY_DB?: D1Database;
  MEDIA?: R2Bucket;
  SHARED_DB?: D1Database;
  /** Coolify/Oracle API that owns AI, TTS, streaming and export routes. */
  API_ORIGIN?: string;
  INTERNAL_API_SECRET?: string;
  INTERNAL_PUBLIC_URL?: string;
  /** Android spike preview only (see auth.ts); never set in prod. */
  SPIKE_TRUST_LOCALHOST?: string;
}


function corsHeaders(origin: string | null, env?: Env): HeadersInit {
  const allowed = new Set([
    "https://wellgems.app",
    "https://www.wellgems.app",
    "https://web.wellgems.app",
    "https://admin.finishora.app",
    "https://admin.wellgems.app",
    "https://tapestry-29h.pages.dev",
    "https://tapestry.lehemnetwork.org",
    "http://localhost:5174",
    "http://localhost:4174",
    "http://127.0.0.1:5174",
    // Android spike preview only: the Capacitor WebView origin.
    ...(env?.SPIKE_TRUST_LOCALHOST === "1" ? ["https://localhost"] : []),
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
    const cors = corsHeaders(origin, env);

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
        console.error('[wellsgem-auth] request failed:', error);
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
      "/v1/tapestry/activity",
      "/v1/tapestry/target",
      "/v1/tapestry/recorded-audio",
      "/v1/tapestry/playback-diagnostics",
      // Scripture study handlers live in the Coolify API service, not this Worker.
      "/v1/tapestry/original",
      "/v1/tapestry/word-occurrences",
      "/v1/tapestry/cross-refs",
    ]);
    if (oracleRoutes.has(url.pathname) || url.pathname.startsWith("/v1/research/") || url.pathname.startsWith("/v1/ai/")) {
      return forwardOracleRequest(request, env.API_ORIGIN, cors);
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
      { error: "not_found", message: "Route not found. Auth: /api/auth/*" },
      { status: 404, headers: cors }
    );
  },
};
