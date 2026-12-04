import type { Product } from './track.ts';

/**
 * Sending email to customers. The provider is chosen by settings, never in code:
 *   resend  - Resend (resend.com), the simplest for reminders to existing customers.
 *   webhook - POSTs the message as JSON to an address you choose, so any service (Zapier, Make, n8n, your own) can send it.
 *   none    - nothing is sent; the dashboard says so instead of pretending.
 * PlusVibe is not built in: it is made for cold outreach campaigns, and its sending API could not be checked from here. If you want it, use the webhook.
 */
export interface EmailConfig {
  provider: 'resend' | 'webhook' | 'none'; from: string; replyTo: string; resendKey: string; webhookUrl: string; webhookToken: string; footer: string;
  appUrls: Record<Product, string>;
}
export interface EmailMessage { to: string; subject: string; text: string; html: string }
export type SendOutcome = { ok: true; id?: string } | { ok: false; error: string; configured: boolean };

export function emailConfigFrom(env: Record<string, string | undefined> = process.env): EmailConfig {
  const e = (k: string) => (env[k] ?? '').trim();
  const wanted = e('EMAIL_PROVIDER').toLowerCase();
  const provider = wanted === 'webhook' && e('EMAIL_WEBHOOK_URL') ? 'webhook' : (wanted === 'resend' || (!wanted && e('RESEND_API_KEY'))) && e('RESEND_API_KEY') ? 'resend' : 'none';
  return { provider, from: e('EMAIL_FROM'), replyTo: e('EMAIL_REPLY_TO'), resendKey: e('RESEND_API_KEY'), webhookUrl: e('EMAIL_WEBHOOK_URL'), webhookToken: e('EMAIL_WEBHOOK_TOKEN'), footer: e('ADMIN_EMAIL_FOOTER'),
    appUrls: { earshelf: e('APP_URL_EARSHELF'), tapestry: e('APP_URL_TAPESTRY') } };
}
export const emailReady = (c: EmailConfig): boolean => c.provider !== 'none' && (c.provider === 'webhook' || !!c.from);

export async function sendEmail(c: EmailConfig, m: EmailMessage, fetchImpl: typeof fetch = fetch): Promise<SendOutcome> {
  if (!emailReady(c)) return { ok: false, configured: false, error: c.provider === 'resend' ? 'EMAIL_FROM is not set' : 'No email provider is set up (see GUIDE, "Admin dashboard").' };
  try {
    if (c.provider === 'resend') {
      const res = await fetchImpl('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: `Bearer ${c.resendKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: c.from, to: [m.to], subject: m.subject, html: m.html, text: m.text, ...(c.replyTo ? { reply_to: c.replyTo } : {}) }) });
      const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
      return res.ok ? { ok: true, id: body.id } : { ok: false, configured: true, error: `Resend ${res.status}: ${body.message ?? 'the email was refused'}` };
    }
    const res = await fetchImpl(c.webhookUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(c.webhookToken ? { Authorization: `Bearer ${c.webhookToken}` } : {}) },
      body: JSON.stringify({ to: m.to, from: c.from || undefined, reply_to: c.replyTo || undefined, subject: m.subject, text: m.text, html: m.html }) });
    return res.ok ? { ok: true } : { ok: false, configured: true, error: `The email webhook answered ${res.status}` };
  } catch (e) { return { ok: false, configured: true, error: e instanceof Error ? e.message : 'The email could not be sent' }; }
}

// ---------------- templates ----------------
export type OutreachKind = 'renewal' | 'trial_ending' | 'cancelling' | 'at_risk' | 'win_back' | 'custom';
export const KINDS: OutreachKind[] = ['renewal', 'trial_ending', 'cancelling', 'at_risk', 'win_back', 'custom'];
export interface TemplateVars { name: string; app: string; plan: string; date: string; amount: string; interval: string; code: string; percent: string; link: string }
export interface Offer { code: string; percent: number | null }

const WITH_OFFER = '\n\nA small thank-you: use the code {{code}}{{percent_text}} at checkout.';
export const TEMPLATES: Record<OutreachKind, { subject: string; body: string }> = {
  renewal: { subject: 'Your {{app}} {{plan}} renews on {{date}}', body: 'Hi {{name}},\n\nA quick heads-up: your {{app}} {{plan}} plan renews on {{date}} for {{amount}}. You do not need to do anything to keep it.\n\nIf you would like to change or cancel it, you can do that from Profile, Manage billing.\n\n{{link}}\n\nThank you for being with us.' },
  trial_ending: { subject: 'Your {{app}} trial ends {{date}}', body: 'Hi {{name}},\n\nYour free {{app}} trial of Pro ends on {{date}}. After that you keep the free plan; upgrading keeps everything you have been using, such as the natural voices.\n\n{{link}}\n\nThanks for trying it.' },
  cancelling: { subject: 'Your {{app}} {{plan}} ends on {{date}}', body: 'Hi {{name}},\n\nYou asked us to stop your {{app}} {{plan}} plan, so it ends on {{date}}. You can keep it any time before then from Profile, Manage billing.\n\nIf something was not right, just reply to this email and tell us. We read every one.\n\n{{link}}' },
  at_risk: { subject: 'We could not take your {{app}} payment', body: 'Hi {{name}},\n\nThe last payment for your {{app}} {{plan}} plan did not go through. Your plan stays on for a few days while we retry. You can update your card from Profile, Manage billing.\n\n{{link}}\n\nThank you.' },
  win_back: { subject: 'Come back to {{app}}?', body: 'Hi {{name}},\n\nYour {{app}} {{plan}} plan ended on {{date}}. If you would like it back, it takes a moment, and everything you saved is still there.\n\n{{link}}' },
  custom: { subject: '', body: '' },
};

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const safeLink = (u: string) => (/^https?:\/\/[^\s<>"]+$/i.test(u) ? u : '');

export function templateVars(p: { name: string; email: string; product: Product; plan: string; dateMs: number | null; amount: number; interval: string | null }, cfg: EmailConfig, offer?: Offer | null): TemplateVars {
  const first = (p.name || '').trim().split(/\s+/)[0] || 'there';
  return {
    name: first, app: p.product === 'tapestry' ? 'Tapestry' : 'Earshelf', plan: p.plan === 'pro' ? 'Pro' : p.plan === 'plus' ? 'Plus' : '',
    date: p.dateMs ? new Date(p.dateMs).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : 'soon',
    amount: p.amount ? `$${p.amount.toFixed(2)}${p.interval === 'year' ? ' for the year' : ''}` : '', interval: p.interval === 'year' ? 'year' : 'month',
    code: offer?.code ?? '', percent: offer?.percent ? String(offer.percent) : '', link: safeLink(cfg.appUrls[p.product]),
  };
}

/** Fills {{placeholders}}. Unknown placeholders are removed, so a typo never reaches a customer as raw braces. Lines left empty by a missing value are dropped. */
export function fill(template: string, v: TemplateVars, offerLine = true): string {
  // The offer sentence is added to the message body only, never to a subject line.
  const withOffer = !offerLine || template.includes('{{code}}') || !v.code ? template : template + WITH_OFFER;
  const percentText = v.percent ? ` for ${v.percent}% off` : '';
  return withOffer.replace(/\{\{percent_text\}\}/g, percentText).replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => (k in v ? (v as unknown as Record<string, string>)[k] : '')).replace(/\n{3,}/g, '\n\n').trim();
}

export function render(subjectT: string, bodyT: string, v: TemplateVars, footer: string): Omit<EmailMessage, 'to'> {
  const subject = fill(subjectT, v, false).replace(/\s*\n\s*/g, ' ').slice(0, 200) || `A note from ${v.app}`;
  const body = fill(bodyT, v);
  const text = footer ? `${body}\n\n--\n${footer}` : body;
  const paras = body.split(/\n{2,}/).map((p) => `<p style="margin:0 0 14px;line-height:1.55">${esc(p).replace(/\n/g, '<br>').replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>')}</p>`).join('');
  const html = `<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;font-size:16px;color:#1c1c1c;max-width:560px">${paras}${footer ? `<p style="margin:22px 0 0;font-size:12px;color:#777;line-height:1.5">${esc(footer).replace(/\n/g, '<br>')}</p>` : ''}</div>`;
  return { subject, text, html };
}
