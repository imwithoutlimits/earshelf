import { createReporter } from '../../../packages/core/src/monitor.ts';
import { config } from './config.ts';
import { rest } from './persistence.ts';

export const reporter = createReporter({
  dsn: config.sentryDsn, platform: 'node',
  environment: process.env.NODE_ENV === 'production' ? 'production' : 'development',
  release: (process.env.SOURCE_COMMIT ?? process.env.GIT_COMMIT ?? '').slice(0, 7) || undefined,
});

const recentAdminAlerts = new Map<string, number>();
const redact = (value: string) => value
  .replace(/(authorization|token|secret|password)\\s*[:=]\\s*[^\\s,;]+/gi, '$1=[redacted]')
  .replace(/Bearer\\s+[^\\s,;]+/gi, 'Bearer [redacted]')
  .slice(0, 1200);

/**
 * Reports to Sentry and records a rate-limited system alert in the admin audit
 * feed. The audit write is best-effort: it must never break the user request,
 * and Sentry remains the fallback if D1 itself is unavailable.
 */
export const report = (error: unknown, where: string, userId?: string) => {
  void reporter.capture({ error, where, userId });
  const message = redact(error instanceof Error ? error.message : String(error));
  const fingerprint = `${where}|${error instanceof Error ? error.name : 'Error'}|${message}`;
  const now = Date.now();
  const last = recentAdminAlerts.get(fingerprint) ?? 0;
  if (now - last < 10 * 60_000) return;
  recentAdminAlerts.set(fingerprint, now);
  if (recentAdminAlerts.size > 500) {
    for (const [key, at] of recentAdminAlerts) if (now - at >= 10 * 60_000) recentAdminAlerts.delete(key);
  }
  void rest('admin_audit', {
    method: 'POST',
    prefer: 'return=minimal',
    body: {
      actor: 'system',
      action: 'system.error',
      detail: {
        severity: /quota|row.write|database|d1/i.test(message) ? 'warning' : 'error',
        where: String(where).slice(0, 160),
        error: error instanceof Error ? error.name : 'Error',
        message,
        userId: userId ?? null,
        occurredAt: new Date(now).toISOString(),
      },
    },
  }).catch(() => {});
};
