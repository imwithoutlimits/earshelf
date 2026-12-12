/**
 * Earshelf API Worker — auth routes + health.
 * Product data routes will be added in the next phase (D1 earshelf-db + R2 earshelf-media).
 */
import { createAuth, type AuthEnv } from "./auth";

export interface Env extends AuthEnv {
  // Future: EARSHELF_DB: D1Database;
  // Future: MEDIA: R2Bucket;
}

function corsHeaders(origin: string | null, allowed: string[]): HeadersInit {
  const allow = origin && allowed.some((a) => origin === a || origin.endsWith(".pages.dev") || origin.startsWith("http://localhost") || origin.startsWith("http://127.0.0.1"))
    ? origin
    : allowed[0];
  return {
    "Access-Control-Allow-Origin": allow ?? "*",
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-AI-Gemini-Consent",
    "Access-Control-Allow-Credentials": "true",
    "Access-Control-Max-Age": "86400",
  };
}

const TRUSTED = [
  "https://earshelf.pages.dev",
  "https://earshelf.lehemnetwork.org",
  "http://localhost:5173",
  "http://localhost:4173",
  "http://127.0.0.1:5173",
];

export default {
  async fetch(request: Request, env: Env, _ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin");

    // Preflight
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin, TRUSTED) });
    }

    // Health / readiness (used in migration verification)
    if (url.pathname === "/api/auth/ok" || url.pathname === "/health" || url.pathname === "/") {
      return Response.json(
        { ok: true, service: "earshelf-api", auth: "better-auth" },
        { headers: corsHeaders(origin, TRUSTED) }
      );
    }

    // All Better Auth routes
    if (url.pathname.startsWith("/api/auth")) {
      const auth = createAuth(env);
      const response = await auth.handler(request);
      // Ensure CORS on auth responses
      const headers = new Headers(response.headers);
      const cors = corsHeaders(origin, TRUSTED);
      for (const [k, v] of Object.entries(cors)) headers.set(k, v as string);
      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    }

    return Response.json(
      { error: "not_found", message: "Route not found. Auth is at /api/auth/*" },
      { status: 404, headers: corsHeaders(origin, TRUSTED) }
    );
  },
};
