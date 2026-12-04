import { PRICES } from '../../../../packages/billing/src/plans.ts';
import { accessFor, type CreemProductMap } from '../../../../packages/billing/src/creem.ts';
import { countryName, countryFromTimezone } from './geo.ts';
import { CONTENT_FEATURES, FEATURE_LABELS, ROUTE_FEATURES, labelFor, type Product } from './track.ts';

export const DAY = 86_400_000;
export type Plan = 'free' | 'plus' | 'pro';
export type Status = 'free' | 'trial' | 'paid' | 'comped' | 'lapsed';
export type Interval = 'month' | 'year';

export interface AuthUser { id: string; email?: string; created_at?: string; last_sign_in_at?: string; user_metadata?: Record<string, unknown>; app_metadata?: { provider?: string } }
export interface RawData {
  authUsers: AuthUser[];
  profiles: Array<{ id: string; display_name: string | null; timezone: string | null }>;
  entitlements: Array<{ user_id: string; product: string; plan: string; active: boolean; source: string | null; expires_at: string | null }>;
  trials: Array<{ user_id: string; product: string; plan: string; started_at: string; ends_at: string }>;
  subscriptions: Array<{ user_id: string; provider: string; provider_subscription_id: string; variant_id: string | null; status: string; renews_at: string | null; ends_at: string | null; created_at: string; updated_at: string; customer_id: string | null }>;
  seen: Array<{ user_id: string; product: string; first_seen: string; last_seen: string; country: string; country_source: string; device: string; os: string; browser: string }>;
  daily: Array<{ day: string; product: string; kind: string; key: string; n: number }>;
}

/** One person in one app: everything the dashboard shows about them. Times are milliseconds. */
export interface AppUser {
  id: string; email: string; name: string; provider: string; product: Product;
  joined: number; lastSeen: number | null; country: string; countrySource: string; device: string; os: string; browser: string;
  plan: Plan; status: Status; interval: Interval | null; monthly: number; amount: number; renewsAt: number | null; endsAt: number | null; trialEndsAt: number | null;
  subStatus: string; source: string; customerId: string | null; cancelling: boolean; atRisk: boolean; everPaid: boolean;
}

const ms = (s: string | null | undefined): number | null => { if (!s) return null; const t = Date.parse(s); return Number.isNaN(t) ? null : t; };
const rank: Record<string, number> = { free: 0, plus: 1, pro: 2 };
const monthlyOf = (plan: 'plus' | 'pro', interval: Interval) => (interval === 'year' ? PRICES[plan].year / 12 : PRICES[plan].month);
const round2 = (n: number) => Math.round(n * 100) / 100;
const nameOf = (a: AuthUser, display: string | null | undefined): string => {
  const m = a.user_metadata ?? {};
  return String(display || m.full_name || m.name || m.display_name || '').trim();
};

export function buildAppUsers(raw: RawData, product: Product, products: CreemProductMap, now: number): AppUser[] {
  const auth = new Map(raw.authUsers.map((a) => [a.id, a]));
  const prof = new Map(raw.profiles.map((p) => [p.id, p]));
  const ent = new Map(raw.entitlements.filter((e) => e.product === product).map((e) => [e.user_id, e]));
  const tri = new Map(raw.trials.filter((t) => t.product === product).map((t) => [t.user_id, t]));
  const seen = new Map(raw.seen.filter((s) => s.product === product).map((s) => [s.user_id, s]));
  const subs = new Map<string, RawData['subscriptions']>();
  for (const s of raw.subscriptions) { const spec = s.variant_id ? products[s.variant_id] : undefined; if (spec?.product === product) subs.set(s.user_id, [...(subs.get(s.user_id) ?? []), s]); }
  const ids = new Set([...ent.keys(), ...tri.keys(), ...seen.keys(), ...subs.keys()]);

  const out: AppUser[] = [];
  for (const id of ids) {
    const a = auth.get(id); if (!a) continue; // an account that no longer exists
    const p = prof.get(id), e = ent.get(id), t = tri.get(id), s = seen.get(id), mine = subs.get(id) ?? [];
    // The best subscription that still gives access (highest plan, then furthest end).
    let best: { sub: RawData['subscriptions'][number]; plan: 'plus' | 'pro'; interval: Interval; until: number | null } | null = null;
    for (const sub of mine) {
      const spec = products[sub.variant_id as string]; const periodEnd = sub.renews_at ?? sub.ends_at;
      const acc = accessFor({ status: sub.status, periodEnd }, new Date(now));
      if (!acc.active) continue;
      const until = acc.until ? Date.parse(acc.until) : null;
      if (!best || rank[spec.plan] > rank[best.plan] || (rank[spec.plan] === rank[best.plan] && (until ?? Infinity) > (best.until ?? Infinity))) best = { sub, plan: spec.plan, interval: spec.interval, until };
    }
    const entActive = !!e && e.active && rank[e.plan] > 0 && (!e.expires_at || (ms(e.expires_at) ?? 0) > now);
    const paidSource = !!e && ['creem', 'lemonsqueezy'].includes(String(e.source));
    const trialEnds = ms(t?.ends_at);
    const inTrial = !!t && trialEnds !== null && trialEnds > now;
    const ever = mine.length > 0 || (!!e && rank[e.plan] > 0);

    let status: Status, plan: Plan, interval: Interval | null = null, monthly = 0, amount = 0;
    if (best) { status = 'paid'; plan = best.plan; interval = best.interval; monthly = monthlyOf(best.plan, best.interval); amount = PRICES[best.plan][best.interval]; }
    else if (entActive) { status = paidSource ? 'paid' : 'comped'; plan = e!.plan as Plan; }
    else if (inTrial) { status = 'trial'; plan = (t!.plan as Plan) ?? 'pro'; }
    else if (ever) { status = 'lapsed'; plan = 'free'; }
    else { status = 'free'; plan = 'free'; }

    const sub = best?.sub;
    const periodEnd = sub ? ms(sub.renews_at ?? sub.ends_at) : null;        // the real end of the paid period, without the grace days access allows
    const cancelling = !!sub && (sub.status === 'scheduled_cancel' || sub.status === 'canceled'); // paid until the period ends, then gone
    const joined = Math.min(...[ms(t?.started_at), ms(s?.first_seen), ms(a.created_at)].filter((x): x is number => x !== null), Infinity);
    // Most recent subscription of any kind, for win-back (when did access end).
    const lastEnd = mine.map((x) => ms(x.ends_at) ?? ms(x.renews_at)).filter((x): x is number => x !== null).sort((x, y) => y - x)[0] ?? null;
    out.push({
      id, email: a.email ?? '', name: nameOf(a, p?.display_name), provider: a.app_metadata?.provider ?? 'email', product,
      joined: Number.isFinite(joined) ? joined : now, lastSeen: ms(s?.last_seen) ?? ms(a.last_sign_in_at),
      country: s?.country || countryFromTimezone(p?.timezone), countrySource: s?.country ? s.country_source : countryFromTimezone(p?.timezone) ? 'timezone' : '',
      device: s?.device ?? '', os: s?.os ?? '', browser: s?.browser ?? '',
      plan, status, interval, monthly: round2(monthly), amount, renewsAt: sub && !cancelling ? periodEnd : null,
      endsAt: status === 'paid' ? (cancelling ? periodEnd : null) : status === 'lapsed' ? lastEnd : null,
      trialEndsAt: status === 'trial' ? trialEnds : null, subStatus: sub?.status ?? '', source: e?.source ?? '', customerId: sub?.customer_id ?? mine.find((x) => x.customer_id)?.customer_id ?? null,
      cancelling, atRisk: sub?.status === 'past_due', everPaid: ever,
    });
  }
  return out;
}

// ---------- overview ----------
const dayKey = (t: number) => new Date(t).toISOString().slice(0, 10);
export function dayRange(now: number, days: number): string[] { return Array.from({ length: days }, (_, i) => dayKey(now - (days - 1 - i) * DAY)); }
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : 0);

export function overview(users: AppUser[], daily: RawData['daily'], product: Product, now: number, days: number) {
  const count = (f: (u: AppUser) => boolean) => users.filter(f).length;
  const paid = users.filter((u) => u.status === 'paid');
  const mrr = round2(paid.reduce((n, u) => n + u.monthly, 0));
  const since = now - days * DAY, prevSince = now - 2 * days * DAY;
  const joinedIn = count((u) => u.joined >= since), joinedPrev = count((u) => u.joined >= prevSince && u.joined < since);
  const dayList = dayRange(now, days);
  const perDay = new Map<string, number>(); for (const u of users) perDay.set(dayKey(u.joined), (perDay.get(dayKey(u.joined)) ?? 0) + 1);
  let running = count((u) => u.joined < Date.parse(dayList[0]));
  const signups = dayList.map((d) => { const n = perDay.get(d) ?? 0; running += n; return { day: d, n, total: running }; });
  const activeRows = daily.filter((r) => r.product === product && r.kind === 'active' && r.key === 'users');
  const activeByDay = new Map(activeRows.map((r) => [r.day, Number(r.n)]));
  const firstTracked = activeRows.map((r) => r.day).sort()[0] ?? null;
  const renewing = paid.filter((u) => !u.cancelling && u.renewsAt !== null && u.renewsAt <= now + 7 * DAY);
  return {
    product, generatedAt: new Date(now).toISOString(), days,
    kpis: {
      users: users.length, newUsers: joinedIn, newUsersPrev: joinedPrev,
      active: { day: count((u) => u.lastSeen !== null && u.lastSeen >= now - DAY), week: count((u) => u.lastSeen !== null && u.lastSeen >= now - 7 * DAY), month: count((u) => u.lastSeen !== null && u.lastSeen >= now - 30 * DAY) },
      free: count((u) => u.status === 'free' || u.status === 'lapsed'), trial: count((u) => u.status === 'trial'), paid: paid.length, comped: count((u) => u.status === 'comped'),
      plus: count((u) => (u.status === 'paid' || u.status === 'comped') && u.plan === 'plus'), pro: count((u) => (u.status === 'paid' || u.status === 'comped') && u.plan === 'pro'),
      lapsed: count((u) => u.status === 'lapsed'), conversion: pct(paid.length, users.length),
      mrr, arr: round2(mrr * 12), arpu: paid.length ? round2(mrr / paid.length) : 0,
      cancelling: paid.filter((u) => u.cancelling).length, atRisk: count((u) => u.atRisk), renewingSoon: renewing.length, renewingSoonValue: round2(renewing.reduce((n, u) => n + u.amount, 0)),
    },
    signups,
    active: { since: firstTracked, series: dayList.map((d) => ({ day: d, n: activeByDay.get(d) ?? null })) },
    plans: [
      { key: 'free', label: 'Free', n: count((u) => u.plan === 'free' && u.status !== 'trial') },
      { key: 'trial', label: 'In trial', n: count((u) => u.status === 'trial') },
      { key: 'plus', label: 'Plus', n: count((u) => (u.status === 'paid' || u.status === 'comped') && u.plan === 'plus') },
      { key: 'pro', label: 'Pro', n: count((u) => (u.status === 'paid' || u.status === 'comped') && u.plan === 'pro') },
    ],
  };
}

// ---------- the people list ----------
export interface UserFilter { q?: string; plan?: string; status?: string; country?: string; device?: string; sort?: string; dir?: 'asc' | 'desc'; page?: number; pageSize?: number }
export function usersPage(users: AppUser[], f: UserFilter) {
  const q = (f.q ?? '').trim().toLowerCase();
  let rows = users.filter((u) => (!q || u.email.toLowerCase().includes(q) || u.name.toLowerCase().includes(q))
    && (!f.plan || (f.plan === 'free' ? u.plan === 'free' : u.plan === f.plan)) && (!f.status || u.status === f.status)
    && (!f.country || (f.country === 'unknown' ? !u.country : u.country === f.country)) && (!f.device || u.device === f.device));
  const key = f.sort ?? 'joined'; const dir = f.dir === 'asc' ? 1 : -1;
  const val = (u: AppUser): number | string => (key === 'email' ? u.email.toLowerCase() : key === 'plan' ? rank[u.plan] : key === 'lastSeen' ? u.lastSeen ?? 0 : key === 'monthly' ? u.monthly : key === 'country' ? u.country : u.joined);
  rows = [...rows].sort((a, b) => { const x = val(a), y = val(b); return (x < y ? -1 : x > y ? 1 : 0) * dir; });
  const pageSize = Math.min(100, Math.max(5, f.pageSize ?? 25)); const pages = Math.max(1, Math.ceil(rows.length / pageSize)); const page = Math.min(pages, Math.max(1, f.page ?? 1));
  return { total: rows.length, page, pages, pageSize, rows: rows.slice((page - 1) * pageSize, page * pageSize) };
}

// ---------- audience ----------
const tally = <T>(items: T[], key: (t: T) => string) => { const m = new Map<string, number>(); for (const i of items) m.set(key(i), (m.get(key(i)) ?? 0) + 1); return [...m].sort((a, b) => b[1] - a[1]); };
export function audience(users: AppUser[]) {
  const total = users.length;
  const countries = tally(users, (u) => u.country || '').map(([code, n]) => ({ code, name: countryName(code), n, pct: pct(n, total), paid: users.filter((u) => (u.country || '') === code && u.status === 'paid').length }));
  const named = (rows: Array<[string, number]>, unknown = 'Unknown') => rows.map(([k, n]) => ({ key: k || unknown, n, pct: pct(n, total) }));
  return {
    total, countries,
    known: { country: total - (countries.find((c) => c.code === '')?.n ?? 0), device: users.filter((u) => u.device).length },
    countrySource: { network: users.filter((u) => u.countrySource === 'network').length, timezone: users.filter((u) => u.countrySource === 'timezone').length },
    devices: named(tally(users, (u) => u.device)), os: named(tally(users, (u) => u.os)), browsers: named(tally(users, (u) => u.browser)), providers: named(tally(users, (u) => u.provider)),
  };
}

// ---------- features ----------
export interface ContentRow { key: string; user_id: string; at: number }
export function featureRanking(product: Product, daily: RawData['daily'], content: ContentRow[], now: number, days: number) {
  const since = dayKey(now - (days - 1) * DAY), prevSince = dayKey(now - (2 * days - 1) * DAY);
  const uses = new Map<string, { n: number; prev: number; people: Set<string> | null }>();
  const slot = (k: string) => { let s = uses.get(k); if (!s) uses.set(k, (s = { n: 0, prev: 0, people: null })); return s; };
  // Everything this app could show, so a feature nobody uses appears at the bottom with a zero instead of being missing.
  for (const f of Object.values(ROUTE_FEATURES)) if (!f.app || f.app === product) slot(f.key);
  for (const f of CONTENT_FEATURES) if (!f.app || f.app === product) slot(f.key);
  for (const r of daily) { if (r.product !== product || r.kind !== 'feature') continue; const s = slot(r.key); if (r.day >= since) s.n += Number(r.n); else if (r.day >= prevSince) s.prev += Number(r.n); }
  for (const c of content) { const s = slot(c.key); s.people ??= new Set(); const d = dayKey(c.at); if (d >= since) { s.n += 1; s.people.add(c.user_id); } else if (d >= prevSince) s.prev += 1; }
  const rows = [...uses].map(([key, s]) => ({
    key, label: labelFor(key), uses: s.n, previous: s.prev, change: s.prev ? Math.round(((s.n - s.prev) / s.prev) * 100) : s.n ? null : 0,
    people: s.people ? s.people.size : null, kind: s.people ? 'created' : 'used',
  })).sort((a, b) => b.uses - a.uses || a.label.localeCompare(b.label));
  const top = rows[0]?.uses ?? 0;
  return { product, days, rows: rows.map((r, i) => ({ ...r, rank: i + 1, share: top ? Math.round((r.uses / top) * 100) : 0 })), total: rows.reduce((n, r) => n + r.uses, 0) };
}

// ---------- revenue ----------
export interface BillingEvent { event_type: string; processed_at: string | null; payload: Record<string, unknown> }
/** The Creem product id an event is about. Creem sends either the id or the whole product. */
export function eventProductId(payload: Record<string, unknown>): string | null {
  const obj = (payload.object ?? {}) as Record<string, unknown>; const p = obj.product;
  return typeof p === 'string' ? p : p && typeof p === 'object' && typeof (p as Record<string, unknown>).id === 'string' ? ((p as Record<string, unknown>).id as string) : null;
}
const monthKey = (t: number) => new Date(t).toISOString().slice(0, 7);

export function revenue(users: AppUser[], subs: RawData['subscriptions'], events: BillingEvent[], product: Product, products: CreemProductMap, now: number) {
  const paid = users.filter((u) => u.status === 'paid');
  const mrr = round2(paid.reduce((n, u) => n + u.monthly, 0));
  const cell = (plan: 'plus' | 'pro', interval: Interval) => { const us = paid.filter((u) => u.plan === plan && u.interval === interval); return { plan, interval, n: us.length, mrr: round2(us.reduce((n, u) => n + u.monthly, 0)) }; };
  // Money in, estimated from list prices of "paid" events (Creem is the source of truth for exact amounts, taxes and refunds).
  const thisMonth = monthKey(now), lastMonth = monthKey(new Date(now).setUTCMonth(new Date(now).getUTCMonth() - 1));
  const money = { thisMonth: 0, lastMonth: 0, payments: 0, refunds: 0 };
  const perMonth = new Map<string, number>();
  for (const ev of events) {
    const t = ev.processed_at ? Date.parse(ev.processed_at) : NaN; if (Number.isNaN(t)) continue;
    const spec = products[eventProductId(ev.payload) ?? '']; if (!spec || spec.product !== product) continue;
    const price = PRICES[spec.plan][spec.interval]; const m = monthKey(t);
    if (ev.event_type === 'subscription.paid') { perMonth.set(m, (perMonth.get(m) ?? 0) + price); if (m === thisMonth) { money.thisMonth += price; money.payments++; } if (m === lastMonth) money.lastMonth += price; }
    else if (ev.event_type === 'refund.created') { perMonth.set(m, (perMonth.get(m) ?? 0) - price); if (m === thisMonth) { money.thisMonth -= price; money.refunds++; } if (m === lastMonth) money.lastMonth -= price; }
  }
  const months = Array.from({ length: 12 }, (_, i) => { const d = new Date(now); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - (11 - i)); return monthKey(d.getTime()); });
  const mine = subs.filter((s) => products[s.variant_id ?? '']?.product === product);
  const bornIn = (m: string) => mine.filter((s) => monthKey(Date.parse(s.created_at)) === m).length;
  const endedIn = (m: string) => mine.filter((s) => ['canceled', 'expired'].includes(s.status) && monthKey(Date.parse(s.updated_at)) === m).length;
  const cancelling = paid.filter((u) => u.cancelling), risky = users.filter((u) => u.atRisk);
  return {
    product, estimated: true,
    mrr, arr: round2(mrr * 12), arpu: paid.length ? round2(mrr / paid.length) : 0, payers: paid.length,
    grid: [cell('plus', 'month'), cell('plus', 'year'), cell('pro', 'month'), cell('pro', 'year')],
    money: { thisMonth: round2(money.thisMonth), lastMonth: round2(money.lastMonth), payments: money.payments, refunds: money.refunds },
    byMonth: months.map((m) => ({ month: m, revenue: round2(perMonth.get(m) ?? 0), newSubs: bornIn(m), ended: endedIn(m) })),
    atRisk: { cancelling: cancelling.length, cancellingMrr: round2(cancelling.reduce((n, u) => n + u.monthly, 0)), pastDue: risky.length, pastDueMrr: round2(risky.reduce((n, u) => n + u.monthly, 0)) },
    comped: users.filter((u) => u.status === 'comped').length,
  };
}

// ---------- renewals and reminders ----------
export type Segment = 'renewing' | 'trial_ending' | 'cancelling' | 'at_risk' | 'win_back';
export const SEGMENTS: Segment[] = ['renewing', 'trial_ending', 'cancelling', 'at_risk', 'win_back'];
export function inSegment(u: AppUser, seg: Segment, now: number, days: number): boolean {
  switch (seg) {
    case 'renewing': return u.status === 'paid' && !u.cancelling && !u.atRisk && u.renewsAt !== null && u.renewsAt >= now - DAY && u.renewsAt <= now + days * DAY;
    case 'trial_ending': return u.status === 'trial' && u.trialEndsAt !== null && u.trialEndsAt <= now + Math.min(days, 7) * DAY;
    case 'cancelling': return u.status === 'paid' && u.cancelling && u.endsAt !== null && u.endsAt <= now + days * DAY * 2;
    case 'at_risk': return u.atRisk;
    case 'win_back': return u.status === 'lapsed' && u.endsAt !== null && u.endsAt >= now - 90 * DAY;
  }
}
export function renewals(users: AppUser[], now: number, days: number) {
  const out = {} as Record<Segment, AppUser[]>;
  for (const seg of SEGMENTS) {
    const key = (u: AppUser) => (seg === 'renewing' ? u.renewsAt : seg === 'trial_ending' ? u.trialEndsAt : seg === 'win_back' ? -(u.endsAt ?? 0) : u.endsAt ?? 0) ?? 0;
    out[seg] = users.filter((u) => inSegment(u, seg, now, days)).sort((a, b) => key(a) - key(b));
  }
  return out;
}

// ---------- usage and limits ----------
export interface Meter { key: string; label: string; unit: string; used: number; limit: number | null; pct: number | null; level: 'ok' | 'warn' | 'danger' | 'none'; projected: number | null; note: string }
export function meter(key: string, label: string, unit: string, used: number, limit: number | null, projected: number | null = null, note = ''): Meter {
  const p = limit ? Math.round((used / limit) * 1000) / 10 : null;
  const pp = limit && projected !== null ? (projected / limit) * 100 : p;
  return { key, label, unit, used: round2(used), limit, pct: p, level: pp === null ? 'none' : (p ?? 0) >= 90 || pp >= 100 ? 'danger' : (p ?? 0) >= 70 || pp >= 85 ? 'warn' : 'ok', projected: projected === null ? null : Math.round(projected), note };
}
/** How far through the month we are, as a fraction, so "so far" can be projected to the end of the month. */
export function monthProgress(now: number): { fraction: number; daysLeft: number; start: string; end: string } {
  const d = new Date(now); const y = d.getUTCFullYear(), m = d.getUTCMonth();
  const start = Date.UTC(y, m, 1), end = Date.UTC(y, m + 1, 1);
  return { fraction: Math.max(0.03, (now - start) / (end - start)), daysLeft: Math.max(0, Math.ceil((end - now) / DAY)), start: dayKey(start), end: dayKey(end - DAY) };
}
export { FEATURE_LABELS };
