// Patched route: workers/earshelf-api/src/routes/product.ts
// Supports Creem.io checkout/webhook/entitlements and sslip.io + DuckDNS origin validation.

export interface EarshelfProductEnv {
  CREEM_API_KEY: string;
  CREEM_WEBHOOK_SECRET: string;
  CREEM_EARSHELF_PRODUCT_ID?: string;
  APP_PUBLIC_URL?: string;
  DUCKDNS_DOMAIN?: string;
  SSLIP_HOST?: string;
  KOKORO_TTS_URL?: string;
  DB?: D1Database;
}

export interface EarshelfCheckoutRequest {
  productId?: string;
  successUrl?: string;
  customerEmail?: string;
  customerName?: string;
  userId?: string;
  discountCode?: string;
  units?: number;
}

function getAllowedHostSuffixes(env: EarshelfProductEnv): string[] {
  const suffixes = [".sslip.io", ".duckdns.org"];
  if (env.DUCKDNS_DOMAIN) {
    const clean = env.DUCKDNS_DOMAIN.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/$/, "");
    if (clean) suffixes.push(clean);
  }
  if (env.SSLIP_HOST) {
    const clean = env.SSLIP_HOST.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/$/, "");
    if (clean) suffixes.push(clean);
  }
  return suffixes;
}

export function isTrustedEarshelfOrigin(candidate: string | undefined, env: EarshelfProductEnv): boolean {
  if (!candidate) return false;
  try {
    const normalized = candidate.includes("://") ? candidate : `https://${candidate}`;
    const parsed = new URL(normalized);
    const host = parsed.hostname.toLowerCase();
    if (host === "localhost" || host === "127.0.0.1") return true;
    return getAllowedHostSuffixes(env).some((suffix) =>
      suffix.startsWith(".") ? host.endsWith(suffix) : host === suffix || host.endsWith(`.${suffix}`)
    );
  } catch {
    return false;
  }
}

function resolveEarshelfBaseUrl(request: Request, env: EarshelfProductEnv): string {
  const originHeader = request.headers.get("Origin");
  if (isTrustedEarshelfOrigin(originHeader ?? undefined, env)) {
    return new URL(originHeader!).origin;
  }
  const forwardedHost = request.headers.get("X-Forwarded-Host") || request.headers.get("Host");
  if (isTrustedEarshelfOrigin(forwardedHost ?? undefined, env)) {
    const proto = request.headers.get("X-Forwarded-Proto") || "https";
    return `${proto}://${forwardedHost}`;
  }
  if (env.APP_PUBLIC_URL) {
    return env.APP_PUBLIC_URL.replace(/\/$/, "");
  }
  return "https://earshelf.duckdns.org";
}

async function verifyCreemSignature(
  rawBody: string,
  signatureHeader: string | null,
  secret: string
): Promise<boolean> {
  if (!signatureHeader || !secret) return false;
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sigBuffer = await crypto.subtle.sign("HMAC", key, encoder.encode(rawBody));
  const computedHex = Array.from(new Uint8Array(sigBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

  const cleanProvided = signatureHeader.trim().toLowerCase();
  if (computedHex.length !== cleanProvided.length) return false;

  let mismatch = 0;
  for (let i = 0; i < computedHex.length; i++) {
    mismatch |= computedHex.charCodeAt(i) ^ cleanProvided.charCodeAt(i);
  }
  return mismatch === 0;
}

export async function handleEarshelfProductRoute(
  request: Request,
  env: EarshelfProductEnv
): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;

  const corsHeaders: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Creem-Signature, creem-signature",
  };
  const requestOrigin = request.headers.get("Origin");
  if (isTrustedEarshelfOrigin(requestOrigin ?? undefined, env)) {
    corsHeaders["Access-Control-Allow-Origin"] = requestOrigin!;
    corsHeaders["Access-Control-Allow-Credentials"] = "true";
  }

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  // GET /api/earshelf/product or /product
  if (request.method === "GET" && (path.endsWith("/product") || path.endsWith("/product/info"))) {
    const productId = env.CREEM_EARSHELF_PRODUCT_ID || "prod_earshelf_pro";
    return Response.json(
      {
        app: "earshelf",
        productId,
        provider: "creem.io",
        audioEngine: "Kokoro TTS + R2 Feeds",
        features: [
          "Private RSS & podcast audio feeds",
          "High-throughput Kokoro TTS voice synthesis",
          "R2 audio asset streaming & offline caching",
          "sslip.io + DuckDNS tunnel & endpoint compatibility",
        ],
      },
      { headers: corsHeaders }
    );
  }

  // POST /api/earshelf/product/checkout or /product/checkout
  if (request.method === "POST" && path.includes("/checkout")) {
    let body: EarshelfCheckoutRequest;
    try {
      body = (await request.json()) as EarshelfCheckoutRequest;
    } catch {
      return Response.json({ error: "Invalid JSON body" }, { status: 400, headers: corsHeaders });
    }

    const productId = body.productId || env.CREEM_EARSHELF_PRODUCT_ID;
    if (!productId) {
      return Response.json(
        { error: "Missing Creem productId (set CREEM_EARSHELF_PRODUCT_ID or pass productId)" },
        { status: 400, headers: corsHeaders }
      );
    }

    const baseUrl = resolveEarshelfBaseUrl(request, env);
    const successUrl =
      body.successUrl && isTrustedEarshelfOrigin(body.successUrl, env)
        ? body.successUrl
        : `${baseUrl}/billing/success?app=earshelf`;

    const payload: Record<string, unknown> = {
      product_id: productId,
      success_url: successUrl,
      units: body.units ?? 1,
      metadata: {
        app: "earshelf",
        userId: body.userId ?? "anonymous",
        source: "cloudflare-worker",
      },
    };

    if (body.discountCode) payload.discount_code = body.discountCode;
    if (body.customerEmail) {
      payload.customer = {
        email: body.customerEmail,
        ...(body.customerName ? { name: body.customerName } : {}),
      };
    }

    const creemRes = await fetch("https://api.creem.io/v1/checkouts", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": env.CREEM_API_KEY,
      },
      body: JSON.stringify(payload),
    });

    const data = await creemRes.json().catch(() => ({}));
    if (!creemRes.ok) {
      return Response.json(
        { error: "Creem checkout creation failed", details: data },
        { status: creemRes.status, headers: corsHeaders }
      );
    }

    return Response.json(
      {
        checkoutUrl: (data as Record<string, unknown>).checkout_url ?? (data as Record<string, unknown>).url,
        checkoutId: (data as Record<string, unknown>).id,
        raw: data,
      },
      { status: 200, headers: corsHeaders }
    );
  }

  // POST /api/earshelf/product/webhook or /product/webhook
  if (request.method === "POST" && path.includes("/webhook")) {
    const rawBody = await request.text();
    const sigHeader =
      request.headers.get("creem-signature") || request.headers.get("x-creem-signature");

    const valid = await verifyCreemSignature(rawBody, sigHeader, env.CREEM_WEBHOOK_SECRET);
    if (!valid) {
      return Response.json({ error: "Invalid webhook signature" }, { status: 401, headers: corsHeaders });
    }

    let event: Record<string, unknown>;
    try {
      event = JSON.parse(rawBody) as Record<string, unknown>;
    } catch {
      return Response.json({ error: "Malformed webhook payload" }, { status: 400, headers: corsHeaders });
    }

    const eventType = String(event.eventType || event.type || "");
    const obj = (event.object || event.data || {}) as Record<string, unknown>;
    const metadata = (obj.metadata || {}) as Record<string, unknown>;
    const userId = String(metadata.userId || obj.referenceId || "");

    if (
      env.DB &&
      userId &&
      (eventType === "checkout.completed" ||
        eventType === "subscription.active" ||
        eventType === "subscription.paid")
    ) {
      try {
        await env.DB.prepare(
          `INSERT INTO entitlements (user_id, app, status, updated_at)
           VALUES (?1, 'earshelf', 'active', datetime('now'))
           ON CONFLICT(user_id, app) DO UPDATE SET status = 'active', updated_at = datetime('now')`
        )
          .bind(userId)
          .run();
      } catch (dbErr) {
        console.error("Failed to upsert Earshelf entitlement in D1:", dbErr);
      }
    }

    return Response.json({ received: true, eventType }, { status: 200, headers: corsHeaders });
  }

  return Response.json({ error: "Not found" }, { status: 404, headers: corsHeaders });
}
