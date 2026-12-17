/** Redact credential-like values before technical errors enter the admin audit feed. */
export function redactErrorMessage(value: string): string {
  return value
    .replace(/["']?(authorization|token|secret|password|api[_-]?key|access[_-]?key|refresh[_-]?token)["']?\s*[:=]\s*(?:Bearer\s+)?(?:"[^"]*"|'[^']*'|[^\s,;}\]]+)/gi, '$1=[redacted]')
    .replace(/Bearer\s+[^\s,;]+/gi, 'Bearer [redacted]')
    .slice(0, 1200);
}
