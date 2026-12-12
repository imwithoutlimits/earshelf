/**
 * Product data routes for Earshelf.
 * All routes require a valid Better Auth session.
 * Authorization: every query is scoped to session.user.id.
 */
import type { AuthInstance } from "../auth";
import type { ProductEnv } from "../db/client";

type Json = Record<string, unknown>;

async function requireUser(auth: AuthInstance, request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session?.user?.id) {
    return null;
  }
  return session.user;
}

function json(data: unknown, status = 200, headers: HeadersInit = {}) {
  return Response.json(data, { status, headers });
}

function bad(message: string, status = 400) {
  return json({ error: "bad_request", message }, status);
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
  const db = env.EARSHELF_DB;

  // ── Preferences ──────────────────────────────────────────
  if (path === "/v1/preferences" && request.method === "GET") {
    const row = await db
      .prepare(`SELECT prefs FROM user_preferences WHERE user_id = ? AND product = 'earshelf'`)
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
         VALUES (?, 'earshelf', ?, datetime('now'))
         ON CONFLICT(user_id, product) DO UPDATE SET prefs = excluded.prefs, updated_at = datetime('now')`
      )
      .bind(uid, prefs)
      .run();
    return json({ ok: true }, 200, cors);
  }

  // ── Entitlements ─────────────────────────────────────────
  if (path === "/v1/entitlements" && request.method === "GET") {
    const row = await db
      .prepare(
        `SELECT plan, active, expires_at, source FROM entitlements WHERE user_id = ? AND product = 'earshelf'`
      )
      .bind(uid)
      .first<{ plan: string; active: number; expires_at: string | null; source: string | null }>();
    return json(
      {
        plan: row?.plan ?? "free",
        active: !!(row?.active),
        expires_at: row?.expires_at ?? null,
        source: row?.source ?? null,
      },
      200,
      cors
    );
  }

  // ── Documents ────────────────────────────────────────────
  if (path === "/v1/documents" && request.method === "GET") {
    const { results } = await db
      .prepare(
        `SELECT id, title, author, source_type, language, status, reading_mode, tags,
                word_count, duration_min, cover_path, content_path, last_played_at,
                created_at, updated_at
         FROM documents WHERE user_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 200`
      )
      .bind(uid)
      .all();
    return json({ documents: results ?? [] }, 200, cors);
  }

  if (path === "/v1/documents" && request.method === "POST") {
    const body = (await request.json()) as Json;
    const id = (body.id as string) || crypto.randomUUID();
    await db
      .prepare(
        `INSERT INTO documents (
           id, user_id, title, author, source_type, language, status, reading_mode, tags,
           word_count, duration_min, cover_path, content_path, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
         ON CONFLICT(id) DO UPDATE SET
           title = excluded.title,
           author = excluded.author,
           status = excluded.status,
           reading_mode = excluded.reading_mode,
           tags = excluded.tags,
           word_count = excluded.word_count,
           duration_min = excluded.duration_min,
           cover_path = excluded.cover_path,
           content_path = excluded.content_path,
           updated_at = datetime('now')`
      )
      .bind(
        id,
        uid,
        body.title ?? "Untitled",
        body.author ?? null,
        body.source_type ?? "upload",
        body.language ?? null,
        body.status ?? "queued",
        body.reading_mode ?? "clean",
        JSON.stringify(body.tags ?? []),
        body.word_count ?? null,
        body.duration_min ?? null,
        body.cover_path ?? null,
        body.content_path ?? null
      )
      .run();
    return json({ id }, 200, cors);
  }

  if (path.startsWith("/v1/documents/") && request.method === "DELETE") {
    const id = path.split("/").pop()!;
    await db
      .prepare(`UPDATE documents SET deleted_at = datetime('now') WHERE id = ? AND user_id = ?`)
      .bind(id, uid)
      .run();
    return json({ ok: true }, 200, cors);
  }

  // ── Wells ────────────────────────────────────────────────
  if (path === "/v1/wells" && request.method === "GET") {
    const { results } = await db
      .prepare(
        `SELECT id, name, kind, smart_rule, voice_id, created_at, updated_at
         FROM wells WHERE user_id = ? AND product = 'earshelf' AND deleted_at IS NULL`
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
        `INSERT INTO wells (id, user_id, product, name, kind, smart_rule, voice_id, created_at, updated_at)
         VALUES (?, ?, 'earshelf', ?, ?, ?, ?, datetime('now'), datetime('now'))
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name, kind = excluded.kind, smart_rule = excluded.smart_rule,
           voice_id = excluded.voice_id, updated_at = datetime('now'), deleted_at = NULL`
      )
      .bind(id, uid, body.name ?? "Well", body.kind ?? null, body.smart_rule ?? null, body.voice_id ?? null)
      .run();
    return json({ id }, 200, cors);
  }

  // ── Playback progress ────────────────────────────────────
  if (path === "/v1/playback" && request.method === "POST") {
    const body = (await request.json()) as Json;
    await db
      .prepare(
        `INSERT INTO playback_progress (user_id, product, item_type, item_id, position_ms, duration_ms, updated_at)
         VALUES (?, 'earshelf', ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(user_id, product, item_type, item_id) DO UPDATE SET
           position_ms = excluded.position_ms,
           duration_ms = excluded.duration_ms,
           updated_at = datetime('now')`
      )
      .bind(uid, body.item_type ?? "document", body.item_id, body.position_ms ?? 0, body.duration_ms ?? null)
      .run();
    return json({ ok: true }, 200, cors);
  }

  // ── Private R2 media: every key is forcibly scoped to the authenticated user.
  if (path === "/v1/files/upload" && request.method === "POST") {
    if (!env.MEDIA) return json({ error: "storage_unavailable" }, 503, cors);
    const requested = url.searchParams.get("key") ?? "";
    const key = requested.replace(/^\/+/, "");
    if (!key || key.length > 500 || key.split("/").some((part) => !part || part === "." || part === "..") || key.includes("\\")) return bad("Missing or invalid file key.");
    const length = Number(request.headers.get("Content-Length") ?? 0);
    if (length > 50 * 1024 * 1024) return bad("File exceeds the 50 MB upload limit.", 413);
    const fullKey = `${uid}/${key}`;
    const contentType = request.headers.get("Content-Type") ?? "application/octet-stream";
    await env.MEDIA.put(fullKey, request.body, { httpMetadata: { contentType }, customMetadata: { ownerId: uid, product: "earshelf" } });
    return json({ key }, 201, cors);
  }

  if (path === "/v1/files/download" && request.method === "GET") {
    if (!env.MEDIA) return json({ error: "storage_unavailable" }, 503, cors);
    const requested = url.searchParams.get("key") ?? "";
    const key = requested.startsWith(`${uid}/`) ? requested : `${uid}/${requested.replace(/^\/+/, "")}`;
    if (!requested || key.split("/").some((part) => part === "..")) return bad("Missing or invalid file key.");
    const object = await env.MEDIA.get(key);
    if (!object || object.customMetadata?.ownerId !== uid) return json({ error: "not_found" }, 404, cors);
    const headers = new Headers(cors);
    object.writeHttpMetadata(headers);
    headers.set("ETag", object.httpEtag);
    headers.set("Cache-Control", "private, no-store");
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

  // ── Profile ──────────────────────────────────────────────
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

  // ── Research (list / create project) ─────────────────────
  if (path === "/v1/research/projects" && request.method === "GET") {
    const { results } = await db
      .prepare(
        `SELECT id, title, topic, status, created_at, updated_at
         FROM research_projects WHERE user_id = ? ORDER BY updated_at DESC LIMIT 50`
      )
      .bind(uid)
      .all();
    return json({ projects: results ?? [] }, 200, cors);
  }

  if (path === "/v1/research/projects" && request.method === "POST") {
    const body = (await request.json()) as Json;
    const id = crypto.randomUUID();
    await db
      .prepare(
        `INSERT INTO research_projects (id, user_id, product, title, topic, status, created_at, updated_at)
         VALUES (?, ?, 'earshelf', ?, ?, 'active', datetime('now'), datetime('now'))`
      )
      .bind(id, uid, body.title ?? "Research", body.topic ?? null)
      .run();
    return json({ id }, 200, cors);
  }

  // ── Vaults (list / create) ───────────────────────────────
  if (path === "/v1/vaults" && request.method === "GET") {
    const { results } = await db
      .prepare(
        `SELECT v.id, v.name, v.join_code, v.created_at
         FROM vaults v
         LEFT JOIN vault_members m ON m.vault_id = v.id
         WHERE v.owner_id = ? OR m.user_id = ?
         GROUP BY v.id`
      )
      .bind(uid, uid)
      .all();
    return json({ vaults: results ?? [] }, 200, cors);
  }

  if (path === "/v1/vaults" && request.method === "POST") {
    const body = (await request.json()) as Json;
    const id = crypto.randomUUID();
    const code = Math.random().toString(36).slice(2, 8).toUpperCase();
    await db
      .prepare(
        `INSERT INTO vaults (id, owner_id, product, name, join_code, created_at, updated_at)
         VALUES (?, ?, 'earshelf', ?, ?, datetime('now'), datetime('now'))`
      )
      .bind(id, uid, body.name ?? "Vault", code)
      .run();
    await db
      .prepare(
        `INSERT INTO vault_members (vault_id, user_id, role, joined_at) VALUES (?, ?, 'owner', datetime('now'))`
      )
      .bind(id, uid)
      .run();
    return json({ id, join_code: code }, 200, cors);
  }

  // Annotations use a strict allow-list; user_id and product always come from the session.
  const annotation = path.match(/^\/v1\/(bookmarks|highlights|notes)$/);
  if (annotation) {
    const table = annotation[1] as "bookmarks" | "highlights" | "notes";
    if (request.method === "GET") {
      const itemType=url.searchParams.get("item_type"), itemId=url.searchParams.get("item_id");
      const extra=itemType && itemId ? " AND item_type=? AND item_id=?" : "";
      const stmt=db.prepare(`SELECT * FROM ${table} WHERE user_id=? AND product='earshelf' AND deleted_at IS NULL${extra} ORDER BY created_at DESC LIMIT 500`);
      const {results}=await (itemType && itemId ? stmt.bind(uid,itemType,itemId) : stmt.bind(uid)).all(); return json({[table]:results ?? []},200,cors);
    }
    if (request.method === "POST") {
      const b=(await request.json()) as Json; const id=typeof b.id === "string" ? b.id : crypto.randomUUID(); const type=String(b.item_type ?? "document").slice(0,40); const item=String(b.item_id ?? "").slice(0,160); if(!item) return bad("item_id is required.");
      if(table==="bookmarks") await db.prepare(`INSERT INTO bookmarks(id,user_id,product,item_type,item_id,position_ms,label) VALUES(?,?,'earshelf',?,?,?,?) ON CONFLICT(id) DO UPDATE SET position_ms=excluded.position_ms,label=excluded.label,deleted_at=NULL WHERE bookmarks.user_id=excluded.user_id`).bind(id,uid,type,item,Number(b.position_ms ?? 0),String(b.label ?? "").slice(0,160)).run();
      if(table==="highlights") await db.prepare(`INSERT INTO highlights(id,user_id,product,item_type,item_id,start_offset,end_offset,color,note) VALUES(?,?,'earshelf',?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET start_offset=excluded.start_offset,end_offset=excluded.end_offset,color=excluded.color,note=excluded.note,deleted_at=NULL WHERE highlights.user_id=excluded.user_id`).bind(id,uid,type,item,Number(b.start_offset ?? 0),Number(b.end_offset ?? 0),String(b.color ?? "yellow").slice(0,24),String(b.note ?? "").slice(0,2000)).run();
      if(table==="notes") await db.prepare(`INSERT INTO notes(id,user_id,product,item_type,item_id,body) VALUES(?,?,'earshelf',?,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body,updated_at=datetime('now'),deleted_at=NULL WHERE notes.user_id=excluded.user_id`).bind(id,uid,type,item,String(b.body ?? "").slice(0,10000)).run();
      return json({id},201,cors);
    }
    if(request.method==="DELETE") { const id=url.searchParams.get("id"); if(!id) return bad("id is required."); await db.prepare(`UPDATE ${table} SET deleted_at=datetime('now') WHERE id=? AND user_id=? AND product='earshelf'`).bind(id,uid).run(); return json({ok:true},200,cors); }
  }

  // Activity API normalizes the frontend's seconds to the D1 schema's minutes.
  if(path==="/v1/activity" && request.method==="GET") { const from=url.searchParams.get("from") ?? "0000-01-01"; const {results}=await db.prepare("SELECT day,minutes,sessions FROM activity_days WHERE user_id=? AND product='earshelf' AND day>=? ORDER BY day").bind(uid,from).all(); return json({days:results ?? []},200,cors); }
  if(path==="/v1/activity" && request.method==="POST") { const b=(await request.json()) as Json; const day=String(b.day ?? ""); const seconds=Number(b.seconds ?? 0); if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(seconds)||seconds<0||seconds>86400) return bad("Invalid activity day or duration."); await db.prepare(`INSERT INTO activity_days(user_id,product,day,minutes,sessions) VALUES(?,'earshelf',?,?,?) ON CONFLICT(user_id,product,day) DO UPDATE SET minutes=activity_days.minutes+excluded.minutes,sessions=activity_days.sessions+excluded.sessions`).bind(uid,day,seconds/60,Number(b.sessions ?? 1)).run(); return json({ok:true},200,cors); }

  if(path==="/v1/playback" && request.method==="GET") { const {results}=await db.prepare("SELECT item_type,item_id,position_ms,duration_ms,updated_at FROM playback_progress WHERE user_id=? AND product='earshelf'").bind(uid).all(); return json({progress:results ?? []},200,cors); }
  if(path==="/v1/well-items" && request.method==="GET") { const wellId=url.searchParams.get("well_id"); if(!wellId) return bad("well_id is required."); const {results}=await db.prepare("SELECT wi.* FROM well_items wi JOIN wells w ON w.id=wi.well_id WHERE wi.well_id=? AND wi.user_id=? AND w.user_id=? AND w.product='earshelf' AND wi.deleted_at IS NULL ORDER BY wi.position").bind(wellId,uid,uid).all(); return json({items:results ?? []},200,cors); }
  if(path==="/v1/well-items" && request.method==="POST") { const b=(await request.json()) as Json; const wellId=String(b.well_id ?? ""); const own=await db.prepare("SELECT 1 AS ok FROM wells WHERE id=? AND user_id=? AND product='earshelf'").bind(wellId,uid).first(); if(!own) return json({error:"not_found"},404,cors); const id=typeof b.id==="string"?b.id:crypto.randomUUID(); await db.prepare("INSERT INTO well_items(id,well_id,user_id,item_type,item_id,position) VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET position=excluded.position,deleted_at=NULL WHERE well_items.user_id=excluded.user_id").bind(id,wellId,uid,String(b.item_type ?? "document"),String(b.item_id ?? ""),Number(b.position ?? 0)).run(); return json({id},201,cors); }

  return json({ error: "not_found", message: `No product route for ${path}` }, 404, cors);
}
