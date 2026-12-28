import { handleSocial } from "../social";
/**
 * Product data routes for Earshelf.
 * All routes require a valid Better Auth session.
 * Authorization: every query is scoped to session.user.id.
 */
import type { AuthInstance } from "../auth";
import type { ProductEnv } from "../db/client";
import { resolvePlan, type Plan } from "../../../../packages/billing/src/trial.ts";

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
  const social = await handleSocial(request, env, auth, (env as any).SHARED_DB, user as any, path, cors);
  if (social) return social;
  const db = env.EARSHELF_DB;
  const sharedDb = (env as any).SHARED_DB || db;

  // ── Offline sync contract (D1 rows + private R2 document payloads) ──
  const syncTables = new Set([
    "documents", "wells", "well_items", "playback_progress", "bookmarks",
    "highlights", "notes", "review_cards", "document_pronunciations",
  ]);
  const syncPath = path.match(/^\/v1\/sync\/([a-z_]+)$/);
  if (syncPath && syncTables.has(syncPath[1])) {
    const table = syncPath[1];
    if (request.method === "GET") {
      const productScoped = !["documents", "well_items", "document_pronunciations"].includes(table);
      const offset = Math.max(0, Math.min(1_000_000, Number(url.searchParams.get("offset") ?? 0) || 0));
      const query = table === "well_items"
        ? `SELECT * FROM well_items WHERE user_id = ? AND well_id IN (SELECT id FROM wells WHERE user_id = ? AND product = 'earshelf') ORDER BY updated_at ASC LIMIT 5000 OFFSET ?`
        : `SELECT * FROM ${table} WHERE user_id = ?${productScoped ? " AND product = 'earshelf'" : ""} ORDER BY updated_at ASC LIMIT 5000 OFFSET ?`;
      const statement = db.prepare(query);
      const { results } = await (table === "well_items" ? statement.bind(uid, uid, offset) : statement.bind(uid, offset))
        .all<Record<string, unknown>>();
      const records = (results ?? []).map((row) => {
        let stored: Record<string, unknown> = {};
        if (typeof row.sync_data === "string") {
          try { stored = JSON.parse(row.sync_data) as Record<string, unknown>; } catch { stored = {}; }
        }
        return { ...stored, ...row, sync_data: undefined };
      });
      return json({ records }, 200, cors);
    }
    if (request.method === "POST") {
      const body = (await request.json()) as { records?: Array<{ id?: string; deleted?: boolean; data?: Json }> };
      if (!Array.isArray(body.records) || body.records.length < 1 || body.records.length > 100) return json({ error: "bad_request", message: "Provide between 1 and 100 sync records." }, 400, cors);
      for (const record of body.records) {
        const id = String(record.id ?? "");
        if (!id || id.length > 200) return json({ error: "bad_request", message: "Each sync record requires a valid id." }, 400, cors);
        const data = record.data ?? {};
        const packed = JSON.stringify(data);
        const deleted = !!record.deleted || !!data.deleted_at;
        const timestamp = typeof data.updated_at === "string" ? data.updated_at : new Date().toISOString();
        if (deleted) {
          if (table === "documents") {
            const objects = await env.MEDIA.list({ prefix: `originals/${uid}/${id}/`, limit: 1000 });
            if (objects.objects.length) await env.MEDIA.delete(objects.objects.map((object) => object.key));
          }
          if (table === "playback_progress") {
            await db.prepare("DELETE FROM playback_progress WHERE user_id = ? AND product = 'earshelf' AND item_id = ?").bind(uid, id).run();
          } else {
            const productScoped = !["documents", "well_items", "document_pronunciations"].includes(table);
            // A stale delete must not destroy a newer edit made on another device.
            await db.prepare(`UPDATE ${table} SET deleted_at = datetime('now'), updated_at = ?, sync_data = ? WHERE id = ? AND user_id = ?${productScoped ? " AND product = 'earshelf'" : ""} AND (updated_at IS NULL OR datetime(updated_at) <= datetime(?))`)
              .bind(timestamp, packed, id, uid, timestamp).run();
          }
          continue;
        }
        if (table === "documents") {
          await db.prepare(`INSERT INTO documents (id,user_id,title,author,source_type,language,word_count,page_count,duration_min,status,reading_mode,tags,last_played_at,content_path,created_at,updated_at,sync_data)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,author=excluded.author,source_type=excluded.source_type,language=excluded.language,word_count=excluded.word_count,page_count=excluded.page_count,duration_min=excluded.duration_min,status=excluded.status,reading_mode=excluded.reading_mode,tags=excluded.tags,last_played_at=excluded.last_played_at,content_path=excluded.content_path,updated_at=excluded.updated_at,sync_data=excluded.sync_data,deleted_at=NULL WHERE documents.user_id=excluded.user_id`)
            .bind(id,uid,data.title ?? "Untitled",data.author ?? null,data.source_type ?? "upload",data.language ?? null,data.word_count ?? 0,data.page_count ?? null,data.duration_min ?? 0,data.status ?? "ready",data.reading_mode ?? "clean",JSON.stringify(data.tags ?? []),data.last_played_at ?? null,data.content_path ?? null,data.created_at ?? timestamp,timestamp,packed).run();
        } else if (table === "wells") {
          await db.prepare(`INSERT INTO wells (id,user_id,product,name,kind,smart_rule,voice_id,created_at,updated_at,sync_data) VALUES (?,?, 'earshelf',?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,kind=excluded.kind,smart_rule=excluded.smart_rule,voice_id=excluded.voice_id,updated_at=excluded.updated_at,sync_data=excluded.sync_data,deleted_at=NULL WHERE wells.user_id=excluded.user_id AND wells.product='earshelf'`)
            .bind(id,uid,data.name ?? "Well",data.kind ?? null,JSON.stringify(data.smart_rule ?? null),data.voice_id ?? null,data.created_at ?? timestamp,timestamp,packed).run();
        } else if (table === "well_items") {
          const parent = await db.prepare("SELECT id FROM wells WHERE id = ? AND user_id = ? AND product = 'earshelf' AND deleted_at IS NULL").bind(data.well_id, uid).first();
          if (!parent) return json({ error: "conflict", message: "The target well does not belong to this account." }, 409, cors);
          if (data.item_type === "document") {
            const document = await db.prepare("SELECT id FROM documents WHERE id = ? AND user_id = ? AND deleted_at IS NULL").bind(data.item_id, uid).first();
            if (!document) return json({ error: "conflict", message: "The target document does not belong to this account." }, 409, cors);
          }
          await db.prepare(`INSERT INTO well_items (id,well_id,user_id,item_type,item_id,position,created_at,updated_at,sync_data) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET well_id=excluded.well_id,item_type=excluded.item_type,item_id=excluded.item_id,position=excluded.position,updated_at=excluded.updated_at,sync_data=excluded.sync_data,deleted_at=NULL WHERE well_items.user_id=excluded.user_id`)
            .bind(id,data.well_id,uid,data.item_type ?? "document",data.item_id ?? id,data.position ?? 0,timestamp,timestamp,packed).run();
        } else if (table === "playback_progress") {
          if ((data.item_type ?? "document") === "document") {
            const document = await db.prepare("SELECT id FROM documents WHERE id = ? AND user_id = ? AND deleted_at IS NULL").bind(data.item_id ?? id, uid).first();
            if (!document) return json({ error: "conflict", message: "The target document does not belong to this account." }, 409, cors);
          }
          await db.prepare(`INSERT INTO playback_progress (user_id,product,item_type,item_id,position_ms,duration_ms,updated_at,sync_data) VALUES (?,'earshelf',?,?,?,?,?,?) ON CONFLICT(user_id,product,item_type,item_id) DO UPDATE SET position_ms=excluded.position_ms,duration_ms=excluded.duration_ms,updated_at=excluded.updated_at,sync_data=excluded.sync_data`)
            .bind(uid,data.item_type ?? "document",data.item_id ?? id,data.utterance_index ?? 0,data.total ?? null,timestamp,packed).run();
        } else if (table === "bookmarks") {
          if ((data.item_type ?? "document") === "document") {
            const document = await db.prepare("SELECT id FROM documents WHERE id = ? AND user_id = ? AND deleted_at IS NULL").bind(data.item_id ?? "", uid).first();
            if (!document) return json({ error: "conflict", message: "The target document does not belong to this account." }, 409, cors);
          }
          await db.prepare(`INSERT INTO bookmarks (id,user_id,product,item_type,item_id,label,created_at,updated_at,sync_data) VALUES (?,?,'earshelf',?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET item_type=excluded.item_type,item_id=excluded.item_id,label=excluded.label,updated_at=excluded.updated_at,sync_data=excluded.sync_data,deleted_at=NULL WHERE bookmarks.user_id=excluded.user_id AND bookmarks.product='earshelf' AND (bookmarks.updated_at IS NULL OR datetime(bookmarks.updated_at) <= datetime(excluded.updated_at)) AND (bookmarks.deleted_at IS NULL OR datetime(bookmarks.deleted_at) <= datetime(excluded.updated_at))`)
            .bind(id,uid,data.item_type ?? "document",data.item_id ?? "",data.label ?? null,data.created_at ?? timestamp,timestamp,packed).run();
        } else if (table === "highlights") {
          if ((data.item_type ?? "document") === "document") {
            const document = await db.prepare("SELECT id FROM documents WHERE id = ? AND user_id = ? AND deleted_at IS NULL").bind(data.item_id ?? "", uid).first();
            if (!document) return json({ error: "conflict", message: "The target document does not belong to this account." }, 409, cors);
          }
          await db.prepare(`INSERT INTO highlights (id,user_id,product,item_type,item_id,color,note,created_at,updated_at,sync_data) VALUES (?,?,'earshelf',?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET item_type=excluded.item_type,item_id=excluded.item_id,color=excluded.color,note=excluded.note,updated_at=excluded.updated_at,sync_data=excluded.sync_data,deleted_at=NULL WHERE highlights.user_id=excluded.user_id AND highlights.product='earshelf' AND (highlights.updated_at IS NULL OR datetime(highlights.updated_at) <= datetime(excluded.updated_at)) AND (highlights.deleted_at IS NULL OR datetime(highlights.deleted_at) <= datetime(excluded.updated_at))`)
            .bind(id,uid,data.item_type ?? "document",data.item_id ?? "",data.color ?? null,data.text ?? null,data.created_at ?? timestamp,timestamp,packed).run();
        } else if (table === "notes") {
          if ((data.item_type ?? "document") === "document") {
            const document = await db.prepare("SELECT id FROM documents WHERE id = ? AND user_id = ? AND deleted_at IS NULL").bind(data.item_id ?? "", uid).first();
            if (!document) return json({ error: "conflict", message: "The target document does not belong to this account." }, 409, cors);
          }
          await db.prepare(`INSERT INTO notes (id,user_id,product,item_type,item_id,body,created_at,updated_at,sync_data) VALUES (?,?,'earshelf',?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET item_type=excluded.item_type,item_id=excluded.item_id,body=excluded.body,updated_at=excluded.updated_at,sync_data=excluded.sync_data,deleted_at=NULL WHERE notes.user_id=excluded.user_id AND notes.product='earshelf' AND (notes.updated_at IS NULL OR datetime(notes.updated_at) <= datetime(excluded.updated_at)) AND (notes.deleted_at IS NULL OR datetime(notes.deleted_at) <= datetime(excluded.updated_at))`)
            .bind(id,uid,data.item_type ?? "document",data.item_id ?? "",data.body ?? "",data.created_at ?? timestamp,timestamp,packed).run();
        } else if (table === "review_cards") {
          const documentId = data.item_id ?? data.document_id;
          if (documentId) {
            const document = await db.prepare("SELECT id FROM documents WHERE id = ? AND user_id = ? AND deleted_at IS NULL").bind(documentId, uid).first();
            if (!document) return json({ error: "conflict", message: "The target document does not belong to this account." }, 409, cors);
          }
          await db.prepare(`INSERT INTO review_cards (id,user_id,product,item_type,item_id,front,back,due_at,ease,interval_days,reps,created_at,updated_at,sync_data) VALUES (?,?,'earshelf',?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET item_type=excluded.item_type,item_id=excluded.item_id,front=excluded.front,back=excluded.back,due_at=excluded.due_at,ease=excluded.ease,interval_days=excluded.interval_days,reps=excluded.reps,updated_at=excluded.updated_at,sync_data=excluded.sync_data,deleted_at=NULL WHERE review_cards.user_id=excluded.user_id AND review_cards.product='earshelf'`)
            .bind(id,uid,data.item_type ?? "document",data.item_id ?? data.document_id ?? "",data.front ?? "",data.back ?? "",data.due_at ?? timestamp,data.ease ?? 2.5,data.interval_days ?? 0,data.reps ?? 0,data.created_at ?? timestamp,timestamp,packed).run();
        } else if (table === "document_pronunciations") {
          if (data.document_id) {
            const parent = await db.prepare("SELECT id FROM documents WHERE id = ? AND user_id = ? AND deleted_at IS NULL").bind(data.document_id, uid).first();
            if (!parent) return json({ error: "conflict", message: "The target document does not belong to this account." }, 409, cors);
          }
          await db.prepare(`INSERT INTO document_pronunciations (id,document_id,user_id,word,ipa,respelling,created_at,updated_at,sync_data) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET document_id=excluded.document_id,word=excluded.word,ipa=excluded.ipa,respelling=excluded.respelling,updated_at=excluded.updated_at,sync_data=excluded.sync_data,deleted_at=NULL WHERE document_pronunciations.user_id=excluded.user_id`)
            .bind(id,data.document_id ?? "",uid,data.word ?? "",data.ipa ?? null,data.respelling ?? null,timestamp,timestamp,packed).run();
        }
      }
      return json({ ok: true, count: body.records.length }, 200, cors);
    }
    return json({ error: "method_not_allowed" }, 405, cors);
  }

  // ── Preferences ──────────────────────────────────────────
  if (path === "/v1/preferences" && request.method === "GET") {
    const row = await sharedDb
      .prepare(`SELECT prefs FROM user_preferences WHERE user_id = ? AND product = 'earshelf'`)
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
         VALUES (?, 'earshelf', ?, datetime('now'))
         ON CONFLICT(user_id, product) DO UPDATE SET prefs = excluded.prefs, updated_at = datetime('now')`
      )
      .bind(uid, prefs)
      .run();
    return json({ ok: true }, 200, cors);
  }

  // ── Server-authoritative plan and trial contract ───────────
  if (path === "/v1/plan" && request.method === "GET") {
    const requestedProduct = url.searchParams.get("product") ?? "earshelf";
    if (requestedProduct !== "earshelf") return bad("Unknown product.", 400);
    const [entitlement, trial] = await Promise.all([
      sharedDb.prepare(
        "SELECT plan, active, expires_at FROM entitlements WHERE user_id = ? AND product = 'earshelf'"
      ).bind(uid).first<{ plan: string; active: number; expires_at: string | null }>(),
      sharedDb.prepare(
        "SELECT plan, started_at, ends_at FROM trials WHERE user_id = ? AND product = 'earshelf'"
      ).bind(uid).first<{ plan: string; started_at: string; ends_at: string }>(),
    ]);
    const info = resolvePlan(
      entitlement ? { plan: entitlement.plan as Plan, active: !!entitlement.active, expiresAt: entitlement.expires_at } : null,
      trial ? { plan: trial.plan as Plan, startedAt: trial.started_at, endsAt: trial.ends_at } : null
    );
    return json(info, 200, cors);
  }

  // ── Entitlements ─────────────────────────────────────────
  if (path === "/v1/entitlements" && request.method === "GET") {
    const row = await sharedDb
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

  // ── Profile ──────────────────────────────────────────────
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

  // ── R2 file upload (multipart or raw) ────────────────────
  if (path === "/v1/files/upload" && request.method === "POST") {
    const key = url.searchParams.get("key");
    if (!key || key.includes("..")) return bad("Missing or invalid key", 400);
    const fullKey = `originals/${uid}/${key.replace(/^\//, "")}`;
    const contentType = request.headers.get("Content-Type") ?? "application/octet-stream";
    const contentEncoding = request.headers.get("Content-Encoding");
    const httpMetadata: R2HTTPMetadata = { contentType };
    // Only preserve the encoding the client-side sync writer explicitly supports.
    if (contentEncoding === "gzip") httpMetadata.contentEncoding = "gzip";
    await env.MEDIA.put(fullKey, request.body, { httpMetadata });
    return json({ path: fullKey }, 200, cors);
  }

  if (path === "/v1/files/download" && request.method === "GET") {
    const key = url.searchParams.get("key");
    if (!key || key.includes("..")) return bad("Missing or invalid key", 400);
    const ownPrefix = `originals/${uid}/`;
    const fullKey = key.startsWith(ownPrefix) ? key : `${ownPrefix}${key.replace(/^\//, "")}`;
    const object = await env.MEDIA.get(fullKey);
    if (!object) return json({ error: "not_found", message: "File not found." }, 404, cors);
    const headers = new Headers(cors);
    object.writeHttpMetadata(headers);
    headers.set("ETag", object.httpEtag);
    headers.set("Cache-Control", "private, max-age=300");
    return new Response(object.body, { status: 200, headers });
  }

  if (path === "/v1/files/sign" && request.method === "GET") {
    const key = url.searchParams.get("key");
    if (!key) return bad("Missing key");
    // R2 public URL pattern depends on how the bucket is exposed.
    // For private buckets use a Worker-signed download route instead.
    const ownPrefix = `originals/${uid}/`;
    const object = await env.MEDIA.head(key.startsWith(ownPrefix) ? key : `${ownPrefix}${key.replace(/^\//, "")}`);
    if (!object) return json({ error: "not_found" }, 404, cors);
    return json({ key: object.key, size: object.size, etag: object.etag }, 200, cors);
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

  return json({ error: "not_found", message: `No product route for ${path}` }, 404, cors);
}
