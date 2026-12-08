import { isDay, validTimeZone } from './days.ts';

/** A deliberately small, metadata-only vocabulary shared by Earshelf and Tapestry. */
export const ACTIVITY_EVENT_NAMES = [
  'listening_day', 'listening_session', 'document_completed', 'annotation_saved',
  'learning_resource_created', 'flashcard_created', 'flashcard_reviewed',
  'passage_saved', 'passage_added_to_well', 'well_created', 'well_ordered',
  'note_created', 'memorisation_reviewed', 'journey_started', 'journey_completed',
  'milestone_earned', 'journey_day_completed',
] as const;
export type ActivityEventName = (typeof ACTIVITY_EVENT_NAMES)[number];
export type ActivityProduct = 'earshelf' | 'tapestry';
export type ActivityEntityType = 'document' | 'annotation' | 'ai_resource' | 'flashcard' | 'passage' | 'well' | 'journey' | 'badge' | 'session';
export type ActivityPropertyValue = string | number | boolean | null;

/** No content, Scripture text, prayer text, notes, document titles or search terms belong here. */
export interface ProductActivityEvent {
  eventId: string;
  product: ActivityProduct;
  userId: string;
  eventName: ActivityEventName;
  occurredAt: string;
  localDate: string;
  timezone: string;
  entityType?: ActivityEntityType;
  entityId?: string;
  properties?: Record<string, ActivityPropertyValue>;
  schemaVersion: 1;
}

const EVENT_NAMES = new Set<string>(ACTIVITY_EVENT_NAMES);
const ENTITY_TYPES = new Set<string>(['document', 'annotation', 'ai_resource', 'flashcard', 'passage', 'well', 'journey', 'badge', 'session']);
const PROPERTY_KEYS = new Set(['seconds', 'minutes', 'count', 'kind', 'amount', 'xp', 'level', 'completedDays', 'totalDays', 'attempt', 'dayNumber', 'status']);

function safeProperties(input: unknown): Record<string, ActivityPropertyValue> | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined;
  const out: Record<string, ActivityPropertyValue> = {};
  for (const [key, value] of Object.entries(input as Record<string, unknown>).slice(0, 12)) {
    if (!PROPERTY_KEYS.has(key)) continue;
    if (typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1_000_000_000) out[key] = value;
    else if (typeof value === 'boolean' || value === null) out[key] = value;
    else if (typeof value === 'string' && /^[a-z0-9_-]{1,40}$/i.test(value)) out[key] = value;
  }
  return Object.keys(out).length ? out : undefined;
}

export type ActivityEventInput = Omit<ProductActivityEvent, 'schemaVersion' | 'properties'> & { properties?: unknown };

/** Validates and strips unknown/free-text properties before an event can leave a client or server. */
export function makeActivityEvent(input: ActivityEventInput): ProductActivityEvent | null {
  if (!input || (input.product !== 'earshelf' && input.product !== 'tapestry')) return null;
  if (typeof input.eventId !== 'string' || !input.eventId.trim() || input.eventId.length > 128) return null;
  if (typeof input.userId !== 'string' || !input.userId.trim() || input.userId.length > 128) return null;
  if (typeof input.eventName !== 'string' || !EVENT_NAMES.has(input.eventName)) return null;
  if (typeof input.occurredAt !== 'string' || !Number.isFinite(Date.parse(input.occurredAt))) return null;
  if (!isDay(input.localDate) || typeof input.timezone !== 'string' || !validTimeZone(input.timezone)) return null;
  if (input.entityType !== undefined && (typeof input.entityType !== 'string' || !ENTITY_TYPES.has(input.entityType))) return null;
  if (input.entityId !== undefined && (typeof input.entityId !== 'string' || !/^[a-z0-9._:-]{1,128}$/i.test(input.entityId))) return null;
  const properties = safeProperties(input.properties);
  return {
    eventId: input.eventId, product: input.product, userId: input.userId, eventName: input.eventName,
    occurredAt: new Date(input.occurredAt).toISOString(), localDate: input.localDate, timezone: input.timezone,
    ...(input.entityType ? { entityType: input.entityType } : {}), ...(input.entityId ? { entityId: input.entityId } : {}),
    ...(properties ? { properties } : {}), schemaVersion: 1,
  };
}

export function isProductActivityEvent(value: unknown): value is ProductActivityEvent {
  if (!value || typeof value !== 'object') return false;
  const e = value as ProductActivityEvent;
  return makeActivityEvent({ ...e, properties: e.properties }) !== null && e.schemaVersion === 1;
}
