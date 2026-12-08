import { localDay } from '../../../../packages/activity/src/days.ts';
import { makeActivityEvent, type ProductActivityEvent } from '../../../../packages/activity/src/events.ts';
export { buildSummary, listenedDays, type SummaryInput } from '../../../../packages/activity/src/index.ts';

export interface TapestryXpEvent { id: string; kind: string; ref: string | null; amount: number; day: string; created_at?: string }
export interface TapestryListeningSession { id: string; started_at: string; seconds: number }
export interface TapestryBadgeAward { badge_id: string; earned_at: string }
interface JourneyEnrolment { id: string; journeyId: string; startDate: string; startedAt: number; status: string; completedAt?: number; completedDays?: number[]; completedAtByDay?: Record<number, number>; attempt?: number; updatedAt?: number }


/** Local calendar days on which a person started or completed a journey step. */
export function journeyActivityDays(value: unknown, timezone: string): string[] {
  const raw = value && typeof value === 'object' ? value as { enrolments?: unknown } : {};
  const enrolments = Array.isArray(raw.enrolments) ? raw.enrolments as JourneyEnrolment[] : [];
  const days = new Set<string>();
  for (const e of enrolments) {
    if (typeof e.startDate === 'string' && Number.isFinite(Date.parse(`${e.startDate}T00:00:00Z`))) days.add(e.startDate);
    for (const [day, at] of Object.entries(e.completedAtByDay ?? {})) if ((e.completedDays ?? []).includes(Number(day)) && Number.isFinite(at) && at > 0) days.add(localDay(at, timezone));
    if (!e.completedAtByDay && e.status === 'completed' && Number.isFinite(e.completedAt)) days.add(localDay(e.completedAt!, timezone));
  }
  return [...days];
}

/** Build a private, metadata-only timeline from existing Tapestry records. No new table or content copy is needed. */
export function buildTapestryTimeline(input: {
  userId: string; timezone: string; xpEvents: TapestryXpEvent[]; listeningSessions: TapestryListeningSession[];
  badgeAwards: TapestryBadgeAward[]; journeys?: unknown; now?: number;
}): ProductActivityEvent[] {
  const out: ProductActivityEvent[] = [];
  const xpNames: Record<string, 'passage_saved' | 'passage_added_to_well' | 'well_created' | 'well_ordered' | 'note_created' | 'listening_day'> = {
    save_passage: 'passage_saved', add_to_well: 'passage_added_to_well', create_well: 'well_created',
    order_well: 'well_ordered', write_note: 'note_created', listen_day: 'listening_day',
  };
  for (const row of input.xpEvents) {
    const eventName = xpNames[row.kind];
    if (!eventName) continue;
    const occurredAt = row.created_at && Number.isFinite(Date.parse(row.created_at)) ? row.created_at : `${row.day}T12:00:00.000Z`;
    const event = makeActivityEvent({
      eventId: `xp-${row.id}`, product: 'tapestry', userId: input.userId, eventName, occurredAt,
      localDate: row.day, timezone: input.timezone,
      entityType: row.ref ? (eventName === 'well_created' || eventName === 'well_ordered' ? 'well' : 'passage') : undefined,
      entityId: row.ref ?? undefined, properties: { amount: row.amount, kind: row.kind },
    });
    if (event) out.push(event);
  }
  for (const row of input.listeningSessions) {
    const occurredAt = Number.isFinite(Date.parse(row.started_at)) ? row.started_at : new Date(input.now ?? Date.now()).toISOString();
    const event = makeActivityEvent({ eventId: `listen-${row.id}`, product: 'tapestry', userId: input.userId, eventName: 'listening_session', occurredAt, localDate: localDay(Date.parse(occurredAt), input.timezone), timezone: input.timezone, entityType: 'session', entityId: row.id, properties: { seconds: row.seconds, minutes: Math.round(row.seconds / 60) } });
    if (event) out.push(event);
  }
  for (const row of input.badgeAwards) {
    const event = makeActivityEvent({ eventId: `badge-${row.badge_id}`, product: 'tapestry', userId: input.userId, eventName: 'milestone_earned', occurredAt: row.earned_at, localDate: localDay(Date.parse(row.earned_at), input.timezone), timezone: input.timezone, entityType: 'badge', entityId: row.badge_id });
    if (event) out.push(event);
  }
  const raw = input.journeys && typeof input.journeys === 'object' ? input.journeys as { enrolments?: unknown } : {};
  const enrolments = Array.isArray(raw.enrolments) ? raw.enrolments as JourneyEnrolment[] : [];
  for (const e of enrolments) {
    if (!e || typeof e.id !== 'string' || typeof e.journeyId !== 'string') continue;
    if (Number.isFinite(e.startedAt) && typeof e.startDate === 'string') {
      const event = makeActivityEvent({ eventId: `journey-${e.id}-started`, product: 'tapestry', userId: input.userId, eventName: 'journey_started', occurredAt: new Date(e.startedAt).toISOString(), localDate: e.startDate, timezone: input.timezone, entityType: 'journey', entityId: e.journeyId, properties: { attempt: e.attempt ?? 1 } });
      if (event) out.push(event);
    }
    for (const [day, at] of Object.entries(e.completedAtByDay ?? {})) {
      const dayNumber = Number(day);
      if (!Number.isInteger(dayNumber) || !(e.completedDays ?? []).includes(dayNumber) || !Number.isFinite(at) || at <= 0) continue;
      const event = makeActivityEvent({ eventId: `journey-${e.id}-day-${dayNumber}-completed`, product: 'tapestry', userId: input.userId, eventName: 'journey_day_completed', occurredAt: new Date(at).toISOString(), localDate: localDay(at, input.timezone), timezone: input.timezone, entityType: 'journey', entityId: e.journeyId, properties: { dayNumber, completedDays: Array.isArray(e.completedDays) ? e.completedDays.length : 0, attempt: e.attempt ?? 1 } });
      if (event) out.push(event);
    }
    if (e.status === 'completed' && Number.isFinite(e.completedAt)) {
      const event = makeActivityEvent({ eventId: `journey-${e.id}-completed`, product: 'tapestry', userId: input.userId, eventName: 'journey_completed', occurredAt: new Date(e.completedAt!).toISOString(), localDate: localDay(e.completedAt!, input.timezone), timezone: input.timezone, entityType: 'journey', entityId: e.journeyId, properties: { completedDays: Array.isArray(e.completedDays) ? e.completedDays.length : 0, attempt: e.attempt ?? 1 } });
      if (event) out.push(event);
    }
  }
  return out.sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt)).slice(0, 100);
}
