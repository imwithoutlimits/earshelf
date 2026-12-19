import { useEffect, useRef } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db';
import { loadIntoPlayer, player, useDocStyle, useNarration, useUtterances } from '../hooks';
import { registerDocument } from '../serverVoice';
import { ensureDocumentLocal } from '../sync';

/**
 * Loads a book into the player and starts it, without opening the reader. It renders nothing.
 * It uses the same hooks as the reader (voice settings, pronunciations, narration choices), so the book is read exactly as it would be there.
 */
export function ResumeLoader({ docId, onDone }: { docId: string; onDone: (started: boolean) => void }) {
  const doc = useLiveQuery(() => db.docs.get(docId), [docId], null);
  const utterances = useUtterances(doc ?? undefined);
  const style = useDocStyle(doc?.id); const narr = useNarration();
  const ran = useRef(false);
  const hydrationTried = useRef(false);
  useEffect(() => {
    // A document can exist in the account before it exists on this device
    // (research articles especially). Download it on demand instead of
    // silently giving up, which made queue "Play it now" open Home and do
    // nothing. The live query re-runs when the download lands.
    if (doc !== undefined || ran.current || hydrationTried.current) return;
    hydrationTried.current = true;
    let live = true;
    void ensureDocumentLocal(docId)
      .then(async (local) => {
        if (!live || ran.current) return;
        if (!local && !(await db.docs.get(docId))) { ran.current = true; onDone(false); }
      })
      .catch(async () => {
        if (!live || ran.current) return;
        if (!(await db.docs.get(docId))) { ran.current = true; onDone(false); }
      });
    return () => { live = false; };
  }, [doc, docId, onDone]);
  useEffect(() => {
    if (!doc || !utterances.length || ran.current) return;
    ran.current = true;
    void (async () => {
      try {
        // Without this the natural voice never learns which book is playing when it is started from the library, and the phone's voice reads instead.
        await registerDocument(doc, utterances, style.pause, narr);
        await loadIntoPlayer(doc, utterances); await player.play(); onDone(true);
      } catch { onDone(false); }
    })();
  }, [doc, utterances, onDone]);
  return null;
}
