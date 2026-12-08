import { useLiveQuery } from 'dexie-react-hooks';
import { completeDay, emptyJourneys, journeyById, leaveJourney, pauseJourney, readJourneys, resumeJourney, startJourney, upgradeEnrolment, visibleJourneys,
  type JourneyDefinition, type JourneyState } from '@wells/scripture';
import { uid } from '@wells/offline';
import { getSetting, setSetting } from './db';
import { today } from './activity';

/**
 * A person's journeys: which they are on, which days are done. Kept on the device first (works offline) and sent to the person's
 * other devices with the pinned wells (see sync.ts). It is just one setting, `journeys`; the rules live in @wells/scripture.
 */
const KEY = 'journeys';
export const useJourneys = (): JourneyState => readJourneys(useLiveQuery(() => getSetting<unknown>(KEY, null), [], null));

/** Drafts are shown only to someone previewing them: when the build says so (VITE_SHOW_REVIEW_JOURNEYS=1) or this device was switched on with ?journeys=preview. */
export const usePreviewJourneys = (): boolean => !!useLiveQuery(async () => import.meta.env.VITE_SHOW_REVIEW_JOURNEYS === '1' || (await getSetting('journeyPreview', false)), [], false);
export function useVisibleJourneys(): JourneyDefinition[] { const preview = usePreviewJourneys(); return visibleJourneys(preview); }

/** Opening the app with ?journeys=preview (or =off) switches the draft journeys on (or off) for this device only. */
export function applyJourneyPreviewParam() {
  const v = new URLSearchParams(location.search).get('journeys');
  if (v === 'preview') void setSetting('journeyPreview', true);
  else if (v === 'off') void setSetting('journeyPreview', false);
}

async function change(fn: (s: JourneyState) => JourneyState): Promise<void> {
  const cur = readJourneys(await getSetting<unknown>(KEY, null));
  const next = fn(cur);
  if (next !== cur) await setSetting(KEY, next);
}
const stamp = () => ({ now: Date.now(), localDate: today() });
export const startJourneyNow = (def: JourneyDefinition) => change((s) => startJourney(s, def, { ...stamp(), id: uid() }));
export const completeJourneyDay = (def: JourneyDefinition, enrolmentId: string, day: number) => change((s) => completeDay(s, def, enrolmentId, day, stamp()));
export const pauseJourneyNow = (id: string) => change((s) => pauseJourney(s, id, Date.now()));
export const resumeJourneyNow = (id: string) => change((s) => resumeJourney(s, id, Date.now()));
export const leaveJourneyNow = (id: string) => change((s) => leaveJourney(s, id, Date.now()));
export const upgradeJourneyNow = (def: JourneyDefinition, id: string) => change((s) => upgradeEnrolment(s, def, id, Date.now()));
export { emptyJourneys, journeyById };
