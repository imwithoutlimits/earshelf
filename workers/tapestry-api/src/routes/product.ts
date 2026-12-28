import { handleSocial } from "../social";
/**
 * Product data routes for WellGems.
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
  if (!path.startsWith("/v1/") && !path.startsWith("/api/scripture")) return null;

  const db = env.TAPESTRY_DB;
  const sharedDb = (env as any).SHARED_DB || db;

  // Legacy WellGems Scripture API compatibility. Bible passage reads use the
  // imported D1 WEB text; personal entries are stored as WellGems highlights.
  const scriptureTranslation = (value: string | null) => {
    const requested = (value || "WEB").trim();
    return /^(web|world english bible|engwebp)$/i.test(requested) ? "engwebp" : requested;
  };

  if (path === "/api/scripture/passage" && request.method === "GET") {
    const bookName = (url.searchParams.get("book") || "").trim();
    const chapter = Number(url.searchParams.get("chapter") || 0);
    const translation = scriptureTranslation(url.searchParams.get("translation"));
    if (!bookName || !Number.isInteger(chapter) || chapter < 1) {
      return json({ error: "bad_request", message: "A valid book and chapter are required." }, 400, cors);
    }
    const book = await db.prepare(
      "SELECT n, code, name, chapters FROM bible_books WHERE lower(name) = lower(?) OR lower(code) = lower(?)"
    ).bind(bookName, bookName).first<{ n: number; code: string; name: string; chapters: number }>();
    if (!book || chapter > book.chapters) {
      return json({ error: "not_found", message: "That Bible book or chapter is not available." }, 404, cors);
    }
    const { results } = await db.prepare(
      "SELECT verse, text FROM bible_verses WHERE translation_id = ? AND book = ? AND chapter = ? ORDER BY verse"
    ).bind(translation, book.n, chapter).all<{ verse: number; text: string }>();
    if (!results?.length) return json({ error: "not_found", message: "That passage is not loaded in this translation." }, 404, cors);
    return json({
      book: book.name,
      book_code: book.code,
      chapter,
      translation,
      verses: results,
    }, 200, cors);
  }

  if (path === "/api/scripture" || path.startsWith("/api/scripture/")) {
    const user = await requireUser(auth, request);
    if (!user) return json({ error: "unauthorized", message: "Sign in required." }, 401, cors);
    const uid = user.id;

    if (path === "/api/scripture" && request.method === "GET") {
      const { results } = await db.prepare(
        "SELECT id, locator, text, color, note, created_at FROM highlights WHERE user_id = ? AND product = 'tapestry' AND item_type = 'scripture' AND deleted_at IS NULL ORDER BY created_at DESC"
      ).bind(uid).all<{ id: string; locator: string; text: string; color: string | null; note: string | null; created_at: string }>();
      const wantedBook = url.searchParams.get("book")?.toLowerCase();
      const wantedChapter = Number(url.searchParams.get("chapter") || 0);
      const entries = (results ?? []).flatMap((row) => {
        let locator: Record<string, unknown>;
        try { locator = JSON.parse(row.locator || "{}"); } catch { return []; }
        const book = String(locator.book ?? "");
        const chapter = Number(locator.chapter ?? 0);
        if (wantedBook && book.toLowerCase() !== wantedBook) return [];
        if (wantedChapter && chapter !== wantedChapter) return [];
        return [{
          id: row.id,
          book,
          chapter,
          verse_start: Number(locator.verse_start ?? locator.verseStart ?? 0),
          verse_end: Number(locator.verse_end ?? locator.verseEnd ?? locator.verse_start ?? locator.verseStart ?? 0),
          translation: String(locator.translation ?? "engwebp"),
          verse_text: row.text,
          note: row.note ?? "",
          highlight_color: row.color ?? "amber",
          tags: Array.isArray(locator.tags) ? locator.tags : [],
          created_at: row.created_at,
        }];
      });
      return json({ entries }, 200, cors);
    }

    if (path === "/api/scripture" && request.method === "POST") {
      const body = await request.json().catch(() => ({})) as Json;
      const book = typeof body.book === "string" ? body.book.trim() : "";
      const chapter = Number(body.chapter);
      const verseStart = Number(body.verse_start);
      const verseEnd = body.verse_end === undefined ? verseStart : Number(body.verse_end);
      const verseText = typeof body.verse_text === "string" ? body.verse_text.trim() : "";
      if (!book || !Number.isInteger(chapter) || chapter < 1 || !Number.isInteger(verseStart) || verseStart < 1 ||
          !Number.isInteger(verseEnd) || verseEnd < verseStart || !verseText || verseText.length > 20000) {
        return json({ error: "bad_request", message: "A valid book, chapter, verse range and verse text are required." }, 400, cors);
      }
      const id = typeof body.id === "string" && body.id.trim() ? body.id.trim() : crypto.randomUUID();
      const translation = scriptureTranslation(typeof body.translation === "string" ? body.translation : null);
      const color = typeof body.highlight_color === "string" ? body.highlight_color.slice(0, 32) : "amber";
      const note = typeof body.note === "string" ? body.note.slice(0, 10000) : "";
      const tags = Array.isArray(body.tags) ? body.tags.filter((tag): tag is string => typeof tag === "string").slice(0, 30).map(tag => tag.slice(0, 50)) : [];
      const locator = JSON.stringify({ book, chapter, verse_start: verseStart, verse_end: verseEnd, translation, tags });
      const existing = await db.prepare(
        "SELECT id FROM highlights WHERE id = ? AND user_id = ? AND product = 'tapestry' AND item_type = 'scripture' AND deleted_at IS NULL"
      ).bind(id, uid).first<{ id: string }>();
      if (existing) {
        await db.prepare(
          "UPDATE highlights SET locator = ?, text = ?, color = ?, note = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ? AND product = 'tapestry'"
        ).bind(locator, verseText, color, note, id, uid).run();
      } else {
        await db.prepare(
          "INSERT INTO highlights (id, user_id, product, item_type, item_id, locator, text, color, note, created_at, updated_at) VALUES (?, ?, 'tapestry', 'scripture', ?, ?, ?, ?, ?, datetime('now'), datetime('now'))"
        ).bind(id, uid, `${book}.${chapter}.${verseStart}-${verseEnd}`, locator, verseText, color, note).run();
      }
      return json({ id, ok: true }, 200, cors);
    }

    const match = path.match(/^\/api\/scripture\/([^/]+)$/);
    if (match && request.method === "DELETE") {
      const id = decodeURIComponent(match[1]);
      const result = await db.prepare(
        "UPDATE highlights SET deleted_at = datetime('now'), updated_at = datetime('now') WHERE id = ? AND user_id = ? AND product = 'tapestry' AND item_type = 'scripture' AND deleted_at IS NULL"
      ).bind(id, uid).run();
      return Number(result.meta?.changes ?? 0) > 0
        ? json({ ok: true }, 200, cors)
        : json({ error: "not_found", message: "Saved Scripture entry not found." }, 404, cors);
    }

    return json({ error: "not_found", message: "Scripture route not found." }, 404, cors);
  }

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
  const social = await handleSocial(request, env, auth, (env as any).SHARED_DB, user as any, path, cors);
  if (social) return social;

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

  // Private notes and the private library (wells, passages, bookmarks, highlights, memorisation,
  // progress): AES-GCM encrypted at rest, kept in the person's preferences row so account deletion covers them.
  const privateBox = path === "/v1/private-notes" ? { key: "privateNotes", cap: 600_000, label: "notes" }
    : path === "/v1/private-library" ? { key: "privateLibrary", cap: 2_000_000, label: "library" } : null;
  if (privateBox && (request.method === "GET" || request.method === "PUT")) {
    const secret = (env as any).NOTES_KEY as string | undefined;
    if (!secret) return json({ error: "not_configured", message: "Sync is not set up yet." }, 503, cors);
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
    const key = await crypto.subtle.importKey("raw", hash, "AES-GCM", false, ["encrypt", "decrypt"]);
    const aad = new TextEncoder().encode(uid);
    const row = await sharedDb.prepare(`SELECT prefs FROM user_preferences WHERE user_id = ? AND product = 'tapestry'`).bind(uid).first<{ prefs: string }>();
    const prefs = JSON.parse(row?.prefs || "{}");
    if (request.method === "GET") {
      if (!prefs[privateBox.key]) return json({ box: null }, 200, cors);
      const raw = Uint8Array.from(atob(prefs[privateBox.key]), (c) => c.charCodeAt(0));
      const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: raw.slice(0, 12), additionalData: aad }, key, raw.slice(12));
      return json({ box: JSON.parse(new TextDecoder().decode(plain)) }, 200, cors);
    }
    const body = (await request.json()) as Json;
    const text = JSON.stringify(body.box);
    if (!text || text.length > privateBox.cap) return json({ error: "too_large", message: `Your ${privateBox.label} is too large to sync.` }, 413, cors);
    // Shrink guard: a stale or empty device must never silently drop notes that are
    // already stored. Notes may only leave the box via a deletion tombstone.
    if (privateBox.key === "privateNotes" && prefs.privateNotes) {
      const incoming = body.box as { items?: Array<{ id?: string }>; deleted?: Record<string, number> };
      const keep = new Set((incoming.items ?? []).map((n) => n.id));
      const rawOld = Uint8Array.from(atob(prefs.privateNotes), (c) => c.charCodeAt(0));
      const oldBox = JSON.parse(new TextDecoder().decode(
        await crypto.subtle.decrypt({ name: "AES-GCM", iv: rawOld.slice(0, 12), additionalData: aad }, key, rawOld.slice(12))
      )) as { items?: Array<{ id?: string }> };
      const lost = (oldBox.items ?? []).filter((n) => n.id && !keep.has(n.id) && !(incoming.deleted && n.id in incoming.deleted));
      if (lost.length) return json({ error: "would_lose_notes", message: "This copy is missing notes already saved to your account, so it was not stored. Sync again to merge them." }, 409, cors);
    }
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad }, key, new TextEncoder().encode(text)));
    let binary = "";
    for (const b of [...iv, ...data]) binary += String.fromCharCode(b);
    // Atomic json_set into the existing row: writing the whole prefs object back from a
    // copy read earlier could erase the other private box or settings saved meanwhile.
    await sharedDb.prepare(`INSERT INTO user_preferences (user_id, product, prefs, updated_at) VALUES (?, 'tapestry', json_object(?, ?), datetime('now'))
      ON CONFLICT(user_id, product) DO UPDATE SET prefs = json_set(user_preferences.prefs, '$.' || ?, ?), updated_at = datetime('now')`)
      .bind(uid, privateBox.key, btoa(binary), privateBox.key, btoa(binary)).run();
    return json({ ok: true }, 200, cors);
  }

  if (path === "/v1/preferences" && request.method === "GET") {
    const row = await sharedDb
      .prepare(`SELECT prefs FROM user_preferences WHERE user_id = ? AND product = 'tapestry'`)
      .bind(uid)
      .first<{ prefs: string }>();
    const prefs = row ? JSON.parse(row.prefs || "{}") : {};
    // The encrypted private boxes are not settings: never hand them to the settings
    // sync, whose whole-object write could otherwise carry a stale copy back over
    // newer notes (or drop them entirely) and wipe the only server copy.
    delete prefs.privateNotes;
    delete prefs.privateLibrary;
    return json({ prefs }, 200, cors);
  }

  if (path === "/v1/preferences" && request.method === "PUT") {
    const body = (await request.json()) as Json;
    const incoming = { ...((body.prefs ?? body) as Json) };
    delete incoming.privateNotes;
    delete incoming.privateLibrary;
    const prefs = JSON.stringify(incoming);
    // Preserve the private boxes already stored, atomically, whatever the client sent.
    await sharedDb
      .prepare(
        `INSERT INTO user_preferences (user_id, product, prefs, updated_at)
         VALUES (?, 'tapestry', ?, datetime('now'))
         ON CONFLICT(user_id, product) DO UPDATE SET prefs = json_remove(
           json_set(excluded.prefs,
             '$.privateNotes', json_extract(user_preferences.prefs, '$.privateNotes'),
             '$.privateLibrary', json_extract(user_preferences.prefs, '$.privateLibrary')),
           CASE WHEN json_extract(user_preferences.prefs, '$.privateNotes') IS NULL THEN '$.privateNotes' ELSE '$.privateNotes_keep' END,
           CASE WHEN json_extract(user_preferences.prefs, '$.privateLibrary') IS NULL THEN '$.privateLibrary' ELSE '$.privateLibrary_keep' END),
           updated_at = datetime('now')`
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
