/**
 * Entries for the Activity timeline.
 *
 * The timeline is built from records saved on the device and from the cloud. Any of them can be damaged (a missing or impossible
 * time, a date that is not a date), and a single bad one must never stop the Activity tab from opening. So every entry is checked
 * here, and a record that cannot be read is left out instead of throwing.
 */
export interface TimelineItem { id: string; eventName: string; occurredAt: string; localDate: string; entityId?: string; properties?: Record<string, string | number | boolean | null> }

/** A real, usable time in milliseconds. Anything else (missing, NaN, zero, out of range) is not. */
export const validTime = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0 && Number.isFinite(new Date(n).getTime());

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** One timeline entry, or null when it cannot be shown. `dayOf` turns a time into the person's local day when the record has no usable date. */
export function timelineEntry(dayOf: (ms: number) => string, id: unknown, eventName: unknown, at: unknown, localDate: unknown, entityId?: unknown, properties?: TimelineItem['properties']): TimelineItem | null {
  if (typeof id !== 'string' || typeof eventName !== 'string' || !validTime(at)) return null;
  return {
    id, eventName, occurredAt: new Date(at).toISOString(),
    localDate: typeof localDate === 'string' && DAY_RE.test(localDate) ? localDate : dayOf(at),
    entityId: typeof entityId === 'string' ? entityId : undefined, properties,
  };
}
