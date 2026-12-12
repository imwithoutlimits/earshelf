import { createAuth, type AuthEnv } from "./auth";

export interface Env extends AuthEnv {
  EARSHELF_DB?: D1Database;
  MEDIA?: R2Bucket;
}

function corsHeaders(origin: string | null): HeadersInit {
  const allowed = [
    "https://earshelf.pages.dev",
    "https://earshelf.lehemnetwork.org",
    "http://localhost:5173",
    "http://localhost:4173",
    "http://127.0.0.1:5173",
  ];
  const allow =
    origin &&
    (allowed.includes(origin) ||
      origin.endsWith(".pages.dev") ||
      origin.startsWith("http://localhost") ||
      origin.startsWith("http://127.0.0.1"))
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

    if (url.pathname.startsWith("/api/auth")) {
      if (!env.AUTH_DB || !env.BETTER_AUTH_SECRET || !env.BETTER_AUTH_URL) {
        return Response.json(
          {
            error: "misconfigured",
            message: "Worker secrets missing: AUTH_DB, BETTER_AUTH_SECRET, BETTER_AUTH_URL",
          },
          { status: 500, headers: cors }
        );
      }
      const auth = createAuth(env);
      const response = await auth.handler(request);
      const headers = new Headers(response.headers);
      for (const [k, v] of Object.entries(cors)) headers.set(k, v as string);
      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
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
