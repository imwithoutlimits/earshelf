/** Usernames, age, password and sharing between users. Identical in both workers; data lives in the shared database. */
const RESERVED = ["yomi", "abayomi", "aikulola"];
const ADMINS = ["therealaikulola@gmail.com", "yomiaikulola@gmail.com"];
const ASSIGNED: Record<string, string> = { "therealaikulola@gmail.com": "yomi", "yomiaikulola@gmail.com": "abayomi" };
const sha = async (t: string) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)))).map((b) => b.toString(16).padStart(2, "0")).join("");
async function mail(env: any, to: string, subject: string, text: string) {
  if (!env.RESEND_API_KEY) return false;
  const r = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify({ from: env.EMAIL_FROM ?? "Lehem <noreply@lehemnetwork.org>", to, subject, text }) }).catch(() => null);
  return !!r?.ok;
}
const MONTH = 30 * 86_400_000;

export async function handleSocial(request: Request, env: any, auth: any, db: any, user: { id: string; email: string; emailVerified?: boolean }, path: string, cors: HeadersInit): Promise<Response | null> {
  if (!path.startsWith("/v1/social/")) return null;
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...(cors as Record<string, string>), "content-type": "application/json" } });
  const fail = (message: string, status = 400) => reply({ error: message, message }, status);
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS handles (user_id TEXT PRIMARY KEY, username TEXT UNIQUE, changed_at INTEGER, age INTEGER, email TEXT)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS shares (id TEXT PRIMARY KEY, from_id TEXT, from_name TEXT, to_id TEXT, title TEXT, body TEXT, ref TEXT, status TEXT, created_at INTEGER)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS codes (user_id TEXT PRIMARY KEY, hash TEXT, expires INTEGER, tries INTEGER)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS notices (id TEXT PRIMARY KEY, title TEXT, body TEXT, created_at INTEGER)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS notification_state (user_id TEXT, app TEXT, event_id TEXT, kind TEXT, state TEXT, updated_at INTEGER, PRIMARY KEY (user_id, app, event_id))`),
  ]);
  for (const col of ["birth_year", "birth_month"]) await db.prepare(`ALTER TABLE handles ADD COLUMN ${col} INTEGER`).run().catch(() => {});
  const email = user.email.toLowerCase(), admin = ADMINS.includes(email) && !!user.emailVerified;
  if (admin && ASSIGNED[email]) await db.prepare(`INSERT OR IGNORE INTO handles (user_id, username, email) VALUES (?, ?, ?)`).bind(user.id, ASSIGNED[email], user.email).run();
  // A six-digit code sent to the account's own email, needed before a username or password changes.
  const checkCode = async (code: unknown) => {
    const row = await db.prepare(`SELECT hash, expires, tries FROM codes WHERE user_id = ?`).bind(user.id).first();
    if (!row || row.expires < Date.now() || row.tries >= 5) return false;
    await db.prepare(`UPDATE codes SET tries = tries + 1 WHERE user_id = ?`).bind(user.id).run();
    if (row.hash !== (await sha(`${user.id}:${String(code ?? "").trim()}`))) return false;
    await db.prepare(`DELETE FROM codes WHERE user_id = ?`).bind(user.id).run();
    return true;
  };
  // Announcements and shares stay inside the app they were sent from.
  const app = env.TAPESTRY_DB ? "tapestry" : "earshelf";
  for (const table of ["shares", "notices"]) await db.prepare(`ALTER TABLE ${table} ADD COLUMN app TEXT`).run().catch(() => {});
  const me = await db.prepare(`SELECT username, changed_at, birth_year, birth_month FROM handles WHERE user_id = ?`).bind(user.id).first();
  const body: any = request.method === "GET" ? {} : await request.json().catch(() => ({}));

  if (path === "/v1/social/me" && request.method === "GET") {
    const shares = await db.prepare(`SELECT s.id, s.from_name AS "from", s.title, s.body, s.ref, s.status, s.created_at AS at, ns.state AS state FROM shares s LEFT JOIN notification_state ns ON ns.event_id = s.id AND ns.user_id = ? AND ns.app = ? WHERE s.to_id = ? AND s.app = ? AND s.status != 'declined' AND (ns.state IS NULL OR ns.state != 'dismissed') ORDER BY s.created_at DESC LIMIT 50`).bind(user.id, app, user.id, app).all();
    const notices = await db.prepare(`SELECT n.id, n.title, n.body, n.created_at AS at, ns.state AS state FROM notices n LEFT JOIN notification_state ns ON ns.event_id = n.id AND ns.user_id = ? AND ns.app = ? WHERE n.app = ? AND (ns.state IS NULL OR ns.state != 'dismissed') ORDER BY n.created_at DESC LIMIT 30`).bind(user.id, app, app).all();
    return reply({ name: (user as any).name ?? "", email: user.email, admin, notices: notices.results, username: me?.username ?? null, birthYear: me?.birth_year ?? null, birthMonth: me?.birth_month ?? null, nextChange: me?.changed_at ? me.changed_at + MONTH : 0, shares: shares.results });
  }
  if (path === "/v1/social/me" && request.method === "PUT") {
    const name = String(body.username ?? "").trim().replace(/^@/, "").toLowerCase() || (me?.username ?? null);
    const year = Number(body.birthYear) || me?.birth_year || null, month = Number(body.birthMonth) || me?.birth_month || null;
    if (year && (year < 1900 || (new Date().getFullYear() - year) * 12 + new Date().getMonth() + 1 - (month ?? 12) < 156)) return fail("You need to be 13 or older.");
    let changed = me?.changed_at ?? null;
    if (name && name !== me?.username) {
      if (!/^[a-z0-9_]{4,20}$/.test(name)) return fail("Use 4 to 20 letters, numbers or underscores.");
      if (RESERVED.includes(name) && ASSIGNED[email] !== name && !(email === ADMINS[0] && admin)) return fail("That username is reserved.", 409);
      if (changed && Date.now() < changed + MONTH) return fail("You can change your username once a month.", 429);
      if (await db.prepare(`SELECT 1 FROM handles WHERE username = ? AND user_id != ?`).bind(name, user.id).first()) return fail("That username is taken.", 409);
      if (!(await checkCode(body.code))) return fail("Enter the code we emailed you.", 403);
      changed = Date.now();
    }
    try {
      await db.prepare(`INSERT INTO handles (user_id, username, changed_at, birth_year, birth_month, email) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET username = excluded.username, changed_at = excluded.changed_at, birth_year = excluded.birth_year, birth_month = excluded.birth_month, email = excluded.email`)
        .bind(user.id, name, changed, year, month, user.email).run();
      const display = String(body.name ?? "").trim().slice(0, 60);
      if (display && display !== (user as any).name) await auth.api.updateUser({ body: { name: display }, headers: request.headers });
    } catch { return fail("That username is taken.", 409); }
    return reply({ ok: true });
  }
  if (path === "/v1/social/code" && request.method === "POST") {
    const old = await db.prepare(`SELECT expires FROM codes WHERE user_id = ?`).bind(user.id).first();
    if (old && old.expires - Date.now() > 9 * 60_000) return fail("A code was just sent. Wait a minute before asking again.", 429);
    const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, "0");
    await db.prepare(`INSERT OR REPLACE INTO codes VALUES (?, ?, ?, 0)`).bind(user.id, await sha(`${user.id}:${code}`), Date.now() + 10 * 60_000).run();
    return (await mail(env, user.email, "Your verification code", `Your code is ${code}. It expires in 10 minutes. If you did not ask for it, change your password.`)) ? reply({ ok: true }) : fail("The email could not be sent.", 502);
  }
  if (path === "/v1/social/notices" && request.method === "POST") {
    if (!admin) return fail("Admins only.", 403);
    const title = String(body.title ?? "").trim().slice(0, 120), text = String(body.body ?? "").trim().slice(0, 20000);
    if (!title || !text) return fail("A title and a message are needed.");
    await db.prepare(`INSERT INTO notices (id, title, body, created_at, app) VALUES (?, ?, ?, ?, ?)`).bind(crypto.randomUUID(), title, text, Date.now(), body.app === "tapestry" ? "tapestry" : "earshelf").run();
    return reply({ ok: true });
  }
  if (path === "/v1/social/password" && request.method === "POST") {
    const next = String(body.next ?? "");
    if (next.length < 8) return fail("Use at least 8 characters.");
    if (!(await checkCode(body.code))) return fail("Enter the code we emailed you.", 403);
    try {
      if (body.current) await auth.api.changePassword({ body: { currentPassword: String(body.current), newPassword: next }, headers: request.headers });
      else await auth.api.setPassword({ body: { newPassword: next }, headers: request.headers });
    } catch { return fail(body.current ? "Your current password is not right." : "You already have a password: enter your current one too."); }
    return reply({ ok: true });
  }
  if (path === "/v1/social/notifications/clear-all" && request.method === "POST") {
    // Archive everything currently in the bell for this user/app: dismissed state
    // is persisted server-side and filtered out of /me, so cleared items never return.
    const now = Date.now();
    const notices = await db.prepare(`SELECT id FROM notices WHERE app = ?`).bind(app).all();
    const shares = await db.prepare(`SELECT id FROM shares WHERE to_id = ? AND app = ? AND status != 'declined'`).bind(user.id, app).all();
    const rows = [...notices.results.map((r: any) => [r.id, "notice"]), ...shares.results.map((r: any) => [r.id, "share"])];
    if (rows.length) await db.batch(rows.map(([id, kind]) => db.prepare(`INSERT INTO notification_state (user_id, app, event_id, kind, state, updated_at) VALUES (?, ?, ?, ?, 'dismissed', ?) ON CONFLICT(user_id, app, event_id) DO UPDATE SET state = 'dismissed', updated_at = excluded.updated_at`).bind(user.id, app, id, kind, now)));
    return reply({ ok: true, cleared: rows.length });
  }
  const mark = /^\/v1\/social\/notifications\/([\w-]+)$/.exec(path);
  if (mark && request.method === "POST") {
    const state = ["seen", "read", "dismissed"].includes(body.state) ? body.state : null;
    if (!state) return fail("State must be seen, read or dismissed.");
    const notice = await db.prepare(`SELECT id FROM notices WHERE id = ? AND app = ?`).bind(mark[1], app).first();
    const share = notice ? null : await db.prepare(`SELECT id FROM shares WHERE id = ? AND to_id = ? AND app = ?`).bind(mark[1], user.id, app).first();
    if (!notice && !share) return fail("Not found", 404);
    // State only ever moves forward: seen -> read/dismissed, never back, so a stale
    // client can never resurrect a notification another device already handled.
    const rank: Record<string, number> = { seen: 1, read: 2, dismissed: 2 };
    const old = await db.prepare(`SELECT state FROM notification_state WHERE user_id = ? AND app = ? AND event_id = ?`).bind(user.id, app, mark[1]).first();
    if (!old || rank[state] >= (rank[old.state] ?? 0)) {
      await db.prepare(`INSERT INTO notification_state (user_id, app, event_id, kind, state, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, app, event_id) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at`)
        .bind(user.id, app, mark[1], notice ? "notice" : "share", state, Date.now()).run();
    }
    return reply({ ok: true, state: old && rank[state] < (rank[old.state] ?? 0) ? old.state : state });
  }
  if (path === "/v1/social/share" && request.method === "POST") {
    if (!me?.username) return fail("Choose your own username in Profile first.");
    const to = await db.prepare(`SELECT user_id, email FROM handles WHERE username = ?`).bind(String(body.to ?? "").trim().replace(/^@/, "").toLowerCase()).first();
    if (!to) return fail("No one has that username.", 404);
    const sent = await db.prepare(`SELECT COUNT(*) AS n FROM shares WHERE from_id = ? AND created_at > ?`).bind(user.id, Date.now() - 86_400_000).first();
    if (sent.n >= 20) return fail("You have reached today's sharing limit.", 429);
    const title = String(body.title ?? "").slice(0, 120), text = String(body.body ?? "").slice(0, 20_000);
    await db.prepare(`INSERT INTO shares (id, from_id, from_name, to_id, title, body, ref, status, created_at, app) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`).bind(crypto.randomUUID(), user.id, me.username, to.user_id, title, text, String(body.ref ?? "").slice(0, 80), Date.now(), app).run();
    if (env.RESEND_API_KEY) {
      // The note itself stays out of the email.
      await fetch("https://api.resend.com/emails", {
        method: "POST", headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from: env.EMAIL_FROM ?? "Lehem <noreply@lehemnetwork.org>", to: to.email, subject: `@${me.username} shared something with you`, text: `@${me.username} shared something with you. Open the app and tap the bell on your Profile to accept it.` }),
      }).catch(() => {});
    }
    return reply({ ok: true });
  }
  const answer = /^\/v1\/social\/share\/([\w-]+)$/.exec(path);
  if (answer && request.method === "POST") {
    const r = await db.prepare(`UPDATE shares SET status = ? WHERE id = ? AND to_id = ? AND status = 'pending'`).bind(body.accept ? "accepted" : "declined", answer[1], user.id).run();
    return r.meta.changes ? reply({ ok: true }) : fail("That invitation was already answered.", 409);
  }
  return fail("Not found", 404);
}
