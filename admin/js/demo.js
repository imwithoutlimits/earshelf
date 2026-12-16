// Demo mode (open the dashboard with ?demo on the end of the address). It shows made-up people from files in /demo, needs no API or sign-in,
// and never sends or changes anything. It exists so you can look around before connecting your real setup.
const cache = new Map();
async function load(name) {
  if (!cache.has(name)) cache.set(name, fetch(`/demo/${name}.json`).then((r) => { if (!r.ok) throw new Error('Demo data is missing.'); return r.json(); }));
  return cache.get(name);
}
const RANK = { free: 0, plus: 1, pro: 2 };
const days = (n, allowed) => (allowed.includes(Number(n)) ? Number(n) : allowed[allowed.includes(30) ? allowed.indexOf(30) : 0]);

function usersPage(all, f) {
  const q = (f.q ?? '').trim().toLowerCase();
  let rows = all.filter((u) => (!q || u.email.toLowerCase().includes(q) || u.name.toLowerCase().includes(q)) && (!f.plan || u.plan === f.plan) && (!f.status || u.status === f.status)
    && (!f.country || (f.country === 'unknown' ? !u.country : u.country === f.country)) && (!f.device || u.device === f.device));
  const key = f.sort ?? 'joined', dir = f.dir === 'asc' ? 1 : -1;
  const val = (u) => (key === 'email' ? u.email.toLowerCase() : key === 'plan' ? RANK[u.plan] : key === 'lastSeen' ? u.lastSeen ?? 0 : key === 'monthly' ? u.monthly : key === 'country' ? u.country : u.joined);
  rows = [...rows].sort((a, b) => (val(a) < val(b) ? -1 : val(a) > val(b) ? 1 : 0) * dir);
  const pageSize = 25, pages = Math.max(1, Math.ceil(rows.length / pageSize)), page = Math.min(pages, Math.max(1, Number(f.page) || 1));
  return { total: rows.length, page, pages, pageSize, rows: rows.slice((page - 1) * pageSize, page * pageSize) };
}
const fillText = (t, u, app) => t.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) => ({ name: (u?.name || 'there').split(' ')[0], app: app === 'tapestry' ? 'Tapestry' : 'Earshelf', plan: u?.plan === 'pro' ? 'Pro' : 'Plus', date: 'a date in the next days', amount: u?.amount ? `$${u.amount.toFixed(2)}` : '', code: '', percent: '', link: '' }[k] ?? ''));

export async function demoRequest(path, { method = 'GET', params = {}, body } = {}) {
  const app = params.product ?? body?.product ?? 'earshelf';
  if (method === 'POST') {
    if (path === 'outreach/preview' || path === 'outreach/send') {
      const all = (await load(`export.${app}`)).rows;
      const ids = body.userIds ?? (await load(`renewals.${app}.${days(body.days, [7, 14, 30])}`)).segments[body.segment]?.map((u) => u.id) ?? [];
      const people = all.filter((u) => ids.includes(u.id)).slice(0, 100); const tpl = (await load(`templates.${app}`)).templates[body.kind];
      if (path === 'outreach/preview') return { count: people.length, willSkip: 0, ready: true, example: people[0] ? { to: people[0].email, subject: fillText(body.subject || tpl.subject, people[0], app), text: fillText(body.body || tpl.body, people[0], app) } : null };
      return { results: [], sent: people.length, failed: 0, skipped: 0, notConfigured: 0, demo: true };
    }
    return { ok: true, demo: true };
  }
  switch (path) {
    case 'me': return { email: 'demo@example.com', role: 'super_admin', products: ['earshelf', 'tapestry'], email_provider: { provider: 'resend', ready: true, from: 'Demo <hello@example.com>' }, push_ready: true };
    case 'overview': return load(`overview.${app}.${days(params.days, [7, 30, 90, 365])}`);
    case 'features': return load(`features.${app}.${days(params.days, [7, 30, 90, 365])}`);
    case 'renewals': return load(`renewals.${app}.${days(params.days, [7, 14, 30])}`);
    case 'users': return usersPage((await load(`export.${app}`)).rows, params);
    case 'export': return load(`export.${app}`);
    case 'user': { const u = (await load(`export.${app}`)).rows.find((x) => x.id === params.id); if (!u) throw new Error('That person is not in the demo.'); return { user: u, outreach: [], usage: u.status === 'free' ? [] : [{ metric: 'ai_requests', used: 14 }, { metric: 'server_tts_minutes', used: 62 }] }; }
    case 'outreach/log': return load(`outreach-log.${app}`);
    case 'tapestry/journeys': return load('journeys.tapestry');
    case 'team': return load('team');
    case 'audience': case 'revenue': case 'templates': case 'usage': case 'offers': return load(`${path}.${app}`);
    default: throw new Error(`Demo has no data for ${path}.`);
  }
}
