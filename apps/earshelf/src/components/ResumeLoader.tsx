import { useEffect, useRef } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db';
import { loadIntoPlayer, player, useDocStyle, useNarration, useUtterances } from '../hooks';
import { registerDocument } from '../serverVoice';
import { ensureDocumentLocal } from '../sync';
import { joinHydration } from '../resumeHydration';

/**
 * Loads a book into the player and starts it, without opening the reader. It renders nothing.
 * It uses the same hooks as the reader (voice settings, pronunciations, narration choices), so the book is read exactly as it would be there.
 *
 * Hydration is idempotent: Strict Mode cleanup/replay and parent rerenders
 * (which replace the inline onDone) join the in-flight download instead of
 * stranding the loader, and the latest onDone is always the one called.
 */
export function ResumeLoader({ docId, onDone }: { docId: string; onDone: (started: boolean) => void }) {
  const doc = useLiveQuery(() => db.docs.get(docId), [docId], null);
  const utterances = useUtterances(doc ?? undefined);
  const style = useDocStyle(doc?.id); const narr = useNarration();
  const ran = useRef(false);
  const done = useRef(false);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  const finish = (started: boolean) => {
    if (done.current) return;
    done.current = true;
    onDoneRef.current(started);
  };
  useEffect(() => {
    // A document can exist in the account before it exists on this device
    // (research articles especially). Download it on demand instead of
    // silently giving up, which made queue "Play it now" open Home and do
    // nothing. The live query re-runs when the download lands. No cleanup
    // cancels this: a replayed effect joins the same attempt, and if the
    // document is genuinely unavailable the failure is still reported.
    if (doc !== undefined || ran.current || done.current) return;
    void joinHydration(docId, async () => {
      const local = await ensureDocumentLocal(docId);
      return !!local || !!(await db.docs.get(docId));
    }).then((local) => {
      if (!local && !ran.current) finish(false);
    });
    // onDone is read through a ref, so an unstable inline callback from the
    // parent never retriggers or suppresses hydration.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, docId]);
  useEffect(() => {
    if (!doc || !utterances.length || ran.current || done.current) return;
    ran.current = true;
    void (async () => {
      try {
        // Without this the natural voice never learns which book is playing when it is started from the library, and the phone's voice reads instead.
        await registerDocument(doc, utterances, style.pause, narr);
        await loadIntoPlayer(doc, utterances); await player.play(); finish(true);
      } catch { finish(false); }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, utterances]);
  return null;
}
