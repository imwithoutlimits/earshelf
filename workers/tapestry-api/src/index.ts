import { createAuth } from "./auth";
import { handleProductRoutes } from "./routes/product";
import type { ProductEnv } from "./db/client";

function corsHeaders(origin: string | null): HeadersInit {
  const allowed = [
    "https://tapestry.pages.dev",
    "https://tapestry.lehemnetwork.org",
    "http://localhost:5174",
    "http://localhost:4174",
    "http://127.0.0.1:5174",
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
  async fetch(request: Request, env: ProductEnv, _ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin");
    const cors = corsHeaders(origin);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }

    if (url.pathname === "/api/auth/ok" || url.pathname === "/health" || url.pathname === "/") {
      return Response.json(
        { ok: true, service: "tapestry-api", auth: "better-auth", data: "d1+r2" },
        { headers: cors }
      );
    }

    if (url.pathname.startsWith("/api/auth")) {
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

    const auth = createAuth(env);
    const product = await handleProductRoutes(request, env, auth, url, cors);
    if (product) return product;

    return Response.json(
      { error: "not_found", message: "Route not found." },
      { status: 404, headers: cors }
    );
  },
};
