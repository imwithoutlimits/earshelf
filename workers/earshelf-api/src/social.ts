/** Usernames, age, password and sharing between users. Identical in both workers; data lives in the shared database. */
const RESERVED = ["yomi", "abayomi", "aikulola"];
const OWNER = "therealaikulola@gmail.com";
const MONTH = 30 * 86_400_000;

export async function handleSocial(request: Request, env: any, auth: any, db: any, user: { id: string; email: string; emailVerified?: boolean }, path: string, cors: HeadersInit): Promise<Response | null> {
  if (!path.startsWith("/v1/social/")) return null;
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...(cors as Record<string, string>), "content-type": "application/json" } });
  const fail = (message: string, status = 400) => reply({ error: message, message }, status);
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS handles (user_id TEXT PRIMARY KEY, username TEXT UNIQUE, changed_at INTEGER, age INTEGER, email TEXT)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS shares (id TEXT PRIMARY KEY, from_id TEXT, from_name TEXT, to_id TEXT, title TEXT, body TEXT, ref TEXT, status TEXT, created_at INTEGER)`),
  ]);
  const me = await db.prepare(`SELECT username, changed_at, age FROM handles WHERE user_id = ?`).bind(user.id).first();
  const body: any = request.method === "GET" ? {} : await request.json().catch(() => ({}));

  if (path === "/v1/social/me" && request.method === "GET") {
    const shares = await db.prepare(`SELECT id, from_name AS "from", title, body, ref, status, created_at AS at FROM shares WHERE to_id = ? AND status != 'declined' ORDER BY created_at DESC LIMIT 50`).bind(user.id).all();
    return reply({ username: me?.username ?? null, age: me?.age ?? null, nextChange: me?.changed_at ? me.changed_at + MONTH : 0, shares: shares.results });
  }
  if (path === "/v1/social/me" && request.method === "PUT") {
    const name = String(body.username ?? "").trim().replace(/^@/, "").toLowerCase() || (me?.username ?? null);
    const age = body.age === "" || body.age == null ? me?.age ?? null : Number(body.age);
    if (age !== null && !(Number.isInteger(age) && age >= 13 && age <= 120)) return fail("Enter an age from 13 to 120.");
    let changed = me?.changed_at ?? null;
    if (name && name !== me?.username) {
      if (!/^[a-z0-9_]{4,20}$/.test(name)) return fail("Use 4 to 20 letters, numbers or underscores.");
      if (RESERVED.includes(name) && !(user.email.toLowerCase() === OWNER && user.emailVerified)) return fail("That username is reserved.", 409);
      if (changed && Date.now() < changed + MONTH) return fail("You can change your username once a month.", 429);
      if (await db.prepare(`SELECT 1 FROM handles WHERE username = ? AND user_id != ?`).bind(name, user.id).first()) return fail("That username is taken.", 409);
      changed = Date.now();
    }
    try {
      await db.prepare(`INSERT INTO handles (user_id, username, changed_at, age, email) VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET username = excluded.username, changed_at = excluded.changed_at, age = excluded.age, email = excluded.email`)
        .bind(user.id, name, changed, age, user.email).run();
    } catch { return fail("That username is taken.", 409); }
    return reply({ ok: true });
  }
  if (path === "/v1/social/password" && request.method === "POST") {
    const next = String(body.next ?? "");
    if (next.length < 8) return fail("Use at least 8 characters.");
    try {
      if (body.current) await auth.api.changePassword({ body: { currentPassword: String(body.current), newPassword: next }, headers: request.headers });
      else await auth.api.setPassword({ body: { newPassword: next }, headers: request.headers });
    } catch { return fail(body.current ? "Your current password is not right." : "You already have a password: enter your current one too."); }
    return reply({ ok: true });
  }
  if (path === "/v1/social/share" && request.method === "POST") {
    if (!me?.username) return fail("Choose your own username in Profile first.");
    const to = await db.prepare(`SELECT user_id, email FROM handles WHERE username = ?`).bind(String(body.to ?? "").trim().replace(/^@/, "").toLowerCase()).first();
    if (!to) return fail("No one has that username.", 404);
    const sent = await db.prepare(`SELECT COUNT(*) AS n FROM shares WHERE from_id = ? AND created_at > ?`).bind(user.id, Date.now() - 86_400_000).first();
    if (sent.n >= 20) return fail("You have reached today's sharing limit.", 429);
    const title = String(body.title ?? "").slice(0, 120), text = String(body.body ?? "").slice(0, 20_000);
    await db.prepare(`INSERT INTO shares VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)`).bind(crypto.randomUUID(), user.id, me.username, to.user_id, title, text, String(body.ref ?? "").slice(0, 80), Date.now()).run();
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
