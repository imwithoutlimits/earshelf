/**
 * Unfinished Library Recovery: which saved items are worth coming back to, in what order, and why.
 *
 * Everything here is a plain rule on data the app already holds (documents, listening progress, the person's own snooze and dismiss
 * choices). No AI, nothing about what a document says, and the same input always gives the same answer.
 */

export interface RecoveryDoc { id: string; title: string; createdAt: number; lastPlayedAt?: number; durationMin: number; wordCount: number }
export interface RecoveryProgress { index: number; total: number; completed: boolean; updatedAt: number }
/** What the person chose for one document. `dismissed` takes it out of recovery for good until they restore it; a snooze hides it until a time. */
export interface RecoveryMark { snoozedUntil?: number; dismissed?: boolean; at: number }
export type RecoveryMarks = Record<string, RecoveryMark>;

/** continue = started and not near the end; almost = started and nearly done; new = saved recently, not started; stale = left alone for a while. */
export type RecoveryGroup = 'continue' | 'almost' | 'new' | 'stale';

export interface RecoveryItem {
  docId: string;
  group: RecoveryGroup;
  /** Plain words for why this is suggested, e.g. "Last listened 3 days ago". Never guilt. */
  reason: string;
  fraction: number;
  remainingSec: number;
  /** The last time the person did anything with it (listened), or when it was added if they never did. */
  lastActiveAt: number;
  started: boolean;
}

export interface RecoveryOptions {
  /** A started item untouched for this many days is "stale" rather than "continue". Default 30. */
  staleDays?: number;
  /** An unstarted item added within this many days counts as new. Default 14. */
  newDays?: number;
  /** From this fraction on, a started item is "almost done". Default 0.8. */
  almostFraction?: number;
}

export interface RecoveryResult {
  /** Everything eligible, best first. */
  items: RecoveryItem[];
  /** Hidden for now by a snooze that has not run out. */
  snoozed: Array<{ docId: string; until: number }>;
  /** Taken out by the person; kept here only so they can be restored. */
  dismissed: string[];
}

export const DAY_MS = 86_400_000;
export const SNOOZE_CHOICES: Array<{ id: '1w' | '1m'; label: string; days: number }> = [
  { id: '1w', label: 'A week', days: 7 },
  { id: '1m', label: 'A month', days: 30 },
];

export function fractionOf(p: RecoveryProgress | undefined): number {
  if (!p) return 0;
  if (p.completed) return 1;
  return p.total > 1 ? Math.min(1, Math.max(0, p.index / (p.total - 1))) : 0;
}

/** "today", "yesterday", "3 days ago", "2 weeks ago", "4 months ago". */
export function agoWords(then: number, now: number): string {
  const days = Math.max(0, Math.floor((now - then) / DAY_MS));
  if (days < 1) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 14) return `${days} days ago`;
  if (days < 60) return `${Math.floor(days / 7)} weeks ago`;
  const months = Math.floor(days / 30);
  return months < 24 ? `${months} months ago` : `${Math.floor(days / 365)} years ago`;
}

const minutesWords = (sec: number) => { const m = Math.max(1, Math.round(sec / 60)); return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`; };

export function buildRecovery(docs: RecoveryDoc[], progress: Map<string, RecoveryProgress>, marks: RecoveryMarks, now: number, opts: RecoveryOptions = {}): RecoveryResult {
  const staleMs = (opts.staleDays ?? 30) * DAY_MS, newMs = (opts.newDays ?? 14) * DAY_MS, almost = opts.almostFraction ?? 0.8;
  const out: Array<RecoveryItem & { tier: number }> = [];
  const snoozed: RecoveryResult['snoozed'] = [];
  const dismissed: string[] = [];

  for (const d of docs) {
    // Nothing to listen to: an empty document is never "unfinished".
    if (!(d.wordCount > 0) || !(d.durationMin > 0)) continue;
    const p = progress.get(d.id);
    // A finished item stays finished. It comes back only if the person starts it over (progress reset), which makes it unfinished again.
    if (p?.completed) continue;
    const mark = marks[d.id];
    if (mark?.dismissed) { dismissed.push(d.id); continue; }
    if (mark?.snoozedUntil && mark.snoozedUntil > now) { snoozed.push({ docId: d.id, until: mark.snoozedUntil }); continue; }

    const f = fractionOf(p);
    const started = !!p && p.index > 0;
    const lastActiveAt = d.lastPlayedAt ?? (started ? p!.updatedAt : d.createdAt);
    const remainingSec = d.durationMin * 60 * (1 - f);
    const idle = now - lastActiveAt;

    let group: RecoveryGroup, tier: number, reason: string;
    if (started && idle > staleMs) { group = 'stale'; tier = 4; reason = `Last listened ${agoWords(lastActiveAt, now)}`; }
    else if (started && f >= almost) { group = 'almost'; tier = 1; reason = `Almost done: about ${minutesWords(remainingSec)} left`; }
    else if (started) { group = 'continue'; tier = 0; reason = `Last listened ${agoWords(lastActiveAt, now)}`; }
    else if (now - d.createdAt <= newMs) { group = 'new'; tier = 3; reason = `Added ${agoWords(d.createdAt, now)}`; }
    else { group = 'stale'; tier = 4; reason = `Saved ${agoWords(d.createdAt, now)}, not started`; }

    out.push({ docId: d.id, group, reason, fraction: f, remainingSec, lastActiveAt, started, tier });
  }

  // Best first: the tier, then within it whatever matters most for that kind, then the id so equal items never swap places between runs.
  out.sort((a, b) => a.tier - b.tier
    || (a.tier === 1 ? b.fraction - a.fraction : 0)
    || b.lastActiveAt - a.lastActiveAt
    || (a.docId < b.docId ? -1 : a.docId > b.docId ? 1 : 0));
  snoozed.sort((a, b) => a.until - b.until || (a.docId < b.docId ? -1 : 1));
  dismissed.sort();
  return { items: out.map(({ tier: _t, ...rest }) => rest), snoozed, dismissed };
}

/** The home card: one main suggestion and up to three more. */
export function homePicks(items: RecoveryItem[], max = 4): { primary: RecoveryItem | null; more: RecoveryItem[] } {
  return { primary: items[0] ?? null, more: items.slice(1, max) };
}

/** The tabs of the full view. */
export type RecoveryFilter = 'in-progress' | 'not-started' | 'almost' | 'snoozed';
export function filterRecovery(items: RecoveryItem[], f: Exclude<RecoveryFilter, 'snoozed'>): RecoveryItem[] {
  if (f === 'almost') return items.filter((i) => i.group === 'almost');
  if (f === 'in-progress') return items.filter((i) => i.started && i.group !== 'almost');
  return items.filter((i) => !i.started);
}
export type RecoverySort = 'activity' | 'progress' | 'added';
export function sortRecovery(items: RecoveryItem[], by: RecoverySort, addedAt: (id: string) => number): RecoveryItem[] {
  const cmp = (a: RecoveryItem, b: RecoveryItem) => (by === 'progress' ? b.fraction - a.fraction : by === 'added' ? addedAt(b.docId) - addedAt(a.docId) : b.lastActiveAt - a.lastActiveAt) || (a.docId < b.docId ? -1 : a.docId > b.docId ? 1 : 0);
  return [...items].sort(cmp);
}

/* ---------- the person's choices (never mutated: each returns a new set) ---------- */
export function snoozeDoc(marks: RecoveryMarks, docId: string, days: number, now: number): RecoveryMarks {
  return { ...marks, [docId]: { snoozedUntil: now + Math.max(1, days) * DAY_MS, at: now } };
}
export function dismissDoc(marks: RecoveryMarks, docId: string, now: number): RecoveryMarks {
  return { ...marks, [docId]: { dismissed: true, at: now } };
}
export function restoreDoc(marks: RecoveryMarks, docId: string): RecoveryMarks {
  const { [docId]: _gone, ...rest } = marks;
  return rest;
}
/** Forget choices about documents that no longer exist, and snoozes that have run out, so the saved list does not grow forever. */
export function pruneMarks(marks: RecoveryMarks, existing: Set<string>, now: number): RecoveryMarks {
  const out: RecoveryMarks = {};
  for (const [id, m] of Object.entries(marks)) {
    if (!existing.has(id)) continue;
    if (!m.dismissed && !(m.snoozedUntil && m.snoozedUntil > now)) continue;
    out[id] = m;
  }
  return out;
}
/** Cloud settings arrive as plain JSON of unknown shape: keep only what is well formed. */
export function sanitizeMarks(raw: unknown): RecoveryMarks {
  const out: RecoveryMarks = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!v || typeof v !== 'object') continue;
    const m = v as Record<string, unknown>;
    const at = typeof m.at === 'number' && Number.isFinite(m.at) ? m.at : 0;
    if (m.dismissed === true) out[id] = { dismissed: true, at };
    else if (typeof m.snoozedUntil === 'number' && Number.isFinite(m.snoozedUntil)) out[id] = { snoozedUntil: m.snoozedUntil, at };
  }
  return out;
}
