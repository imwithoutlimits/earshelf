import { TZ_COUNTRY } from './tzCountry.ts';

/** Two-letter country code from an IANA timezone like "Africa/Lagos". UTC and other region-less zones give ''. */
export function countryFromTimezone(tz: unknown): string {
  return typeof tz === 'string' ? (TZ_COUNTRY[tz.trim()] ?? '') : '';
}

/**
 * Where a request came from, as well as we can tell without a location database.
 * Cloudflare adds CF-IPCountry when the API address is proxied through it ("XX" and "T1" mean unknown / Tor). Otherwise the timezone the app
 * already stores for the person is used. The source is kept so the dashboard can say how sure it is.
 */
export function countryOf(headers: Record<string, string | string[] | undefined>, profileTimezone?: unknown): { code: string; source: 'network' | 'timezone' | '' } {
  const raw = headers['cf-ipcountry'];
  const h = (Array.isArray(raw) ? raw[0] : raw ?? '').toString().trim().toUpperCase();
  if (/^[A-Z]{2}$/.test(h) && h !== 'XX' && h !== 'T1') return { code: h, source: 'network' };
  const fromTz = countryFromTimezone(profileTimezone);
  return fromTz ? { code: fromTz, source: 'timezone' } : { code: '', source: '' };
}

let names: Intl.DisplayNames | null = null;
/** "NG" becomes "Nigeria". Falls back to the code when the runtime has no name for it. */
export function countryName(code: string): string {
  if (!code) return 'Unknown';
  try { names ??= new Intl.DisplayNames(['en'], { type: 'region' }); return names.of(code) ?? code; } catch { return code; }
}
