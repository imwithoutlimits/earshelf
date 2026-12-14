/**
 * Product data routes for Tapestry.
 */
import type { AuthInstance } from "../auth";
import type { ProductEnv } from "../db/client";
import {
  BADGES, DEFAULT_TARGET_DAYS, LISTEN_MIN_SECONDS,
  addDays, buildSummary, isDay, isXpKind, listenedDays, localDay,
  makeActivityEvent, validTimeZone, weekStart, xpAward,
  type ActivityEventName, type ProductActivityEvent, type Session, type XpKind,
} from "../../../../packages/activity/src/index.ts";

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

  // Tapestry activity now persists to D1. The server owns XP awards and the
  // daily cap; the client only submits the action it performed.
  const timezone = async () => {
    const row = await db.prepare("SELECT timezone FROM profiles WHERE id = ?")
      .bind(uid).first<{ timezone: string | null }>();
    return row?.timezone && validTimeZone(row.timezone) ? row.timezone : "UTC";
  };
  const awardXp = async (kind: XpKind, ref: string, day: string): Promise<number> => {
    const existing = await db.prepare(
      "SELECT id FROM xp_events WHERE user_id = ? AND product = 'tapestry' AND kind = ? AND ref = ? AND day = ?"
    ).bind(uid, kind, ref, day).first<{ id: string }>();
    if (existing) return 0;
    const earned = await db.prepare(
      "SELECT COALESCE(SUM(amount), 0) AS total FROM xp_events WHERE user_id = ? AND product = 'tapestry' AND day = ?"
    ).bind(uid, day).first<{ total: number }>();
    const amount = xpAward(kind, Number(earned?.total ?? 0));
    if (!amount) return 0;
    await db.prepare(
      "INSERT OR IGNORE INTO xp_events (id, user_id, product, kind, ref, amount, day, created_at) VALUES (?, ?, 'tapestry', ?, ?, ?, ?, ?)"
    ).bind(crypto.randomUUID(), uid, kind, ref, amount, day, new Date().toISOString()).run();
    return amount;
  };

  if (path === "/v1/tapestry/activity" && request.method === "POST") {
    const body = await request.json() as Json;
    const tz = typeof body.tz === "string" && validTimeZone(body.tz) ? body.tz : await timezone();
    if (typeof body.tz === "string" && validTimeZone(body.tz)) {
      await db.prepare(
        `INSERT INTO profiles (id, timezone, created_at, updated_at)
         VALUES (?, ?, datetime('now'), datetime('now'))
         ON CONFLICT(id) DO UPDATE SET timezone = excluded.timezone, updated_at = datetime('now')`
      ).bind(uid, tz).run();
    }
    const today = localDay(Date.now(), tz);
    const day = isDay(body.day) && body.day >= addDays(today, -2) && body.day <= addDays(today, 1) ? body.day : today;
    const ref = typeof body.ref === "string" ? body.ref.slice(0, 40) : "";
    let awarded = 0;
    if (body.kind === "listen") {
      const seconds = Math.round(Number(body.seconds));
      if (!(seconds >= 1 && seconds <= 14400)) return json({ error: "bad_request", message: "Listening time must be between 1 second and 4 hours." }, 400, cors);
      const startedAt = new Date().toISOString();
      const sessionId = typeof body.id === "string" && body.id.length <= 128 ? body.id : crypto.randomUUID();
      const inserted = await db.prepare(
        `INSERT OR IGNORE INTO listening_sessions (id, user_id, product, started_at, duration_ms, well_name)
         VALUES (?, ?, 'tapestry', ?, ?, ?)`
      ).bind(sessionId, uid, startedAt, seconds * 1000, typeof body.wellName === "string" ? body.wellName.slice(0, 80) : null).run();
      if (Number(inserted.meta?.changes ?? 0) > 0) {
        await db.prepare(
          `INSERT INTO activity_days (user_id, product, day, minutes, sessions)
           VALUES (?, 'tapestry', ?, ?, 1)
           ON CONFLICT(user_id, product, day) DO UPDATE SET minutes = minutes + excluded.minutes, sessions = sessions + 1`
        ).bind(uid, day, seconds / 60).run();
      }
      const totals = await db.prepare(
        "SELECT minutes FROM activity_days WHERE user_id = ? AND product = 'tapestry' AND day = ?"
      ).bind(uid, day).first<{ minutes: number }>();
      if (Number(totals?.minutes ?? 0) * 60 >= LISTEN_MIN_SECONDS) awarded += await awardXp("listen_day", "", day);
    } else if (isXpKind(body.kind)) {
      awarded += await awardXp(body.kind, ref, day);
    } else {
      return json({ error: "bad_request", message: "Unknown activity." }, 400, cors);
    }
    return json({ awarded }, 200, cors);
  }

  if (path === "/v1/tapestry/target" && request.method === "POST") {
    const body = await request.json() as Json;
    const days = Math.round(Number(body.days));
    if (!(days >= 1 && days <= 7)) return json({ error: "bad_request", message: "Choose between 1 and 7 days." }, 400, cors);
    const tz = await timezone();
    const start = weekStart(localDay(Date.now(), tz));
    await db.prepare(
      `INSERT INTO weekly_targets (user_id, product, week_start, target_minutes, target_days)
       VALUES (?, 'tapestry', ?, 0, ?)
       ON CONFLICT(user_id, product, week_start) DO UPDATE SET target_days = excluded.target_days`
    ).bind(uid, start, days).run();
    return json({ days }, 200, cors);
  }

  if (path === "/v1/tapestry/activity" && request.method === "GET") {
    const tz = await timezone();
    const today = localDay(Date.now(), tz);
    const from = addDays(today, -400);
    const startOfWeek = weekStart(today);
    const [dayResult, xpResult, target, sessionResult, badgeResult] = await Promise.all([
      db.prepare("SELECT day, minutes FROM activity_days WHERE user_id = ? AND product = 'tapestry' AND day >= ?")
        .bind(uid, from).all<{ day: string; minutes: number }>(),
      db.prepare("SELECT id, kind, ref, amount, day, created_at FROM xp_events WHERE user_id = ? AND product = 'tapestry' ORDER BY created_at DESC LIMIT 2000")
        .bind(uid).all<{ id: string; kind: string; ref: string; amount: number; day: string; created_at: string }>(),
      db.prepare("SELECT target_days FROM weekly_targets WHERE user_id = ? AND product = 'tapestry' AND week_start = ?")
        .bind(uid, startOfWeek).first<{ target_days: number }>(),
      db.prepare("SELECT id, started_at, duration_ms, well_name FROM listening_sessions WHERE user_id = ? AND product = 'tapestry' AND started_at >= ? ORDER BY started_at DESC LIMIT 500")
        .bind(uid, `${addDays(today, -8)}T00:00:00.000Z`).all<{ id: string; started_at: string; duration_ms: number; well_name: string | null }>(),
      db.prepare("SELECT badge_id, awarded_at FROM badge_awards WHERE user_id = ? AND product = 'tapestry'")
        .bind(uid).all<{ badge_id: string; awarded_at: string }>(),
    ]);
    const days = dayResult.results ?? [];
    const xp = xpResult.results ?? [];
    const listening = sessionResult.results ?? [];
    const earned = badgeResult.results ?? [];
    const heardDays = listenedDays(days.map((row) => ({ day: row.day, seconds: Number(row.minutes) * 60 })));
    const activeDays = [...new Set([...heardDays, ...xp.map((row) => row.day)])];
    const sessions: Session[] = listening.map((row) => ({
      ts: Date.parse(row.started_at), seconds: Number(row.duration_ms) / 1000, wellName: row.well_name ?? undefined,
    }));
    const summary = buildSummary({
      today, tz, listenedDays: heardDays, activeDays,
      xpTotal: xp.reduce((n, row) => n + Number(row.amount), 0),
      xpWeek: xp.filter((row) => row.day >= startOfWeek).reduce((n, row) => n + Number(row.amount), 0),
      target: Number(target?.target_days ?? DEFAULT_TARGET_DAYS), sessions,
    });
    const have = new Set(earned.map((row) => row.badge_id));
    const fresh = summary.badges.earned.filter((badge) => !have.has(badge.id));
    for (const badge of fresh) {
      await db.prepare(
        "INSERT OR IGNORE INTO badge_awards (id, user_id, product, badge_id, awarded_at) VALUES (?, ?, 'tapestry', ?, ?)"
      ).bind(crypto.randomUUID(), uid, badge.id, new Date().toISOString()).run();
    }
    const xpNames: Record<string, ActivityEventName> = {
      save_passage: "passage_saved", add_to_well: "passage_added_to_well",
      create_well: "well_created", order_well: "well_ordered",
      write_note: "note_created", listen_day: "listening_day",
    };
    const timeline: ProductActivityEvent[] = [];
    for (const row of xp) {
      const eventName = xpNames[row.kind];
      if (!eventName) continue;
      const event = makeActivityEvent({
        eventId: `xp-${row.id}`, product: "tapestry", userId: uid, eventName,
        occurredAt: row.created_at || `${row.day}T12:00:00.000Z`,
        localDate: row.day, timezone: tz,
        entityType: row.ref ? (eventName === "well_created" || eventName === "well_ordered" ? "well" : "passage") : undefined,
        entityId: row.ref || undefined, properties: { amount: row.amount, kind: row.kind },
      });
      if (event) timeline.push(event);
    }
    for (const row of listening) {
      const occurredAt = Number.isFinite(Date.parse(row.started_at)) ? row.started_at : new Date().toISOString();
      const event = makeActivityEvent({
        eventId: `listen-${row.id}`, product: "tapestry", userId: uid, eventName: "listening_session",
        occurredAt, localDate: localDay(Date.parse(occurredAt), tz), timezone: tz,
        entityType: "session", entityId: row.id,
        properties: { seconds: Number(row.duration_ms) / 1000, minutes: Math.round(Number(row.duration_ms) / 60000) },
      });
      if (event) timeline.push(event);
    }
    for (const row of earned) {
      const occurredAt = row.awarded_at || new Date().toISOString();
      const event = makeActivityEvent({
        eventId: `badge-${row.badge_id}`, product: "tapestry", userId: uid, eventName: "milestone_earned",
        occurredAt, localDate: localDay(Date.parse(occurredAt), tz), timezone: tz,
        entityType: "badge", entityId: row.badge_id,
      });
      if (event) timeline.push(event);
    }
    const activityEvents = xp.map(({ day, kind, amount }) => ({ day, kind, amount }));
    return json({
      ...summary,
      weekEvents: activityEvents.filter((event) => event.day >= startOfWeek),
      activityEvents,
      timeline: timeline.sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt)).slice(0, 100),
      newBadges: fresh.map((badge) => badge.id),
      insight: summary.insight,
      badgeCatalog: BADGES,
    }, 200, cors);
  }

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

  if (path === "/v1/trials/start" && request.method === "POST") {
    const body = (await request.json().catch(() => ({}))) as Json;
    const product = body.product === "tapestry" ? "tapestry" : null;
    if (!product) return json({ error: "bad_request", message: "Unknown product." }, 400, cors);
    const started = new Date();
    const ends = new Date(started.getTime() + 7 * 86_400_000);
    await db.prepare(
      `INSERT OR IGNORE INTO trials (user_id, product, plan, started_at, ends_at)
       VALUES (?, ?, 'pro', ?, ?)`
    ).bind(uid, product, started.toISOString(), ends.toISOString()).run();
    return json({ ok: true }, 200, cors);
  }

  if (path === "/v1/trials" && request.method === "GET") {
    const row = await db.prepare(
      `SELECT plan, started_at, ends_at FROM trials WHERE user_id = ? AND product = 'tapestry'`
    ).bind(uid).first<{ plan: string; started_at: string; ends_at: string }>();
    return json({ trial: row ?? null }, 200, cors);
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


  // Not owned by this D1 adapter: let the outer Worker proxy the route to Oracle/Coolify.
  return null;
}
