/**
 * Pure merge rules for bringing server activity back onto a device (fresh install,
 * new phone, cleared storage). The server is the record of truth for anything it
 * has already accepted; work this device has not sent yet is kept unless the
 * server already holds the same event.
 */
export interface LocalEvent { id: string; kind: string; ref: string; day: string; amount: number; at: number; synced: 0 | 1 }
export interface RemoteXpEvent { id: string; kind: string; ref: string | null; amount: number; day: string; created_at?: string }
export interface RemoteDay { day: string; seconds: number }

const keyOf = (kind: string, ref: string | null | undefined, day: string) => `${kind}|${ref ?? ''}|${day}`;

/** Server XP rows as local events, marked synced so they are never sent back. */
export function remoteEvents(xp: RemoteXpEvent[]): LocalEvent[] {
  const seen = new Set<string>();
  const out: LocalEvent[] = [];
  for (const e of xp) {
    if (!e || typeof e.kind !== 'string' || typeof e.day !== 'string') continue;
    const k = keyOf(e.kind, e.ref, e.day);
    if (seen.has(k)) continue; // e.g. a listen_day stored once with ref NULL and once with ''
    seen.add(k);
    const at = e.created_at && Number.isFinite(Date.parse(e.created_at)) ? Date.parse(e.created_at) : Date.parse(`${e.day}T12:00:00Z`);
    out.push({ id: `srv:${e.id}`, kind: e.kind, ref: e.ref ?? '', day: e.day, amount: Number(e.amount) || 0, at: Number.isFinite(at) ? at : 0, synced: 1 });
  }
  return out;
}

/**
 * The event list after a pull: every server event, plus this device's unsent
 * events the server does not already hold. Synced local rows the server no
 * longer returns are dropped (the server copy, with its capped amount, wins).
 */
export function mergeEvents(local: LocalEvent[], xp: RemoteXpEvent[]): LocalEvent[] {
  const remote = remoteEvents(xp);
  const remoteKeys = new Set(remote.map((e) => keyOf(e.kind, e.ref, e.day)));
  const pending = local.filter((e) => e.synced === 0 && !remoteKeys.has(keyOf(e.kind, e.ref, e.day)));
  return [...remote, ...pending];
}

/**
 * Listening seconds per day after a pull. The server total for a day already
 * includes this device's sent time plus every other device's, so a day counts
 * as the larger of the local and server totals — never the sum, which would
 * double-count this device. Unsent local time beyond the server total still
 * shows; the next flush + pull settles the exact figure.
 */
export function mergeDaySeconds(local: Map<string, number>, remote: RemoteDay[]): Map<string, number> {
  const out = new Map(local);
  for (const r of remote) {
    if (!r || typeof r.day !== 'string') continue;
    const secs = Number(r.seconds) || 0;
    if (secs > (out.get(r.day) ?? 0)) out.set(r.day, secs);
  }
  return out;
}
