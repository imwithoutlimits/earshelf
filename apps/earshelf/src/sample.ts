import { importPaste } from './importers';
import { db } from './db';
import { defaultCleanup, saveImport } from './pipeline';

/** The local, never-synced sample document. Its id always starts with "sample-", so lookups go straight to the index. */
const SAMPLE_PREFIX = 'sample-';
const sampleQuery = () => db.docs.where('id').startsWith(SAMPLE_PREFIX);

/** An original reflection on habit, not a quotation or excerpt. Local-only and never counted as a library document. */
const SAMPLE_TITLE = 'The Path That Remembers';
let creatingSample: Promise<string> | null = null;
const SAMPLE_TEXT = "We tend to imagine that change arrives as a decision: a door opened, a promise made, a new direction chosen. But most of the shape of a life is formed more quietly.\n\nA path through a field is made by feet returning to the same ground. The first crossing may bend the grass only a little. The next follows the faint mark. After many journeys, the route becomes obvious. The ground seems to remember.\n\nA habit works in much the same way. An action repeated becomes easier to begin, not because it has become important overnight, but because the mind has practised the way into it. What once required deliberate effort can gradually become familiar.\n\nThis is not a claim that every habit is good, or that repetition alone guarantees wisdom. A path can lead somewhere useful, or it can carry us in circles. The question is not simply whether we repeat an action. It is whether the direction deserves to become a path.\n\nConsider the small beginning of reading for ten minutes each evening. At first, the hour may be crowded with messages, unfinished tasks and the comfortable pull of distraction. The book is opened, a few pages are read, and little seems to have changed. But the next evening, the book is already nearby. The action has a place in the day. Starting asks for a little less negotiation.\n\nOver time, the practice can become a quiet invitation. A sentence leads to a question; a question leads to another book; an idea begins to alter the way an ordinary problem is seen. The visible result may arrive much later than the repeated act that made it possible.\n\nThere is a useful kindness in understanding this. We do not need to remake an entire life in one afternoon. We can choose one small action, make it easy to begin, and give it a dependable place. When we miss a day, we can return without turning the interruption into a verdict about ourselves.\n\nThe path is not made by never stumbling. It is made by returning.\n\nSo choose carefully what you practise. Give your attention to the actions that move you toward the person you hope to become. Make the first step small enough to take today. Then let tomorrow offer another opportunity.\n\nA life is shaped not only by its grand decisions, but by the ordinary things it learns to do again.";

export function ensureSampleDocument(): Promise<string> {
  if (creatingSample) return creatingSample;
  creatingSample = (async () => {
    const existing = await sampleQuery().first();
    if (existing) return existing.id;
    return saveImport(importPaste(SAMPLE_TEXT, SAMPLE_TITLE), defaultCleanup(), 'clean', undefined, { ephemeral: true });
  })().finally(() => { creatingSample = null; });
  return creatingSample;
}

export async function removeSampleDocument(): Promise<void> {
  const samples = await sampleQuery().toArray();
  for (const sample of samples) {
    await db.transaction('rw', [db.docs, db.sources, db.progress, db.annotations, db.audio, db.cards], async () => {
      await Promise.all([
        db.progress.delete(sample.id),
        db.annotations.where('docId').equals(sample.id).delete(),
        db.audio.where('docId').equals(sample.id).delete(),
        db.cards.where('docId').equals(sample.id).delete(),
        db.sources.delete(sample.id),
        db.docs.delete(sample.id),
      ]);
    });
  }
}
