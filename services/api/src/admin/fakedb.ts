/** A tiny in-memory stand-in for the parts of PostgREST the dashboard uses, so its logic can be tested without a database. Tests only. */
type Row = Record<string, unknown>;
export function fakeDb(seed: Record<string, Row[]> = {}) {
  const tables: Record<string, Row[]> = Object.fromEntries(Object.entries(seed).map(([k, v]) => [k, v.map((r) => ({ ...r }))]));
  const keys: Record<string, string[]> = { admin_daily: ['day', 'product', 'kind', 'key'], admin_user_seen: ['user_id', 'product'], admins: ['email'], admin_settings: ['key'], profiles: ['id'] };
  const calls: string[] = [];
  const test = (row: Row, col: string, cond: string): boolean => {
    const [op, ...rest] = cond.split('.'); const val = rest.join('.'); const v = row[col];
    if (op === 'eq') return String(v) === val;
    if (op === 'neq') return String(v) !== val;
    if (op === 'in') return val.replace(/^\(|\)$/g, '').split(',').includes(String(v));
    if (op === 'gte') return String(v) >= val;
    if (op === 'lte') return String(v) <= val;
    if (op === 'gt') return String(v) > val;
    if (op === 'lt') return String(v) < val;
    if (op === 'is') return val === 'null' ? v == null : v != null;
    return true;
  };
  async function rest<T = unknown>(path: string, init: { method?: string; body?: unknown; prefer?: string } = {}): Promise<T> {
    calls.push(`${init.method ?? 'GET'} ${path}`);
    const [name, qs = ''] = path.split('?'); const q = new URLSearchParams(qs); const t = (tables[name] ??= []);
    if ((init.method ?? 'GET') === 'GET') {
      let rows = t.filter((r) => [...q.entries()].every(([k, c]) => ['select', 'order', 'limit', 'offset', 'on_conflict'].includes(k) || test(r, k, c)));
      const order = q.get('order'); if (order) { const [c, dir] = order.split('.'); rows = [...rows].sort((a, b) => (String(a[c]) < String(b[c]) ? -1 : 1) * (dir === 'desc' ? -1 : 1)); }
      const off = Number(q.get('offset') ?? 0), lim = q.get('limit') ? Number(q.get('limit')) : rows.length;
      const sel = q.get('select'); rows = rows.slice(off, off + lim);
      if (sel && sel !== '*') { const cols = sel.split(','); rows = rows.map((r) => Object.fromEntries(cols.map((c) => [c, r[c]]))); }
      return structuredClone(rows) as T;
    }
    if (init.method === 'POST') {
      const body = (Array.isArray(init.body) ? init.body : [init.body]) as Row[]; const k = keys[name] ?? ['id'];
      for (const row of body) {
        if (k.length === 1 && k[0] === 'id' && row.id === undefined) row.id = crypto.randomUUID(); // the real database fills in an id by itself
        const i = t.findIndex((r) => k.every((c) => String(r[c]) === String(row[c])));
        if (i >= 0 && q.get('on_conflict')) t[i] = { ...t[i], ...row }; else if (i >= 0) throw new Error(`duplicate key in ${name}`); else t.push({ ...row });
      }
      return (init.prefer?.includes('return=minimal') ? null : structuredClone(body)) as T;
    }
    if (init.method === 'DELETE') { const keep = t.filter((r) => ![...q.entries()].every(([k, c]) => test(r, k, c))); tables[name] = keep; return null as T; }
    if (init.method === 'PATCH') { for (const r of t) if ([...q.entries()].every(([k, c]) => test(r, k, c))) Object.assign(r, init.body); return null as T; }
    throw new Error(`fakeDb: ${init.method}`);
  }
  return { rest, tables, calls };
}
