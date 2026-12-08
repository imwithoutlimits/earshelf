import { mergeDays } from '@wells/core';
import type { AnnotationRecord, CardRecord, DocRecord, ListeningRecord, ProgressRecord, RemoteDayRecord } from './db';
import type { AiResourceRecord } from './aiResources';

export interface LearningTimelineEntry { id: string; at: number; title: string; detail: string; docId?: string; blockId?: string }
export interface LearningActivityInput {
  docs: DocRecord[]; progress: ProgressRecord[]; annotations: AnnotationRecord[]; resources: AiResourceRecord[];
  cards: CardRecord[]; listening: ListeningRecord[]; remoteDays: RemoteDayRecord[];
}
export interface LearningActivitySummary { completed: number; reviewed: number; saved: number; resources: number; entries: LearningTimelineEntry[] }

const minutesText = (seconds: number) => {
  const minutes = Math.floor(Math.max(0, seconds) / 60);
  return minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} min`;
};

/** Builds a local, privacy-preserving learning history from the existing Earshelf records. */
export function buildLearningActivity(input: LearningActivityInput): LearningActivitySummary {
  const titleByDoc = new Map(input.docs.map((doc) => [doc.id, doc.title]));
  const completed = input.progress.filter((p) => p.completed);
  const reviewed = input.cards.filter((c) => !c.deletedAt && c.reps > 0 && c.updatedAt > c.createdAt);
  const activeCards = input.cards.filter((c) => !c.deletedAt);
  const savedResources = input.resources.filter((r) => r.status === 'complete');
  const entries: LearningTimelineEntry[] = [];
  for (const p of completed) entries.push({ id: `done:${p.docId}`, at: p.updatedAt, title: 'Finished a document', detail: titleByDoc.get(p.docId) ?? 'A document in your library', docId: p.docId });
  for (const a of input.annotations.filter((a) => !a.deletedAt)) entries.push({ id: `ann:${a.id}`, at: a.createdAt, title: a.kind === 'highlight' ? 'Saved a highlight' : a.kind === 'bookmark' ? 'Bookmarked a passage' : 'Added a note', detail: titleByDoc.get(a.docId) ?? 'A document in your library', docId: a.docId, blockId: a.blockId });
  for (const r of savedResources) entries.push({ id: `resource:${r.id}`, at: r.createdAt, title: 'Created a learning resource', detail: `${r.title} · ${titleByDoc.get(r.docId) ?? 'A document in your library'}`, docId: r.docId });
  for (const c of reviewed) entries.push({ id: `review:${c.id}:${c.updatedAt}`, at: c.updatedAt, title: 'Reviewed a flashcard', detail: titleByDoc.get(c.docId ?? '') ?? 'Spaced-repetition review', docId: c.docId, blockId: c.blockId });
  for (const row of mergeDays(input.listening, input.remoteDays)) if (row.seconds > 0) entries.push({ id: `listen:${row.day}`, at: new Date(`${row.day}T12:00:00`).getTime(), title: 'Spent time listening', detail: `${minutesText(row.seconds)} · ${row.day}` });
  return {
    completed: completed.length, reviewed: reviewed.length,
    saved: input.annotations.filter((a) => !a.deletedAt).length + activeCards.length,
    resources: savedResources.length,
    entries: entries.sort((a, b) => b.at - a.at).slice(0, 12),
  };
}
