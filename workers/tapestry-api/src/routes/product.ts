/**
 * Product data routes for Tapestry.
 */
import type { AuthInstance } from "../auth";
import type { ProductEnv } from "../db/client";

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

  const user = await requireUser(auth, request);
  if (!user) {
    return json({ error: "unauthorized", message: "Sign in required." }, 401, cors);
  }
  const uid = user.id;
  const db = env.TAPESTRY_DB;

  if (path === "/v1/preferences" && request.method === "GET") {
    const row = await db
      .prepare(`SELECT prefs FROM user_preferences WHERE user_id = ? AND product = 'tapestry'`)
      .bind(uid)
      .first<{ prefs: string }>();
    return json({ prefs: row ? JSON.parse(row.prefs || "{}") : {} }, 200, cors);
  }

  if (path === "/v1/preferences" && request.method === "PUT") {
    const body = (await request.json()) as Json;
    const prefs = JSON.stringify(body.prefs ?? body);
    await db
      .prepare(
        `INSERT INTO user_preferences (user_id, product, prefs, updated_at)
         VALUES (?, 'tapestry', ?, datetime('now'))
         ON CONFLICT(user_id, product) DO UPDATE SET prefs = excluded.prefs, updated_at = datetime('now')`
      )
      .bind(uid, prefs)
      .run();
    return json({ ok: true }, 200, cors);
  }

  if (path === "/v1/entitlements" && request.method === "GET") {
    const row = await db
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
    const row = await db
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
    await db
      .prepare(
        `INSERT INTO profiles (id, display_name, created_at, updated_at)
         VALUES (?, ?, datetime('now'), datetime('now'))
         ON CONFLICT(id) DO UPDATE SET display_name = excluded.display_name, updated_at = datetime('now')`
      )
      .bind(uid, body.display_name ?? body.name ?? null)
      .run();
    return json({ ok: true }, 200, cors);
  }

  // Scripture verses (read-only content)
  if (path === "/v1/verses" && request.method === "GET") {
    const tr = url.searchParams.get("translation") ?? "KJV";
    const book = Number(url.searchParams.get("book") ?? "0");
    const chapter = Number(url.searchParams.get("chapter") ?? "0");
    if (!book || !chapter) {
      return json({ error: "bad_request", message: "book and chapter required" }, 400, cors);
    }
    const { results } = await db
      .prepare(
        `SELECT book, chapter, verse, text FROM bible_verses
         WHERE translation_id = ? AND book = ? AND chapter = ?
         ORDER BY verse`
      )
      .bind(tr, book, chapter)
      .all();
    return json({ verses: results ?? [] }, 200, cors);
  }

  return json({ error: "not_found", message: `No product route for ${path}` }, 404, cors);
}
