import { createAuth, Env } from "./auth";
import { generateNaturalNarration } from "./tts";

function buildCorsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get("Origin") || "*";
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Requested-With, X-App-Source",
    "Access-Control-Allow-Credentials": "true",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}

function jsonResponse(data: unknown, status = 200, corsHeaders: Record<string, string> = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...corsHeaders,
    },
  });
}

async function getAuthenticatedUser(auth: ReturnType<typeof createAuth>, request: Request) {
  try {
    const sessionData = await auth.api.getSession({
      headers: request.headers,
    });
    return sessionData?.user || null;
  } catch {
    return null;
  }
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const pathname = url.pathname;
    const method = request.method.toUpperCase();
    const cors = buildCorsHeaders(request);

    // Handle CORS preflight immediately
    if (method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }

    const auth = createAuth(env, request);

    try {
      // ======================================================================
      // 1. HEALTH CHECK
      // ======================================================================
      if (pathname === "/api/health" || pathname === "/health") {
        return jsonResponse(
          {
            ok: true,
            service: env.APP_BRAND || "monorepo-api",
            timestamp: new Date().toISOString(),
            bindings: {
              authDb: Boolean(env.AUTH_DB),
              appDb: Boolean(env.APP_DB),
              mediaBucket: Boolean(env.MEDIA_BUCKET),
              kokoroConfigured: Boolean(env.KOKORO_TTS_URL),
            },
          },
          200,
          cors
        );
      }

      // ======================================================================
      // 2. BETTER AUTH ROUTES (/api/auth/*)
      // ======================================================================
      if (pathname.startsWith("/api/auth")) {
        const authResponse = await auth.handler(request);
        const newHeaders = new Headers(authResponse.headers);
        for (const [k, v] of Object.entries(cors)) {
          newHeaders.set(k, v);
        }
        return new Response(authResponse.body, {
          status: authResponse.status,
          statusText: authResponse.statusText,
          headers: newHeaders,
        });
      }

      // ======================================================================
      // 3. R2 DIRECT AUDIO / MEDIA STREAMING PROXY (/api/media/*)
      // ======================================================================
      if (pathname.startsWith("/api/media/") && method === "GET") {
        const key = decodeURIComponent(pathname.replace("/api/media/", ""));
        const object = await env.MEDIA_BUCKET.get(key);
        if (!object) {
          return jsonResponse({ error: "Media file not found in R2" }, 404, cors);
        }

        const headers = new Headers(cors);
        object.writeHttpMetadata(headers);
        headers.set("etag", object.httpEtag);
        headers.set("Accept-Ranges", "bytes");
        if (!headers.get("Content-Type")) {
          headers.set("Content-Type", "audio/mpeg");
        }

        return new Response(object.body, { headers });
      }

      // ======================================================================
      // 4. NATURAL NARRATION / KOKORO TTS ROUTES (/api/tts/narrate & /api/narrate)
      // ======================================================================
      if ((pathname === "/api/tts/narrate" || pathname === "/api/narrate") && method === "POST") {
        const user = await getAuthenticatedUser(auth, request);
        const body = (await request.json()) as Record<string, any>;

        const result = await generateNaturalNarration(env, {
          text: body.text,
          voice: body.voice || body.voiceId,
          speed: body.speed,
          format: body.format || "mp3",
          userId: user?.id,
          title: body.title,
          sourceType: body.sourceType,
          sourceId: body.sourceId,
          saveToLibrary: Boolean(body.saveToLibrary && user?.id),
        });

        return jsonResponse({ ok: true, ...result }, 200, cors);
      }

      // Available Kokoro Voices Endpoint
      if (pathname === "/api/tts/voices" && method === "GET") {
        return jsonResponse(
          {
            voices: [
              { id: "af_bella", name: "Bella (Warm Female)", lang: "en-US" },
              { id: "af_sarah", name: "Sarah (Clear Female)", lang: "en-US" },
              { id: "af_nicole", name: "Nicole (Soft Female)", lang: "en-US" },
              { id: "am_adam", name: "Adam (Deep Male)", lang: "en-US" },
              { id: "am_michael", name: "Michael (Calm Male)", lang: "en-US" },
              { id: "bf_emma", name: "Emma (British Female)", lang: "en-GB" },
              { id: "bm_george", name: "George (British Male)", lang: "en-GB" },
            ],
          },
          200,
          cors
        );
      }

      // ======================================================================
      // 5. PROFILE ROUTE (/api/profile) - Fully Ported from Supabase to D1
      // ======================================================================
      if (pathname === "/api/profile") {
        const user = await getAuthenticatedUser(auth, request);
        if (!user) {
          return jsonResponse({ error: "Unauthorized" }, 401, cors);
        }

        if (method === "GET") {
          let profile = await env.APP_DB.prepare("SELECT * FROM profiles WHERE id = ?")
            .bind(user.id)
            .first();

          // Auto-provision profile in D1 on first authenticated access
          if (!profile) {
            await env.APP_DB.prepare(
              `INSERT INTO profiles (id, email, display_name, avatar_url, app_context)
               VALUES (?, ?, ?, ?, ?)`
            )
              .bind(
                user.id,
                user.email,
                user.name || user.email.split("@")[0],
                user.image || null,
                env.APP_BRAND || "tapestry"
              )
              .run();

            profile = await env.APP_DB.prepare("SELECT * FROM profiles WHERE id = ?")
              .bind(user.id)
              .first();
          }

          return jsonResponse({ ok: true, user, profile }, 200, cors);
        }

        if (method === "PUT" || method === "PATCH") {
          const body = (await request.json()) as Record<string, any>;
          const displayName = body.display_name ?? body.displayName ?? user.name;
          const preferredVoice = body.preferred_voice ?? body.preferredVoice ?? "af_bella";
          const narrationSpeed = Number(body.narration_speed ?? body.narrationSpeed ?? 1.0);
          const bibleTranslation = body.bible_translation ?? body.bibleTranslation ?? "WEB";
          const preferencesJson =
            typeof body.preferences === "object"
              ? JSON.stringify(body.preferences)
              : body.preferences_json || "{}";

          await env.APP_DB.prepare(
            `INSERT INTO profiles (id, email, display_name, preferred_voice, narration_speed, bible_translation, preferences_json, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, unixepoch())
             ON CONFLICT(id) DO UPDATE SET
               display_name = excluded.display_name,
               preferred_voice = excluded.preferred_voice,
               narration_speed = excluded.narration_speed,
               bible_translation = excluded.bible_translation,
               preferences_json = excluded.preferences_json,
               updated_at = unixepoch()`
          )
            .bind(
              user.id,
              user.email,
              displayName,
              preferredVoice,
              narrationSpeed,
              bibleTranslation,
              preferencesJson
            )
            .run();

          const updated = await env.APP_DB.prepare("SELECT * FROM profiles WHERE id = ?")
            .bind(user.id)
            .first();

          return jsonResponse({ ok: true, profile: updated }, 200, cors);
        }
      }

      // ======================================================================
      // 6. SCRIPTURE ROUTE (/api/scripture & /api/scripture/passage) - Ported to D1
      // ======================================================================
      // Public or Authenticated Bible Passage Proxy (bible-api.com with fallback)
      if (pathname === "/api/scripture/passage" && method === "GET") {
        const book = url.searchParams.get("book") || "John";
        const chapter = url.searchParams.get("chapter") || "1";
        const translation = (url.searchParams.get("translation") || "web").toLowerCase();

        const apiRes = await fetch(
          `https://bible-api.com/${encodeURIComponent(`${book} ${chapter}`)}?translation=${encodeURIComponent(translation)}`
        );
        if (!apiRes.ok) {
          return jsonResponse({ error: "Failed to fetch scripture passage" }, 502, cors);
        }
        const passageData = await apiRes.json();
        return jsonResponse({ ok: true, passage: passageData }, 200, cors);
      }

      // User Saved Scripture Highlights, Notes & Audio
      if (pathname === "/api/scripture" || pathname.startsWith("/api/scripture/")) {
        const user = await getAuthenticatedUser(auth, request);
        if (!user) {
          return jsonResponse({ error: "Unauthorized" }, 401, cors);
        }

        const itemId = pathname.replace("/api/scripture", "").replace(/^\//, "");

        if (method === "GET") {
          const bookFilter = url.searchParams.get("book");
          const chapterFilter = url.searchParams.get("chapter");

          let query = "SELECT * FROM scripture_entries WHERE user_id = ?";
          const binds: unknown[] = [user.id];

          if (bookFilter) {
            query += " AND book = ?";
            binds.push(bookFilter);
          }
          if (chapterFilter) {
            query += " AND chapter = ?";
            binds.push(Number(chapterFilter));
          }
          query += " ORDER BY created_at DESC";

          const { results } = await env.APP_DB.prepare(query).bind(...binds).all();
          return jsonResponse({ ok: true, entries: results || [] }, 200, cors);
        }

        if (method === "POST") {
          const body = (await request.json()) as Record<string, any>;
          const id = body.id || crypto.randomUUID();

          await env.APP_DB.prepare(
            `INSERT INTO scripture_entries (
              id, user_id, book, chapter, verse_start, verse_end, translation, verse_text, note, highlight_color, tags_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              note = excluded.note,
              highlight_color = excluded.highlight_color,
              tags_json = excluded.tags_json,
              updated_at = unixepoch()`
          )
            .bind(
              id,
              user.id,
              body.book,
              Number(body.chapter),
              Number(body.verse_start ?? body.verseStart ?? 1),
              body.verse_end ?? body.verseEnd ?? null,
              body.translation || "WEB",
              body.verse_text ?? body.verseText ?? "",
              body.note ?? null,
              body.highlight_color ?? body.highlightColor ?? "#fef08a",
              JSON.stringify(body.tags || [])
            )
            .run();

          const created = await env.APP_DB.prepare("SELECT * FROM scripture_entries WHERE id = ?")
            .bind(id)
            .first();

          return jsonResponse({ ok: true, entry: created }, 201, cors);
        }

        if (method === "DELETE" && itemId) {
          await env.APP_DB.prepare("DELETE FROM scripture_entries WHERE id = ? AND user_id = ?")
            .bind(itemId, user.id)
            .run();
          return jsonResponse({ ok: true, deletedId: itemId }, 200, cors);
        }
      }

      // ======================================================================
      // 7. BOOKMARKS ROUTE (/api/bookmarks) - Tapestry Reading App Ported to D1
      // ======================================================================
      if (pathname === "/api/bookmarks" || pathname.startsWith("/api/bookmarks/")) {
        const user = await getAuthenticatedUser(auth, request);
        if (!user) {
          return jsonResponse({ error: "Unauthorized" }, 401, cors);
        }

        const bookmarkId = pathname.replace("/api/bookmarks", "").replace(/^\//, "");

        if (method === "GET") {
          const { results } = await env.APP_DB.prepare(
            "SELECT * FROM bookmarks WHERE user_id = ? ORDER BY created_at DESC"
          )
            .bind(user.id)
            .all();
          return jsonResponse({ ok: true, bookmarks: results || [] }, 200, cors);
        }

        if (method === "POST") {
          const body = (await request.json()) as Record<string, any>;
          const id = body.id || crypto.randomUUID();
          const textContent = body.content_text ?? body.contentText ?? "";
          const wordCount = textContent.split(/\s+/).filter(Boolean).length;
          const readingTime = Math.max(1, Math.round(wordCount / 220));

          await env.APP_DB.prepare(
            `INSERT INTO bookmarks (
              id, user_id, url, title, excerpt, content_html, content_text, site_name, author, cover_image_url, reading_time_minutes, tags_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
            .bind(
              id,
              user.id,
              body.url || "",
              body.title || "Untitled Article",
              body.excerpt || textContent.slice(0, 200),
              body.content_html ?? body.contentHtml ?? null,
              textContent,
              body.site_name ?? body.siteName ?? null,
              body.author ?? null,
              body.cover_image_url ?? body.coverImageUrl ?? null,
              readingTime,
              JSON.stringify(body.tags || [])
            )
            .run();

          const saved = await env.APP_DB.prepare("SELECT * FROM bookmarks WHERE id = ?")
            .bind(id)
            .first();

          return jsonResponse({ ok: true, bookmark: saved }, 201, cors);
        }

        if (method === "PATCH" && bookmarkId) {
          const body = (await request.json()) as Record<string, any>;
          await env.APP_DB.prepare(
            `UPDATE bookmarks SET
              is_archived = COALESCE(?, is_archived),
              is_favorite = COALESCE(?, is_favorite),
              audio_r2_key = COALESCE(?, audio_r2_key),
              updated_at = unixepoch()
             WHERE id = ? AND user_id = ?`
          )
            .bind(
              body.is_archived !== undefined ? (body.is_archived ? 1 : 0) : null,
              body.is_favorite !== undefined ? (body.is_favorite ? 1 : 0) : null,
              body.audio_r2_key ?? null,
              bookmarkId,
              user.id
            )
            .run();

          return jsonResponse({ ok: true }, 200, cors);
        }

        if (method === "DELETE" && bookmarkId) {
          await env.APP_DB.prepare("DELETE FROM bookmarks WHERE id = ? AND user_id = ?")
            .bind(bookmarkId, user.id)
            .run();
          return jsonResponse({ ok: true, deletedId: bookmarkId }, 200, cors);
        }
      }

      // ======================================================================
      // 8. EARSHELF AUDIO ITEMS & PRIVATE PODCAST FEED (/api/audio & /api/feed/:userId.xml)
      // ======================================================================
      if (pathname === "/api/audio" || pathname.startsWith("/api/audio/")) {
        const user = await getAuthenticatedUser(auth, request);
        if (!user) {
          return jsonResponse({ error: "Unauthorized" }, 401, cors);
        }

        const audioId = pathname.replace("/api/audio", "").replace(/^\//, "");

        if (method === "GET") {
          const { results } = await env.APP_DB.prepare(
            "SELECT * FROM audio_items WHERE user_id = ? ORDER BY created_at DESC"
          )
            .bind(user.id)
            .all();
          return jsonResponse({ ok: true, items: results || [] }, 200, cors);
        }

        if (method === "DELETE" && audioId) {
          const existing = await env.APP_DB.prepare(
            "SELECT r2_key FROM audio_items WHERE id = ? AND user_id = ?"
          )
            .bind(audioId, user.id)
            .first<{ r2_key: string }>();

          if (existing?.r2_key) {
            ctx.waitUntil(env.MEDIA_BUCKET.delete(existing.r2_key));
          }

          await env.APP_DB.prepare("DELETE FROM audio_items WHERE id = ? AND user_id = ?")
            .bind(audioId, user.id)
            .run();

          return jsonResponse({ ok: true, deletedId: audioId }, 200, cors);
        }
      }

      // Private Podcast RSS Feed for Earshelf
      if (pathname.startsWith("/api/feed/") && pathname.endsWith(".xml") && method === "GET") {
        const userId = pathname.replace("/api/feed/", "").replace(".xml", "");
        const { results } = await env.APP_DB.prepare(
          "SELECT * FROM audio_items WHERE user_id = ? AND status = 'ready' ORDER BY created_at DESC LIMIT 50"
        )
          .bind(userId)
          .all<any>();

        const origin = url.origin;
        const itemsXml = (results || [])
          .map((item) => {
            const enclosureUrl = item.public_audio_url?.startsWith("http")
              ? item.public_audio_url
              : `${origin}/api/media/${item.r2_key}`;
            const pubDate = new Date((item.created_at || 0) * 1000).toUTCString();
            return `
    <item>
      <title><![CDATA[${item.title}]]></title>
      <guid isPermaLink="false">${item.id}</guid>
      <pubDate>${pubDate}</pubDate>
      <enclosure url="${enclosureUrl}" length="${item.file_size_bytes || 0}" type="audio/mpeg" />
      <itunes:duration>${item.duration_seconds || 60}</itunes:duration>
    </item>`;
          })
          .join("\n");

        const rss = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
  <channel>
    <title>Earshelf Private Audio Feed</title>
    <description>Personal narrated articles and scriptures</description>
    <link>${origin}</link>
    ${itemsXml}
  </channel>
</rss>`;

        return new Response(rss, {
          status: 200,
          headers: {
            "Content-Type": "application/rss+xml; charset=utf-8",
            ...cors,
          },
        });
      }

      return jsonResponse({ error: `Route not found: ${method} ${pathname}` }, 404, cors);
    } catch (err: any) {
      console.error("Worker unhandled error:", err);
      return jsonResponse(
        {
          ok: false,
          error: err?.message || "Internal Server Error",
        },
        500,
        cors
      );
    }
  },
};
