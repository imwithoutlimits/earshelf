/**
 * Product data routes for Tapestry.
 */
import type { AuthInstance } from "../auth";
import type { ProductEnv } from "../db/client";
import { resolvePlan, type Plan } from "../../../../packages/billing/src/trial.ts";

type Json = Record<string, unknown>;

async function requireUser(auth: AuthInstance, request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session?.user?.id) return null;
  return session.user;
}

function json(data: unknown, status = 200, headers: HeadersInit = {}) {
  return Response.json(data, { status, headers });
}

export async function handleProductRoutes(
  request: Request,
  env: ProductEnv,
  auth: AuthInstance,
  url: URL,
  cors: HeadersInit
): Promise<Response | null> {
  const path = url.pathname;
  if (!path.startsWith("/v1/")) return null;

  const db = env.TAPESTRY_DB;
  const sharedDb = (env as any).SHARED_DB || db;

  // Scripture content is public and read-only; it must work before sign-in and
  // on a fresh device. Bound pagination prevents unbounded D1 responses.
  if (path === "/v1/translations" && request.method === "GET") {
    const { results } = await db.prepare(
      `SELECT id FROM translations ORDER BY id`
    ).all<{ id: string }>();
    return json({ translations: results ?? [] }, 200, cors);
  }

  if (path === "/v1/verses" && request.method === "GET") {
    const tr = url.searchParams.get("translation") ?? "engwebp";
    const book = Number(url.searchParams.get("book") ?? "0");
    const chapter = Number(url.searchParams.get("chapter") ?? "0");
    const offset = Math.max(0, Number(url.searchParams.get("offset") ?? "0") || 0);
    const limit = Math.min(1000, Math.max(1, Number(url.searchParams.get("limit") ?? "1000") || 1000));
    let query = `SELECT book, chapter, verse, text FROM bible_verses WHERE translation_id = ?`;
    const bindings: Array<string | number> = [tr];
    if (book > 0) { query += ` AND book = ?`; bindings.push(book); }
    if (chapter > 0) { query += ` AND chapter = ?`; bindings.push(chapter); }
    query += ` ORDER BY book, chapter, verse LIMIT ? OFFSET ?`;
    bindings.push(limit, offset);
    const { results } = await db.prepare(query).bind(...bindings).all();
    return json({ verses: results ?? [] }, 200, cors);
  }

  if (path === "/v1/search/verses" && request.method === "GET") {
    const tr = url.searchParams.get("translation") ?? "engwebp";
    const q = (url.searchParams.get("q") ?? "").trim().slice(0, 120);
    const limit = Math.min(50, Math.max(1, Number(url.searchParams.get("limit") ?? "20") || 20));
    if (q.length < 3) return json({ verses: [] }, 200, cors);
    const { results } = await db.prepare(
      `SELECT book, chapter, verse FROM bible_verses
       WHERE translation_id = ? AND text LIKE ? ESCAPE '\\'
       ORDER BY book, chapter, verse LIMIT ?`
    ).bind(tr, `%${q.replace(/[\\%_]/g, "\\$&")}%`, limit).all();
    return json({ verses: results ?? [] }, 200, cors);
  }

  const user = await requireUser(auth, request);
  if (!user) {
    return json({ error: "unauthorized", message: "Sign in required." }, 401, cors);
  }
  const uid = user.id;

  if (path === "/v1/avatar" && request.method === "POST") {
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) return json({ error: "bad_request", message: "A profile image is required." }, 400, cors);
    if (file.size > 5 * 1024 * 1024) return json({ error: "too_large", message: "Profile images must be 5 MB or smaller." }, 413, cors);
    if (!file.type.startsWith("image/") || !["image/jpeg", "image/png", "image/webp", "image/gif"].includes(file.type)) {
      return json({ error: "unsupported_media", message: "Use a JPEG, PNG, WebP or GIF image." }, 415, cors);
    }
    await env.MEDIA.put(`${uid}/avatar`, file.stream(), { httpMetadata: { contentType: file.type } });
    return json({ ok: true }, 200, cors);
  }

  if (path === "/v1/avatar" && request.method === "GET") {
    const object = await env.MEDIA.get(`${uid}/avatar`);
    if (!object) return json({ error: "not_found", message: "No profile photo uploaded." }, 404, cors);
    const headers = new Headers(cors);
    object.writeHttpMetadata(headers);
    headers.set("Cache-Control", "private, no-store");
    headers.set("Content-Length", String(object.size));
    return new Response(object.body, { status: 200, headers });
  }

  if (path === "/v1/preferences" && request.method === "GET") {
    const row = await sharedDb
      .prepare(`SELECT prefs FROM user_preferences WHERE user_id = ? AND product = 'tapestry'`)
      .bind(uid)
      .first<{ prefs: string }>();
    return json({ prefs: row ? JSON.parse(row.prefs || "{}") : {} }, 200, cors);
  }

  if (path === "/v1/preferences" && request.method === "PUT") {
    const body = (await request.json()) as Json;
    const prefs = JSON.stringify(body.prefs ?? body);
    await sharedDb
      .prepare(
        `INSERT INTO user_preferences (user_id, product, prefs, updated_at)
         VALUES (?, 'tapestry', ?, datetime('now'))
         ON CONFLICT(user_id, product) DO UPDATE SET prefs = excluded.prefs, updated_at = datetime('now')`
      )
      .bind(uid, prefs)
      .run();
    return json({ ok: true }, 200, cors);
  }

  if (path === "/v1/trials/start" && request.method === "POST") {
    const body = (await request.json().catch(() => ({}))) as Json;
    const product = body.product === "tapestry" ? "tapestry" : null;
    if (!product) return json({ error: "bad_request", message: "Unknown product." }, 400, cors);
    const started = new Date();
    const ends = new Date(started.getTime() + 7 * 86_400_000);
    await sharedDb.prepare(
      `INSERT OR IGNORE INTO trials (user_id, product, plan, started_at, ends_at)
       VALUES (?, ?, 'pro', ?, ?)`
    ).bind(uid, product, started.toISOString(), ends.toISOString()).run();
    return json({ ok: true }, 200, cors);
  }

  if (path === "/v1/trials" && request.method === "GET") {
    const row = await sharedDb.prepare(
      `SELECT plan, started_at, ends_at FROM trials WHERE user_id = ? AND product = 'tapestry'`
    ).bind(uid).first<{ plan: string; started_at: string; ends_at: string }>();
    return json({ trial: row ?? null }, 200, cors);
  }

  if (path === "/v1/plan" && request.method === "GET") {
    const requestedProduct = url.searchParams.get("product") ?? "tapestry";
    if (requestedProduct !== "tapestry") return json({ error: "bad_request", message: "Unknown product." }, 400, cors);
    const [entitlement, trial] = await Promise.all([
      sharedDb.prepare(
        "SELECT plan, active, expires_at FROM entitlements WHERE user_id = ? AND product = 'tapestry'"
      ).bind(uid).first<{ plan: string; active: number; expires_at: string | null }>(),
      sharedDb.prepare(
        "SELECT plan, started_at, ends_at FROM trials WHERE user_id = ? AND product = 'tapestry'"
      ).bind(uid).first<{ plan: string; started_at: string; ends_at: string }>(),
    ]);
    const info = resolvePlan(
      entitlement ? { plan: entitlement.plan as Plan, active: !!entitlement.active, expiresAt: entitlement.expires_at } : null,
      trial ? { plan: trial.plan as Plan, startedAt: trial.started_at, endsAt: trial.ends_at } : null
    );
    return json(info, 200, cors);
  }

  if (path === "/v1/entitlements" && request.method === "GET") {
    const row = await sharedDb
      .prepare(
        `SELECT plan, active, expires_at FROM entitlements WHERE user_id = ? AND product = 'tapestry'`
      )
      .bind(uid)
      .first<{ plan: string; active: number; expires_at: string | null }>();
    return json(
      { plan: row?.plan ?? "free", active: !!(row?.active), expires_at: row?.expires_at ?? null },
      200,
      cors
    );
  }

  if (path === "/v1/wells" && request.method === "GET") {
    const { results } = await db
      .prepare(
        `SELECT id, name, kind, smart_rule, created_at FROM wells
         WHERE user_id = ? AND product = 'tapestry' AND deleted_at IS NULL`
      )
      .bind(uid)
      .all();
    return json({ wells: results ?? [] }, 200, cors);
  }

  if (path === "/v1/wells" && request.method === "POST") {
    const body = (await request.json()) as Json;
    const id = (body.id as string) || crypto.randomUUID();
    await db
      .prepare(
        `INSERT INTO wells (id, user_id, product, name, kind, smart_rule, created_at, updated_at)
         VALUES (?, ?, 'tapestry', ?, ?, ?, datetime('now'), datetime('now'))
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, kind = excluded.kind,
           smart_rule = excluded.smart_rule, updated_at = datetime('now'), deleted_at = NULL`
      )
      .bind(id, uid, body.name ?? "Well", body.kind ?? null, body.smart_rule ?? null)
      .run();
    return json({ id }, 200, cors);
  }

  if (path === "/v1/profile" && request.method === "GET") {
    const row = await sharedDb
      .prepare(`SELECT display_name FROM profiles WHERE id = ?`)
      .bind(uid)
      .first<{ display_name: string | null }>();
    return json(
      {
        id: uid,
        email: user.email,
        name: user.name,
        image: user.image,
        display_name: row?.display_name ?? user.name,
      },
      200,
      cors
    );
  }

  if (path === "/v1/profile" && request.method === "PUT") {
    const body = (await request.json()) as Json;
    await sharedDb
      .prepare(
        `INSERT INTO profiles (id, display_name, created_at, updated_at)
         VALUES (?, ?, datetime('now'), datetime('now'))
         ON CONFLICT(id) DO UPDATE SET display_name = excluded.display_name, updated_at = datetime('now')`
      )
      .bind(uid, body.display_name ?? body.name ?? null)
      .run();
    return json({ ok: true }, 200, cors);
  }


  return json({ error: "not_found", message: `No product route for ${path}` }, 404, cors);
}
