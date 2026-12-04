import { DAY, type AppUser } from './model.ts';
import { TEMPLATES, emailReady, render, sendEmail, templateVars, type EmailConfig, type Offer, type OutreachKind } from './email.ts';
import type { Product } from './track.ts';

type Rest = <T = unknown>(path: string, init?: { method?: string; body?: unknown; prefer?: string }) => Promise<T>;
export type Channel = 'email' | 'push';
export interface PushSub { endpoint: string; keys: { p256dh: string; auth: string } }
export interface OutreachDeps {
  rest: Rest; now: () => number; email: EmailConfig; fetchImpl?: typeof fetch;
  /** Sends one web push; null when push is not set up on this server. */
  push: ((sub: PushSub, message: { title: string; body: string; url: string; tag: string }) => Promise<{ ok: true } | { ok: false; gone: boolean; status: number }>) | null;
  pause?: (ms: number) => Promise<void>;
}
export interface OutreachRequest { product: Product; kind: OutreachKind; channel: Channel; recipients: AppUser[]; subject?: string; body?: string; offer?: Offer | null; actor: string; force?: boolean }
export type Result = { userId: string; email: string; status: 'sent' | 'failed' | 'skipped' | 'not_configured'; error?: string };

export const MAX_PER_SEND = 100;
export const REPEAT_GUARD_DAYS = 7;

/** The date a reminder of this kind is about. */
const dateFor = (u: AppUser, kind: OutreachKind): number | null => (kind === 'trial_ending' ? u.trialEndsAt : kind === 'cancelling' || kind === 'win_back' ? u.endsAt : u.renewsAt ?? u.endsAt);

/** Who has already had this kind of message on this channel within the guard window. */
export async function alreadySent(rest: Rest, now: number, product: Product, kind: OutreachKind, channel: Channel, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const since = new Date(now - REPEAT_GUARD_DAYS * DAY).toISOString();
  const rows = await rest<Array<{ user_id: string }>>(`admin_outreach?product=eq.${product}&kind=eq.${kind}&channel=eq.${channel}&status=eq.sent&created_at=gte.${since}&user_id=in.(${ids.join(',')})&select=user_id`);
  return new Set(rows.map((r) => r.user_id));
}

export function compose(req: Pick<OutreachRequest, 'kind' | 'subject' | 'body' | 'offer' | 'product'>, u: AppUser, cfg: EmailConfig) {
  const t = TEMPLATES[req.kind];
  const v = templateVars({ name: u.name, email: u.email, product: req.product, plan: u.plan === 'free' && u.everPaid ? 'plus' : u.plan, dateMs: dateFor(u, req.kind), amount: u.amount, interval: u.interval }, cfg, req.offer);
  return render(req.subject?.trim() || t.subject, req.body?.trim() || t.body, v, cfg.footer);
}

const firstLine = (text: string) => (text.split(/\n{2,}/).find((p) => p.trim()) ?? '').replace(/\s+/g, ' ').slice(0, 140);

export async function sendOutreach(d: OutreachDeps, req: OutreachRequest): Promise<{ results: Result[]; sent: number; failed: number; skipped: number; notConfigured: number }> {
  if (req.recipients.length > MAX_PER_SEND) throw new Error(`Send to at most ${MAX_PER_SEND} people at a time.`);
  if (req.kind === 'custom' && (!req.subject?.trim() || !req.body?.trim())) throw new Error('A custom message needs a subject and a message.');
  const pause = d.pause ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const ids = req.recipients.map((u) => u.id);
  const recent = req.force ? new Set<string>() : await alreadySent(d.rest, d.now(), req.product, req.kind, req.channel, ids);
  const results: Result[] = []; const rows: Array<Record<string, unknown>> = [];
  const note = (u: AppUser, status: Result['status'], subject: string, error?: string) => {
    results.push({ userId: u.id, email: u.email, status, ...(error ? { error } : {}) });
    rows.push({ product: req.product, user_id: u.id, email: u.email, kind: req.kind, channel: req.channel, subject: subject.slice(0, 200), offer_code: req.offer?.code ?? null, status, error: error ?? null, sent_by: req.actor });
  };
  let first = true;
  for (const u of req.recipients) {
    const msg = compose(req, u, d.email);
    if (recent.has(u.id)) { note(u, 'skipped', msg.subject, `Already sent in the last ${REPEAT_GUARD_DAYS} days`); continue; }
    if (req.channel === 'email') {
      if (!u.email) { note(u, 'failed', msg.subject, 'No email address'); continue; }
      if (!emailReady(d.email)) { note(u, 'not_configured', msg.subject, 'No email provider is set up'); continue; }
      if (!first) await pause(150); first = false; // be gentle with the provider's rate limit
      const out = await sendEmail(d.email, { to: u.email, ...msg }, d.fetchImpl);
      if (out.ok) note(u, 'sent', msg.subject); else note(u, out.configured ? 'failed' : 'not_configured', msg.subject, out.error);
    } else {
      if (!d.push) { note(u, 'not_configured', msg.subject, 'Push reminders are not set up on this server'); continue; }
      if (req.product !== 'earshelf') { note(u, 'not_configured', msg.subject, 'Tapestry does not have push reminders yet'); continue; }
      const subs = await d.rest<Array<{ id: string; payload: { sub: PushSub } }>>(`notifications?select=id,payload&user_id=eq.${u.id}&product=eq.earshelf&kind=eq.push_subscription`);
      if (!subs.length) { note(u, 'skipped', msg.subject, 'Has not turned reminders on'); continue; }
      let ok = 0;
      for (const s of subs) {
        const r = await d.push(s.payload.sub, { title: msg.subject, body: firstLine(msg.text), url: '/', tag: `admin-${req.kind}` });
        if (r.ok) ok++; else if (r.gone) await d.rest(`notifications?id=eq.${s.id}&user_id=eq.${u.id}`, { method: 'DELETE', prefer: 'return=minimal' }).catch(() => {});
      }
      note(u, ok ? 'sent' : 'failed', msg.subject, ok ? undefined : 'The device did not accept the notification');
    }
  }
  if (rows.length) await d.rest('admin_outreach', { method: 'POST', prefer: 'return=minimal', body: rows });
  const count = (s: Result['status']) => results.filter((r) => r.status === s).length;
  return { results, sent: count('sent'), failed: count('failed'), skipped: count('skipped'), notConfigured: count('not_configured') };
}
