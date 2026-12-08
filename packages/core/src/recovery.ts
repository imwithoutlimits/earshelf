/**
 * Unfinished library recovery: which saved documents are worth coming back to, and why.
 * Pure and deterministic (same input, same order), no AI. It only looks at what the app already knows: how far the listener got,
 * when a document was added or last played, and what the person has snoozed or dismissed. Nothing about the content is read.
 */
export interface RecDoc { id: string; durationMin: number; createdAt: number; lastPlayedAt?: number; wordCount?: number }
export interface RecProgress { docId: string; index: number; total: number; completed: boolean; updatedAt: number }
/** What the person told us to leave alone. Snoozed items return by themselves; dismissed ones only when restored. */
export interface RecoveryState { snoozed: Record<string, number>; dismissed: string[] }
export const EMPTY_RECOVERY: RecoveryState = { snoozed: {}, dismissed: [] };

export type RecoveryGroup = 'in_progress' | 'almost_done' | 'not_started' | 'stale';
export interface Recommendation {
  docId: string; group: RecoveryGroup;
  /** One plain sentence saying why this is suggested. */
  reason: string;
  /** 0..1 */
  progress: number; remainingMin: number;
  /** When the person last touched it (or when it was added). */
  activityAt: number;
  tier: number;
}
export interface RecoveryOptions { almostDone?: number; staleDays?: number; recentDays?: number; exclude?: ReadonlySet<string>; max?: number }

const DAY = 86_400_000;

/** "today", "yesterday", "3 days ago", "2 weeks ago", "3 months ago". */
export function ago(then: number, now: number): string {
  const d = Math.max(0, Math.floor((now - then) / DAY));
  if (d === 0) return 'today';
  if (d === 1) return 'yesterday';
  if (d < 14) return `${d} days ago`;
  if (d < 60) return `${Math.floor(d / 7)} weeks ago`;
  return `${Math.floor(d / 30)} months ago`;
}

export const fractionOf = (p?: Pick<RecProgress, 'index' | 'total' | 'completed'>): number => {
  if (!p) return 0;
  if (p.completed) return 1;
  return p.total > 1 ? Math.min(1, Math.max(0, p.index / (p.total - 1))) : 0;
};

/** Can this document be listened to at all? An empty or zero-length one never is suggested. */
export const isPlayable = (d: RecDoc): boolean => d.durationMin > 0 && (d.wordCount === undefined || d.wordCount > 0);

export function isHidden(state: RecoveryState, id: string, now: number): boolean {
  return state.dismissed.includes(id) || (state.snoozed[id] ?? 0) > now;
}

/** The suggestions, best first. Finished, empty, snoozed, dismissed and excluded documents never appear. */
export function rankRecovery(docs: readonly RecDoc[], progress: readonly RecProgress[], state: RecoveryState, now: number, o: RecoveryOptions = {}): Recommendation[] {
  const almost = o.almostDone ?? 0.8, staleMs = (o.staleDays ?? 30) * DAY, recentMs = (o.recentDays ?? 7) * DAY;
  const pm = new Map(progress.map((p) => [p.docId, p]));
  const out: Recommendation[] = [];
  for (const d of docs) {
    if (!isPlayable(d) || o.exclude?.has(d.id) || isHidden(state, d.id, now)) continue;
    const p = pm.get(d.id);
    if (p?.completed) continue;
    const f = fractionOf(p);
    const started = !!p && p.index > 0;
    const activityAt = Math.max(d.lastPlayedAt ?? 0, p?.updatedAt ?? 0) || d.createdAt;
    const remainingMin = Math.max(1, Math.round(d.durationMin * (1 - f)));
    let group: RecoveryGroup, reason: string, tier: number;
    if (started) {
      const idle = now - activityAt;
      if (f >= almost) { group = 'almost_done'; tier = 2; reason = `Almost finished: about ${remainingMin} min left.`; }
      else if (idle >= staleMs) { group = 'stale'; tier = 6; reason = `You were ${Math.round(f * 100)}% through this ${ago(activityAt, now)}.`; }
      else { group = 'in_progress'; tier = 1; reason = `You started this ${ago(activityAt, now)} and are ${Math.round(f * 100)}% through.`; }
    } else {
      group = 'not_started';
      const recent = now - d.createdAt <= recentMs;
      tier = recent ? 4 : 5;
      reason = recent ? `Added ${ago(d.createdAt, now)}. Not started yet.` : `Saved ${ago(d.createdAt, now)} and not opened yet.`;
    }
    out.push({ docId: d.id, group, reason, progress: f, remainingMin, activityAt, tier });
  }
  // Better tier first; within a tier the most recently active first; id last so the order never wobbles.
  out.sort((a, b) => a.tier - b.tier || b.activityAt - a.activityAt || (a.docId < b.docId ? -1 : 1));
  return o.max ? out.slice(0, o.max) : out;
}

/* ---------- what the person chose to hide ---------- */
export const snooze = (s: RecoveryState, id: string, until: number): RecoveryState => ({ ...s, snoozed: { ...s.snoozed, [id]: until } });
export const dismiss = (s: RecoveryState, id: string): RecoveryState => { const sn = { ...s.snoozed }; delete sn[id]; return { snoozed: sn, dismissed: s.dismissed.includes(id) ? s.dismissed : [...s.dismissed, id] }; };
export const restore = (s: RecoveryState, id: string): RecoveryState => { const sn = { ...s.snoozed }; delete sn[id]; return { snoozed: sn, dismissed: s.dismissed.filter((x) => x !== id) }; };
/** Forgets entries for documents that no longer exist, and snoozes that have run out, so the saved list never grows without limit. */
export function pruneRecovery(s: RecoveryState, existing: ReadonlySet<string>, now: number): RecoveryState {
  const sn: Record<string, number> = {};
  for (const [id, until] of Object.entries(s.snoozed)) if (existing.has(id) && until > now) sn[id] = until;
  return { snoozed: sn, dismissed: s.dismissed.filter((id) => existing.has(id)) };
}
/** Reads what was saved, whatever shape it is in. */
export function readRecovery(v: unknown): RecoveryState {
  const o = (v && typeof v === 'object' ? v : {}) as { snoozed?: unknown; dismissed?: unknown };
  const sn: Record<string, number> = {};
  if (o.snoozed && typeof o.snoozed === 'object') for (const [k, t] of Object.entries(o.snoozed as Record<string, unknown>)) if (typeof t === 'number' && Number.isFinite(t)) sn[k] = t;
  return { snoozed: sn, dismissed: Array.isArray(o.dismissed) ? o.dismissed.filter((x): x is string => typeof x === 'string') : [] };
}
