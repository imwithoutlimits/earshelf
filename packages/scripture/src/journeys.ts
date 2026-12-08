import { parseRefKey } from './reference.ts';

/**
 * Scripture journeys: short, ordered paths through Scripture on one theme, one step a day (or whenever the person is ready).
 * A challenge is a journey with calendar pacing. This file holds only REFERENCES and short editorial text. The words of Scripture
 * always come from the licensed translation, never from here and never from AI. Prompts are suggestions to think and pray with;
 * they are not Scripture and promise no outcome. Content is a DRAFT until a person has read every day and set `status` to 'published'.
 */
export type JourneyKind = 'journey' | 'challenge';
export type JourneyStatus = 'draft' | 'review' | 'published' | 'retired';
export interface JourneyDay { dayNumber: number; title: string; intro?: string; passageRefs: string[]; reflectionPrompts: string[]; prayerPrompt?: string; memorizationRef?: string; estimatedMinutes: number }
export interface JourneyDefinition {
  id: string; slug: string; title: string; shortDescription: string; theme: string; kind: JourneyKind;
  durationDays: number; estimatedMinutesPerDay: number; difficulty: 'gentle' | 'standard' | 'in_depth';
  audience: 'individual' | 'family' | 'group';
  /** Goes up whenever the days change, so someone part-way through keeps the version they started. */
  contentVersion: number; status: JourneyStatus;
  /** Who must read it before it is published, and where it came from. */
  editorialNote: string; reviewedBy: string | null;
  days: JourneyDay[];
}

const day = (dayNumber: number, title: string, passageRefs: string[], reflectionPrompts: string[], prayerPrompt: string, memorizationRef: string | undefined, minutes: number, intro?: string): JourneyDay =>
  ({ dayNumber, title, intro, passageRefs, reflectionPrompts, prayerPrompt, memorizationRef, estimatedMinutes: minutes });
const NOTE = 'Draft written for the owner to review. Passage references only; the text is loaded from the enabled translation. Read every day before publishing.';
const J = (id: string, title: string, theme: string, shortDescription: string, kind: JourneyKind, minutes: number, difficulty: JourneyDefinition['difficulty'], days: JourneyDay[]): JourneyDefinition =>
  ({ id, slug: id, title, theme, shortDescription, kind, durationDays: days.length, estimatedMinutesPerDay: minutes, difficulty, audience: 'individual', contentVersion: 1, status: 'draft', editorialNote: NOTE, reviewedBy: null, days });

export const JOURNEYS: JourneyDefinition[] = [
  J('peace-in-anxious-seasons', '7 Days of Peace in Anxious Seasons', 'peace', 'Seven short steps through passages about worry, rest and trust. Read slowly; stay with one phrase.', 'journey', 6, 'gentle', [
    day(1, 'Peace as a gift', ['JHN.14.27', 'PHP.4.6-7'], ['What does peace mean to you today, in plain words?', 'Which phrase here do you want to carry with you?'], 'Tell God honestly what is weighing on you right now.', 'JHN.14.27', 6, 'These words were spoken to people who had every reason to be afraid.'),
    day(2, 'Anxious thoughts', ['1PE.5.7', 'PSA.94.19'], ['What thought keeps returning?', 'What would it look like to hand it over, even for today?'], 'Name the thought out loud to God and ask for help with it.', '1PE.5.7', 5),
    day(3, 'Trusting in uncertainty', ['ISA.26.3', 'PRO.3.5-6'], ['What are you trying to figure out that you cannot?', 'What is one thing you do know about God’s character?'], 'Ask for steadiness where you cannot see ahead.', 'ISA.26.3', 6),
    day(4, 'Finding rest', ['MAT.11.28-30', 'PSA.23.1-6'], ['Where are you tired in a way sleep does not fix?', 'What would rest look like this week?'], 'Bring your weariness to God and ask for rest.', 'MAT.11.28', 7),
    day(5, 'Letting go of worry', ['PSA.55.22', 'MAT.6.25-34'], ['What are you carrying that is not yours to carry?', 'What is one small thing you can do today, and leave the rest?'], 'Hand over what you cannot control, one thing at a time.', 'PSA.55.22', 7),
    day(6, 'Remembering what is true', ['ISA.41.10', 'ROM.8.38-39'], ['What fear feels biggest today?', 'Which line here answers it most directly?'], 'Thank God for what stays true when feelings change.', 'ISA.41.10', 6),
    day(7, 'Looking back', ['PSA.4.8', 'PSA.29.11', '2TH.3.16'], ['What has shifted for you this week, even slightly?', 'What do you want to keep doing?'], 'Thank God for the week, and ask for peace for the days ahead.', 'PSA.4.8', 6, 'If worry feels constant or overwhelming, talking with a doctor or counsellor is part of caring for yourself.'),
  ]),
  J('hope-in-difficult-seasons', '7 Days of Hope in Difficult Seasons', 'hope', 'Passages that hold honest weariness next to hope. Go at your own pace.', 'journey', 6, 'gentle', [
    day(1, 'The God of hope', ['ROM.15.13'], ['What are you hoping for, if you are honest?', 'Where does hope feel thin right now?'], 'Ask for hope you cannot produce on your own.', 'ROM.15.13', 5),
    day(2, 'New every morning', ['LAM.3.21-23'], ['What helps you start again when a day has been hard?', 'What small mercy have you noticed lately?'], 'Thank God for one thing from today, however small.', 'LAM.3.22', 5, 'Lamentations was written in grief. Hope here sits beside sorrow, not instead of it.'),
    day(3, 'Talking to your own heart', ['PSA.42.5-6', 'PSA.43.5'], ['What would you say to your own heart today?', 'What does it mean to hope in God when you do not feel hopeful?'], 'Speak to God about the low places, in your own words.', 'PSA.42.5', 6),
    day(4, 'Strength for the weary', ['ISA.40.28-31'], ['Where are you tired?', 'What would waiting look like, instead of rushing?'], 'Ask for strength for the next step only.', 'ISA.40.31', 6),
    day(5, 'Seeing the bigger picture', ['2CO.4.16-18'], ['What feels permanent right now that might not be?', 'What is quietly being renewed in you?'], 'Ask to see what you cannot see yet.', '2CO.4.16', 6),
    day(6, 'Hope that holds', ['ROM.5.3-5', 'HEB.6.19'], ['What has hard time taught you, even though you did not choose it?', 'What does an anchor make you think of?'], 'Thank God for being steady when you are not.', 'HEB.6.19', 6),
    day(7, 'Waiting with hope', ['PSA.130.5-7'], ['Who or what are you waiting on?', 'What do you want to remember from this week?'], 'Ask for patience and a hope that lasts.', 'PSA.130.5', 5, 'If heaviness lasts, speaking with a doctor or counsellor is part of caring for yourself.'),
  ]),
  J('seven-days-of-gratitude', '7 Days of Gratitude', 'gratitude', 'A seven-day challenge: one passage and one small act of thanks each day.', 'challenge', 5, 'gentle', [
    day(1, 'Enter with thanks', ['PSA.100.1-5'], ['Who or what are you thankful for today?', 'How does it feel to say thanks out loud?'], 'Thank God for three specific things.', 'PSA.100.4', 5),
    day(2, 'Thanks in everything', ['1TH.5.16-18'], ['What is hard to thank God for? What is easy?', 'What might you notice if you looked for good today?'], 'Thank God for something ordinary you usually miss.', '1TH.5.18', 5),
    day(3, 'Remembering His kindness', ['PSA.103.1-5'], ['Which of these benefits do you most need to remember?', 'What has God carried you through?'], 'Thank God for something He has done for you.', 'PSA.103.2', 5),
    day(4, 'Thanks that overflows', ['COL.3.15-17'], ['Who could you thank today, in person or in a message?', 'How might gratitude change how you speak?'], 'Ask God to make thankfulness your habit.', 'COL.3.15', 5),
    day(5, 'Telling the story', ['PSA.107.1-9'], ['Where has God met you when you were stuck or lost?', 'Who needs to hear your story?'], 'Thank God for a time He met you.', 'PSA.107.1', 6),
    day(6, 'Coming back to say thanks', ['LUK.17.11-19'], ['Why do you think one came back?', 'Who have you not thanked yet?'], 'Thank God for people who helped you.', undefined, 6),
    day(7, 'His love endures', ['PSA.136.1-9'], ['What stands out from this week?', 'What is one way you can keep noticing?'], 'Close the week in thanks, in your own words.', 'PSA.136.1', 6),
  ]),
  J('trusting-god-while-waiting', '7 Days of Trusting God While Waiting', 'waiting', 'For seasons of waiting: passages about patience, honesty and trust.', 'journey', 6, 'standard', [
    day(1, 'Take heart', ['PSA.27.13-14'], ['What are you waiting for?', 'What makes waiting hard for you?'], 'Tell God what you are waiting for.', 'PSA.27.14', 5),
    day(2, 'Be still and trust', ['PSA.37.3-7'], ['What would it mean to be still today?', 'What are you tempted to hurry?'], 'Ask for calm while you wait.', 'PSA.37.7', 6),
    day(3, 'Good to wait', ['LAM.3.25-26', 'PSA.62.5-8'], ['Where do you find rest in the middle of waiting?', 'What do you want to say to God about it?'], 'Rest in God, even without an answer.', 'LAM.3.25', 6),
    day(4, 'Keep watching', ['HAB.2.1-3'], ['What are you watching and listening for?', 'What does patience ask of you right now?'], 'Ask for patience and open eyes.', 'HAB.2.3', 6),
    day(5, 'Lifted out', ['PSA.40.1-3'], ['When has waiting ended well for you?', 'What did it teach you?'], 'Thank God for a time He answered, and ask for what you need now.', 'PSA.40.1', 5),
    day(6, 'Held by a promise', ['HEB.6.13-15'], ['What promise are you holding on to?', 'What helps you keep going?'], 'Ask for a faithful heart while you wait.', undefined, 6),
    day(7, 'Waiting with hope', ['JAS.5.7-8', 'ROM.8.24-25'], ['What will you carry from this week?', 'What does patient trust look like for you now?'], 'Offer your waiting to God again, and ask for strength.', 'ROM.8.25', 6),
  ]),
  J('building-a-prayer-rhythm', '7 Days of Building a Prayer Rhythm', 'prayer', 'Simple steps toward a steady, honest prayer life, from the teaching of Jesus and the letters.', 'journey', 7, 'gentle', [
    day(1, 'Praying in private', ['MAT.6.5-8'], ['Where could you pray without interruption?', 'What do you want to say, with no performance?'], 'Pray where only God can hear, even for one minute.', 'MAT.6.6', 6),
    day(2, 'A pattern to follow', ['MAT.6.9-13'], ['Which line of this prayer do you need most today?', 'What would you add in your own words?'], 'Pray the Lord’s Prayer slowly, one line at a time.', 'MAT.6.9', 7),
    day(3, 'Starting the day', ['PSA.5.1-3'], ['What would a short morning prayer look like for you?', 'What time of day suits you best?'], 'Offer the day ahead to God.', 'PSA.5.3', 6),
    day(4, 'Not giving up', ['LUK.18.1-8'], ['What have you stopped praying about?', 'What keeps you going when answers are slow?'], 'Bring back a prayer you set down.', undefined, 7),
    day(5, 'Help in weakness', ['ROM.8.26-27'], ['When do you not know what to pray?', 'What does it mean that you do not carry prayer alone?'], 'Pray simply, even without the right words.', 'ROM.8.26', 6),
    day(6, 'Praying with others', ['JAS.5.13-16'], ['Who could you pray with or for this week?', 'What would you like someone to pray for you?'], 'Pray for someone by name.', 'JAS.5.16', 7),
    day(7, 'Coming with confidence', ['HEB.4.14-16', '1JN.5.14-15'], ['What rhythm will you keep after this week?', 'When will you pray tomorrow?'], 'Choose a time, and offer it to God.', 'HEB.4.16', 7),
  ]),
  J('courage-and-strength', '7 Days of Courage and Strength', 'courage', 'Words spoken to people who were afraid. Courage here is not the absence of fear.', 'journey', 6, 'standard', [
    day(1, 'Be strong and courageous', ['JOS.1.6-9'], ['What is in front of you that feels too big?', 'What does “do not be afraid” mean to you today?'], 'Ask for courage for one specific thing.', 'JOS.1.9', 6),
    day(2, 'Not alone', ['DEU.31.6-8'], ['Where do you feel alone with something hard?', 'What difference does it make to know God goes with you?'], 'Ask for a sense of God’s presence.', 'DEU.31.6', 6),
    day(3, 'Held up', ['ISA.41.10-13'], ['What fear feels biggest today?', 'What would it mean to be held rather than to hold it all?'], 'Hand over the fear you named.', 'ISA.41.10', 6),
    day(4, 'Whom shall I fear?', ['PSA.27.1-5'], ['What are you most afraid of?', 'What do these verses say about where safety is found?'], 'Ask for a steady heart.', 'PSA.27.1', 6),
    day(5, 'A spirit of power', ['2TI.1.6-7'], ['What gift or calling have you been holding back?', 'What is one small step?'], 'Ask for the next step, not the whole road.', '2TI.1.7', 6),
    day(6, 'When I am afraid', ['PSA.56.3-4', 'PSA.118.5-9'], ['What do you do when you are afraid?', 'Where can you turn today?'], 'Tell God you are afraid, and ask for help.', 'PSA.56.3', 7),
    day(7, 'Standing firm', ['1CO.16.13-14', 'PSA.31.24'], ['What has encouraged you most this week?', 'Who needs your courage?'], 'Thank God for the week and ask for strength for what is next.', 'PSA.31.24', 6),
  ]),
];

/** The journeys a person may see: published ones always; drafts and ones in review only when previews are switched on (for the owner's review). */
export function visibleJourneys(includeUnpublished: boolean, list: readonly JourneyDefinition[] = JOURNEYS): JourneyDefinition[] {
  return list.filter((j) => j.status === 'published' || (includeUnpublished && (j.status === 'draft' || j.status === 'review')));
}
export const journeyById = (id: string, list: readonly JourneyDefinition[] = JOURNEYS) => list.find((j) => j.id === id);

/** Problems with a journey's content, in words. Empty means it is well formed (it does not mean a person has reviewed it). */
export function checkJourney(j: JourneyDefinition): string[] {
  const out: string[] = [];
  if (j.days.length !== j.durationDays) out.push('durationDays does not match the number of days');
  j.days.forEach((d, i) => {
    if (d.dayNumber !== i + 1) out.push(`day ${i + 1} is numbered ${d.dayNumber}`);
    if (!d.passageRefs.length) out.push(`day ${d.dayNumber} has no passage`);
    for (const r of [...d.passageRefs, ...(d.memorizationRef ? [d.memorizationRef] : [])]) if (!parseRefKey(r)) out.push(`day ${d.dayNumber}: "${r}" is not a valid reference`);
    for (const r of d.passageRefs) { const p = parseRefKey(r); if (p && p.verseStart === undefined) out.push(`day ${d.dayNumber}: "${r}" has no verse range`); }
    if (!d.reflectionPrompts.length) out.push(`day ${d.dayNumber} has no reflection prompt`);
    if (d.estimatedMinutes < 1 || d.estimatedMinutes > 30) out.push(`day ${d.dayNumber} has an odd time estimate`);
    if (/\b(guarantee|will heal|will cure|always works)\b/i.test(`${d.title} ${d.intro ?? ''} ${d.reflectionPrompts.join(' ')} ${d.prayerPrompt ?? ''}`)) out.push(`day ${d.dayNumber} promises an outcome`);
  });
  if (j.status === 'published' && !j.reviewedBy) out.push('published without a named reviewer');
  return out;
}

/* ---------- a person's journey ---------- */
export type EnrolmentStatus = 'active' | 'paused' | 'completed' | 'left';
export interface Enrolment {
  id: string; journeyId: string;
  /** The version of the content this person started, kept even if the journey is revised. */
  contentVersion: number;
  attempt: number; startDate: string; startedAt: number;
  status: EnrolmentStatus; completedDays: number[]; updatedAt: number; completedAt?: number;
  /** Local timestamps for each completed day, used for private activity history and streak continuity. */
  completedAtByDay?: Record<number, number>;
}
export interface JourneyState { v: 1; enrolments: Enrolment[] }
export const emptyJourneys = (): JourneyState => ({ v: 1, enrolments: [] });

const DAY_MS = 86_400_000;
const parseDate = (d: string) => Date.parse(`${d}T00:00:00Z`);
/** Whole days from one local date to another (both "YYYY-MM-DD"), never negative. */
export const daysBetween = (from: string, to: string): number => Math.max(0, Math.round((parseDate(to) - parseDate(from)) / DAY_MS));

export function readJourneys(v: unknown): JourneyState {
  const o = (v && typeof v === 'object' ? v : {}) as { enrolments?: unknown };
  const list = Array.isArray(o.enrolments) ? o.enrolments : [];
  const enrolments = list.filter((e): e is Enrolment => !!e && typeof e.id === 'string' && typeof e.journeyId === 'string' && Array.isArray(e.completedDays) && typeof e.status === 'string')
    .map((e) => {
      const completedDays = [...new Set(e.completedDays.filter((n) => Number.isInteger(n) && n > 0))].sort((a, b) => a - b);
      const rawTimes = e.completedAtByDay && typeof e.completedAtByDay === 'object' ? e.completedAtByDay as Record<string, unknown> : {};
      const completedAtByDay: Record<number, number> = {};
      for (const [day, at] of Object.entries(rawTimes)) if (completedDays.includes(Number(day)) && Number.isInteger(Number(day)) && Number.isFinite(at) && Number(at) > 0) completedAtByDay[Number(day)] = Number(at);
      return { ...e, completedDays, ...(Object.keys(completedAtByDay).length ? { completedAtByDay } : {}), attempt: e.attempt || 1 };
    });
  return { v: 1, enrolments };
}

export const enrolmentFor = (s: JourneyState, journeyId: string): Enrolment | undefined =>
  s.enrolments.filter((e) => e.journeyId === journeyId && (e.status === 'active' || e.status === 'paused')).sort((a, b) => b.startedAt - a.startedAt)[0];
export const latestFor = (s: JourneyState, journeyId: string): Enrolment | undefined => s.enrolments.filter((e) => e.journeyId === journeyId).sort((a, b) => b.startedAt - a.startedAt)[0];

/** Starts a journey. One that is already under way is not started twice; a finished or left one starts again as a new attempt. */
export function startJourney(s: JourneyState, def: Pick<JourneyDefinition, 'id' | 'contentVersion'>, o: { now: number; localDate: string; id: string }): JourneyState {
  if (enrolmentFor(s, def.id)) return s;
  const attempt = (latestFor(s, def.id)?.attempt ?? 0) + 1;
  return { ...s, enrolments: [...s.enrolments, { id: o.id, journeyId: def.id, contentVersion: def.contentVersion, attempt, startDate: o.localDate, startedAt: o.now, status: 'active', completedDays: [], updatedAt: o.now }] };
}
const change = (s: JourneyState, id: string, fn: (e: Enrolment) => Enrolment): JourneyState => {
  const i = s.enrolments.findIndex((e) => e.id === id);
  if (i < 0) return s;
  const next = fn(s.enrolments[i]);
  return next === s.enrolments[i] ? s : { ...s, enrolments: s.enrolments.map((e, k) => (k === i ? next : e)) };
};

/** Marks a day done. Doing it twice changes nothing. When every day is done, the journey is complete. A day that is not unlocked yet is refused. */
export function completeDay(s: JourneyState, def: JourneyDefinition, enrolmentId: string, day: number, o: { now: number; localDate: string }): JourneyState {
  return change(s, enrolmentId, (e) => {
    if (e.status !== 'active' || e.completedDays.includes(day) || !availableDays(e, def, o.localDate).includes(day)) return e;
    const done = [...e.completedDays, day].sort((a, b) => a - b);
    const finished = def.days.every((d) => done.includes(d.dayNumber));
    return { ...e, completedDays: done, completedAtByDay: { ...(e.completedAtByDay ?? {}), [day]: o.now }, updatedAt: o.now, status: finished ? 'completed' : 'active', completedAt: finished ? o.now : undefined };
  });
}
export const pauseJourney = (s: JourneyState, id: string, now: number) => change(s, id, (e) => (e.status === 'active' ? { ...e, status: 'paused', updatedAt: now } : e));
export const resumeJourney = (s: JourneyState, id: string, now: number) => change(s, id, (e) => (e.status === 'paused' ? { ...e, status: 'active', updatedAt: now } : e));
/** Leaving keeps the record (so it can be started again) but it no longer counts as under way. Nothing else the person saved is touched. */
export const leaveJourney = (s: JourneyState, id: string, now: number) => change(s, id, (e) => (e.status === 'active' || e.status === 'paused' ? { ...e, status: 'left', updatedAt: now } : e));

/**
 * Which days can be done now. A journey is paced by the person: every day is open, and the next one is simply the first not done.
 * A challenge opens one day per calendar day from its start, so a missed day never closes anything: later days stay open once reached.
 */
export function availableDays(e: Pick<Enrolment, 'startDate'>, def: Pick<JourneyDefinition, 'kind' | 'days'>, localDate: string): number[] {
  if (def.kind !== 'challenge') return def.days.map((d) => d.dayNumber);
  const reached = daysBetween(e.startDate, localDate) + 1;
  return def.days.filter((d) => d.dayNumber <= reached).map((d) => d.dayNumber);
}
/** The first day not done that is open now, or null when nothing is open (a challenge whose next day is tomorrow) or all are done. */
export function nextDay(e: Enrolment, def: JourneyDefinition, localDate: string): JourneyDay | null {
  const open = availableDays(e, def, localDate);
  return def.days.find((d) => open.includes(d.dayNumber) && !e.completedDays.includes(d.dayNumber)) ?? null;
}
export function journeyProgress(e: Pick<Enrolment, 'completedDays'>, def: Pick<JourneyDefinition, 'days'>): { done: number; total: number; fraction: number } {
  const total = def.days.length, done = def.days.filter((d) => e.completedDays.includes(d.dayNumber)).length;
  return { done, total, fraction: total ? done / total : 0 };
}
/** Someone part-way through keeps the version they started. When the content has changed, this says whether their progress can move to the new one safely (same number of days). */
export function versionStatus(e: Pick<Enrolment, 'contentVersion'>, def: Pick<JourneyDefinition, 'contentVersion' | 'status'>): 'current' | 'newer' | 'retired' {
  if (def.status === 'retired') return 'retired';
  return e.contentVersion === def.contentVersion ? 'current' : 'newer';
}
export const upgradeEnrolment = (s: JourneyState, def: JourneyDefinition, id: string, now: number) =>
  change(s, id, (e) => (e.contentVersion !== def.contentVersion && e.completedDays.every((d) => d <= def.days.length) ? { ...e, contentVersion: def.contentVersion, updatedAt: now } : e));
