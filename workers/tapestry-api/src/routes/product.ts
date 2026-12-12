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

  // Private R2 media for audio, avatars and attachments. All objects are user-scoped.
  if (path === "/v1/files/upload" && request.method === "POST") {
    if (!env.MEDIA) return json({ error: "storage_unavailable" }, 503, cors);
    const requested = url.searchParams.get("key") ?? "";
    const key = requested.replace(/^\/+/, "");
    if (!key || key.length > 500 || key.split("/").some((part) => !part || part === "." || part === "..") || key.includes("\\")) return bad("Missing or invalid file key.");
    const length = Number(request.headers.get("Content-Length") ?? 0);
    if (length > 50 * 1024 * 1024) return bad("File exceeds the 50 MB upload limit.", 413);
    const fullKey = `${uid}/${key}`;
    const contentType = request.headers.get("Content-Type") ?? "application/octet-stream";
    await env.MEDIA.put(fullKey, request.body, { httpMetadata: { contentType }, customMetadata: { ownerId: uid, product: "tapestry" } });
    return json({ key }, 201, cors);
  }
  if (path === "/v1/files/download" && request.method === "GET") {
    if (!env.MEDIA) return json({ error: "storage_unavailable" }, 503, cors);
    const requested = url.searchParams.get("key") ?? "";
    const key = requested.startsWith(`${uid}/`) ? requested : `${uid}/${requested.replace(/^\/+/, "")}`;
    if (!requested || key.split("/").some((part) => part === "..")) return bad("Missing or invalid file key.");
    const object = await env.MEDIA.get(key);
    if (!object || object.customMetadata?.ownerId !== uid) return json({ error: "not_found" }, 404, cors);
    const headers = new Headers(cors); object.writeHttpMetadata(headers);
    headers.set("ETag", object.httpEtag); headers.set("Cache-Control", "private, no-store");
    return new Response(object.body, { headers });
  }
  if (path === "/v1/files" && request.method === "DELETE") {
    if (!env.MEDIA) return json({ error: "storage_unavailable" }, 503, cors);
    const body = (await request.json()) as Json;
    const requested = typeof body.key === "string" ? body.key : "";
    const key = requested.startsWith(`${uid}/`) ? requested : `${uid}/${requested.replace(/^\/+/, "")}`;
    if (!requested || key.split("/").some((part) => part === "..")) return bad("Missing or invalid file key.");
    const object = await env.MEDIA.head(key);
    if (object?.customMetadata?.ownerId === uid) await env.MEDIA.delete(key);
    return json({ ok: true }, 200, cors);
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

  // Scripture catalogue and indexed text search (replacement for search_verses RPC).
  if (path === "/v1/translations" && request.method === "GET") {
    const { results } = await db.prepare("SELECT id, name, language, license FROM translations ORDER BY name").all();
    return json({ translations: results ?? [] }, 200, cors);
  }
  if (path === "/v1/search/verses" && request.method === "GET") {
    const q = (url.searchParams.get("q") ?? "").trim().slice(0, 120);
    const translation = (url.searchParams.get("translation") ?? "KJV").slice(0, 32);
    if (q.length < 2) return bad("Search must contain at least two characters.");
    const { results } = await db.prepare(`SELECT book, chapter, verse, text FROM bible_verses WHERE translation_id = ? AND text LIKE ? ORDER BY book, chapter, verse LIMIT 100`).bind(translation, `%${q}%`).all();
    return json({ results: results ?? [] }, 200, cors);
  }

  // User-owned annotations. Table names and SQL fragments are fixed allow-list values.
  const annotation = path.match(/^\/v1\/(bookmarks|highlights|notes)$/);
  if (annotation) {
    const table = annotation[1] as "bookmarks" | "highlights" | "notes";
    if (request.method === "GET") {
      const itemType = url.searchParams.get("item_type"); const itemId = url.searchParams.get("item_id");
      const extra = itemType && itemId ? " AND item_type = ? AND item_id = ?" : "";
      const stmt = db.prepare(`SELECT * FROM ${table} WHERE user_id = ? AND product = 'tapestry' AND deleted_at IS NULL${extra} ORDER BY created_at DESC LIMIT 500`);
      const { results } = await (itemType && itemId ? stmt.bind(uid, itemType, itemId) : stmt.bind(uid)).all();
      return json({ [table]: results ?? [] }, 200, cors);
    }
    if (request.method === "POST") {
      const body = (await request.json()) as Json; const id = typeof body.id === "string" ? body.id : crypto.randomUUID();
      const itemType = String(body.item_type ?? "verse").slice(0, 40); const itemId = String(body.item_id ?? "").slice(0, 160);
      if (!itemId) return bad("item_id is required.");
      if (table === "bookmarks") await db.prepare(`INSERT INTO bookmarks (id,user_id,product,item_type,item_id,position_ms,label) VALUES (?,?, 'tapestry',?,?,?,?) ON CONFLICT(id) DO UPDATE SET position_ms=excluded.position_ms,label=excluded.label,deleted_at=NULL WHERE bookmarks.user_id=excluded.user_id`).bind(id,uid,itemType,itemId,Number(body.position_ms ?? 0),String(body.label ?? "").slice(0,160)).run();
      if (table === "highlights") await db.prepare(`INSERT INTO highlights (id,user_id,product,item_type,item_id,start_offset,end_offset,color,note) VALUES (?,?, 'tapestry',?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET start_offset=excluded.start_offset,end_offset=excluded.end_offset,color=excluded.color,note=excluded.note,deleted_at=NULL WHERE highlights.user_id=excluded.user_id`).bind(id,uid,itemType,itemId,Number(body.start_offset ?? 0),Number(body.end_offset ?? 0),String(body.color ?? "yellow").slice(0,24),String(body.note ?? "").slice(0,2000)).run();
      if (table === "notes") await db.prepare(`INSERT INTO notes (id,user_id,product,item_type,item_id,body) VALUES (?,?, 'tapestry',?,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body,updated_at=datetime('now'),deleted_at=NULL WHERE notes.user_id=excluded.user_id`).bind(id,uid,itemType,itemId,String(body.body ?? "").slice(0,10000)).run();
      return json({ id }, 201, cors);
    }
    if (request.method === "DELETE") { const id = url.searchParams.get("id"); if (!id) return bad("id is required."); await db.prepare(`UPDATE ${table} SET deleted_at=datetime('now') WHERE id=? AND user_id=? AND product='tapestry'`).bind(id,uid).run(); return json({ ok: true },200,cors); }
  }

  // Activity is stored in minutes; the API accepts seconds and normalizes at the boundary.
  if (path === "/v1/activity" && request.method === "GET") {
    const from = url.searchParams.get("from") ?? "0000-01-01";
    const { results } = await db.prepare("SELECT day, minutes, sessions FROM activity_days WHERE user_id=? AND product='tapestry' AND day>=? ORDER BY day").bind(uid,from).all();
    return json({ days: results ?? [] },200,cors);
  }
  if (path === "/v1/activity" && request.method === "POST") {
    const body = (await request.json()) as Json; const day = String(body.day ?? ""); const seconds = Number(body.seconds ?? 0);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(seconds) || seconds < 0 || seconds > 86400) return bad("Invalid activity day or duration.");
    await db.prepare(`INSERT INTO activity_days(user_id,product,day,minutes,sessions) VALUES(?,'tapestry',?,?,?) ON CONFLICT(user_id,product,day) DO UPDATE SET minutes=activity_days.minutes+excluded.minutes,sessions=activity_days.sessions+excluded.sessions`).bind(uid,day,seconds/60,Number(body.sessions ?? 1)).run();
    return json({ ok: true },200,cors);
  }

  // Listening history.
  if (path === "/v1/listening-sessions" && request.method === "POST") {
    const body = (await request.json()) as Json; const id = typeof body.id === "string" ? body.id : crypto.randomUUID();
    await db.prepare("INSERT INTO listening_sessions(id,user_id,product,item_type,item_id,started_at,ended_at,duration_ms) VALUES(?,?,'tapestry',?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET ended_at=excluded.ended_at,duration_ms=excluded.duration_ms WHERE listening_sessions.user_id=excluded.user_id").bind(id,uid,body.item_type ?? null,body.item_id ?? null,body.started_at ?? new Date().toISOString(),body.ended_at ?? null,Number(body.duration_ms ?? 0)).run();
    return json({ id },201,cors);
  }
  if (path === "/v1/listening-sessions" && request.method === "GET") { const { results } = await db.prepare("SELECT * FROM listening_sessions WHERE user_id=? AND product='tapestry' ORDER BY started_at DESC LIMIT 200").bind(uid).all(); return json({ sessions: results ?? [] },200,cors); }

  // Vault membership is checked on every read/write; a caller cannot use another user's vault id.
  if (path === "/v1/vaults" && request.method === "GET") {
    const { results } = await db.prepare("SELECT DISTINCT v.id,v.name,v.join_code,v.owner_id,v.created_at FROM vaults v LEFT JOIN vault_members m ON m.vault_id=v.id WHERE v.product='tapestry' AND (v.owner_id=? OR m.user_id=?) ORDER BY v.created_at DESC").bind(uid,uid).all();
    return json({ vaults: results ?? [] },200,cors);
  }
  if (path === "/v1/vaults" && request.method === "POST") {
    const body = (await request.json()) as Json; const id=crypto.randomUUID(); const code=crypto.randomUUID().replace(/-/g,"").slice(0,8).toUpperCase();
    await db.prepare("INSERT INTO vaults(id,owner_id,product,name,join_code) VALUES(?,?,'tapestry',?,?)").bind(id,uid,String(body.name ?? "Vault").slice(0,100),code).run();
    await db.prepare("INSERT INTO vault_members(vault_id,user_id,role) VALUES(?,?,'owner')").bind(id,uid).run();
    return json({ id, join_code: code },201,cors);
  }
  if (path === "/v1/vaults/items" && request.method === "POST") {
    const body=(await request.json()) as Json; const vaultId=String(body.vault_id ?? "");
    const member=await db.prepare("SELECT 1 AS ok FROM vault_members WHERE vault_id=? AND user_id=?").bind(vaultId,uid).first(); if(!member) return json({error:"not_found"},404,cors);
    const id=crypto.randomUUID(); await db.prepare("INSERT INTO vault_items(id,vault_id,user_id,item_type,item_id,title) VALUES(?,?,?,?,?,?)").bind(id,vaultId,uid,String(body.item_type ?? "verse"),String(body.item_id ?? ""),String(body.title ?? "").slice(0,200)).run(); return json({id},201,cors);
  }
  if (path === "/v1/vaults/comments" && request.method === "POST") {
    const body=(await request.json()) as Json; const vaultId=String(body.vault_id ?? ""); const member=await db.prepare("SELECT 1 AS ok FROM vault_members WHERE vault_id=? AND user_id=?").bind(vaultId,uid).first(); if(!member) return json({error:"not_found"},404,cors);
    const id=crypto.randomUUID(); await db.prepare("INSERT INTO vault_comments(id,vault_id,user_id,body) VALUES(?,?,?,?)").bind(id,vaultId,uid,String(body.body ?? "").slice(0,4000)).run(); return json({id},201,cors);
  }

  return json({ error: "not_found", message: `No product route for ${path}` }, 404, cors);
}
