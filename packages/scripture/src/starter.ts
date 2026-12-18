import { parseRefKey, verseCount, type Ref } from './reference.ts';

export type Link = 'direct' | 'related' | 'common';
export const LINK_LABEL: Record<Link, string> = { direct: 'Direct thematic connection', related: 'Related theme', common: 'Commonly associated passage' };
export interface StarterItem { ref: string; link: Link; note?: string }
export interface StarterWell { id: string; name: string; description: string; intro: string; tags: string[]; items: StarterItem[]; prompts: string[]; memorize: string; status: 'draft' | 'reviewed' }

const d = (ref: string, note?: string): StarterItem => ({ ref, link: 'direct', note });
const r = (ref: string, note?: string): StarterItem => ({ ref, link: 'related', note });
const c = (ref: string, note?: string): StarterItem => ({ ref, link: 'common', note });
const W = (id: string, name: string, tags: string[], description: string, intro: string, items: StarterItem[], prompts: string[], memorize: string): StarterWell => ({ id, name, description, intro, tags, items, prompts, memorize, status: 'draft' });

/**
 * Editorial draft. Every passage is a reference only: the words come from the licensed translation. Each list is ordered to move from the most direct passage outward,
 * and every item can be reviewed and removed. Items marked common carry a context note so nothing is read as a promise it does not make.
 */
export const STARTER_WELLS: StarterWell[] = [
  W('peace-when-worried', 'Peace When Worried', ['peace', 'anxiety', 'worry', 'trust'], 'Passages for restless minds and heavy thoughts.', 'These passages speak to worry and the peace they describe. Read slowly; stay with one phrase.',
    [d('PHP.4.6-7'), d('1PE.5.7'), d('MAT.6.25-34'), d('PSA.94.19'), d('ISA.26.3'), d('JHN.14.27'), c('PSA.55.22'), r('PSA.29.11'), r('PRO.12.25'), r('PHP.4.8-9'), r('PSA.27.1-14'), r('PSA.34.1-22'), r('PSA.46.1-11'), r('PSA.55.1-21'), r('PSA.91.1-16'), r('PSA.121.1-8'), r('PSA.139.1-18'), r('ISA.40.27-31'), r('MAT.6.19-24'), r('MAT.11.25-30'), r('JHN.14.1-26'), r('JHN.16.16-33'), r('ROM.8.18-39'), r('1PE.5.6'), r('1PE.5.8-11')],
    ['What are you carrying that you could hand over today?', 'Which phrase here do you most want to remember?'], 'PHP.4.6-7'),
  W('courage-for-difficult-days', 'Courage for Difficult Days', ['courage', 'fear', 'strength'], 'Passages about facing fear and hard things.', 'Courage in these passages is not the absence of fear. Read them as words spoken to people who were afraid.',
    [d('JOS.1.9'), d('ISA.41.10'), d('DEU.31.1-8'), d('PSA.27.1'), d('2TI.1.7'), d('PSA.56.1-13'), d('ISA.43.1-7'), r('PSA.118.6'), r('1CO.16.13'), r('PSA.31.24'), r('JOS.1.1-8'), r('PSA.27.2-14'), r('PSA.46.1-11'), r('PSA.91.1-16'), r('DAN.3.8-30'), r('DAN.6.1-28'), r('MAT.14.22-33'), r('MRK.4.35-41'), r('LUK.8.22-25'), r('ACT.4.23-31'), r('2TI.1.3-6'), r('2TI.1.8-14'), r('HEB.11.32-40'), r('HEB.12.1-3'), r('1PE.3.13-17')],
    ['What difficult thing is in front of you today?', 'What would taking one small step look like?'], 'JOS.1.9'),
  W('hope-when-discouraged', 'Hope When Discouraged', ['hope', 'discouragement', 'perseverance'], 'Passages for low days and long roads.', 'These passages hold hope next to honest weariness. If heaviness lasts, speaking with a doctor or counsellor is part of caring for yourself.',
    [d('ROM.15.13'), d('LAM.3.21-23'), d('PSA.42.5'), d('PSA.71.1-24'), d('ISA.40.1-31'), d('2CO.4.7-18'), c('JER.29.11', 'Written to exiles in Babylon. Read it with Jeremiah 29:4-14 for its setting.'), r('LAM.3.19-20'), r('LAM.3.24-33'), r('PSA.42.1-4'), r('PSA.42.6-11'), r('PSA.43.1-5'), r('PSA.130.1-4'), r('PSA.146.1-10'), r('ISA.49.8-16'), r('ROM.5.1-11'), r('ROM.8.18-39'), r('ROM.15.4-12'), r('1PE.1.3-9'), r('REV.21.1-7'), r('HEB.6.13-20'), r('1TH.4.13-18')],
    ['What feels heavy right now, in plain words?', 'Where have you seen even a small sign of hope lately?'], 'ROM.15.13'),
  W('faith-and-trust', 'Faith and Trust', ['faith', 'trust', 'uncertainty'], 'Passages about trusting when things are unclear.', 'Several of these were written by people who did not have answers. Trust here is often a choice made in the dark.',
    [d('PRO.3.5-6'), d('PSA.37.1-11'), d('ISA.12.1-6'), d('HEB.11.1-16'), d('MRK.9.14-29'), d('PSA.62.1-12'), d('2CO.5.1-10'), r('PSA.9.10'), c('HAB.3.1-19'), r('GEN.12.1-9'), r('GEN.15.1-6'), r('GEN.22.1-19'), r('EXO.14.10-31'), r('DEU.8.1-10'), r('PSA.73.1-28'), r('PRO.3.1-4'), r('PRO.3.7-12'), r('MAT.8.5-13'), r('ROM.4.13-25'), r('HEB.11.17-40')],
    ['What are you trying to control that you could loosen your grip on?', 'What has helped you trust before?'], 'PRO.3.5-6'),
  W('healing-and-comfort', 'Healing and Comfort', ['healing', 'comfort', 'sickness'], 'Passages about care and comfort in sickness and pain.', 'These passages speak of God\u2019s care for the hurting. They do not replace medical care, and they do not promise a particular outcome.',
    [d('PSA.147.3'), d('PSA.103.2-4'), d('JER.17.14'), d('ISA.40.1-11'), r('PSA.119.50'), r('PSA.6.1-10'), r('PSA.13.1-6'), r('PSA.23.1-6'), r('PSA.30.1-12'), r('PSA.34.1-22'), r('PSA.41.1-13'), r('PSA.42.1-11'), r('PSA.73.21-28'), r('PSA.103.1'), r('PSA.103.5-22'), r('PSA.107.1-22'), r('PSA.147.1-2'), r('PSA.147.4-11'), r('ISA.53.1-6'), r('MAT.8.1-17'), r('MAT.9.18-26'), r('MRK.5.21-43'), r('LUK.8.40-56'), r('JHN.11.1-44'), r('2CO.1.3-11'), r('REV.21.1-5')],
    ['What do you most need comfort for today?', 'Who could you let know how you are really doing?'], 'PSA.147.3'),
  W('wisdom-and-direction', 'Wisdom and Direction', ['wisdom', 'guidance', 'decisions'], 'A substantial listening collection on wisdom, discernment and the choices that shape a life.', 'These passages treat wisdom as something asked for and practised. They offer guidance for how to decide, not a script for what to decide.',
    [d('JAS.1.5'), d('PSA.32.8'), d('PRO.2.1-22'), d('PSA.119.105'), d('PRO.16.1-9'), d('ISA.30.21'), d('PSA.25.4-5'), r('PRO.11.14'), r('COL.1.9'), r('PRO.1.1-33'), r('PRO.3.1-26'), r('PRO.4.1-27'), r('PRO.8.1-36'), r('PRO.9.1-18'), r('PRO.19.20-23'), r('PRO.20.1-7'), r('PRO.24.3-7'), r('ECC.3.1-15'), r('1KI.3.5-15'), r('DAN.2.14-23'), r('DAN.6.1-5'), r('ISA.11.1-5'), r('JAS.1.2-4'), r('JAS.1.6-8'), r('JAS.1.19-27'), r('JAS.3.13-18'), r('COL.1.1-8'), r('COL.1.10-14'), r('EPH.1.15-23'), r('EPH.3.14-21')],
    ['What decision are you holding?', 'Who is a wise person you could ask?'], 'JAS.1.5'),
  W('provision-and-contentment', 'Provision and Contentment', ['provision', 'contentment', 'enough'], 'Passages about need, enough, and being content.', 'Contentment in these passages sits beside real need. Notice where they speak of daily care rather than abundance.',
    [d('PHP.4.11-13', 'Paul wrote this from prison.'), d('PSA.23.1-6'), d('1TI.6.6-19'), d('HEB.13.1-6'), d('PSA.145.14-21'), d('MAT.6.31-33'), c('PHP.4.19', 'Written to a church that had supported Paul. Read it with Philippians 4:10-18.'), r('MAT.6.19-30'), r('MAT.6.34'), r('LUK.12.13-34'), r('1KI.17.8-16'), r('2KI.4.1-7'), r('EXO.16.1-18'), r('DEU.8.1-18'), r('PSA.34.8-10'), r('PSA.37.18-26'), r('PSA.65.9-13'), r('PSA.104.10-28'), r('PRO.30.7-9'), r('PHP.4.10'), r('PHP.4.14-18'), r('PHP.4.20'), r('2CO.8.1-15'), r('2CO.9.6-15')],
    ['What is enough for today?', 'What are you grateful already has been provided?'], 'HEB.13.5'),
  W('gratitude', 'Gratitude', ['gratitude', 'thanksgiving', 'praise'], 'Passages of thanks and praise.', 'Short passages for noticing what you have been given.',
    [d('PSA.100.1-5'), d('1TH.5.12-24'), d('PSA.107.1'), d('PSA.136.1-3'), d('PSA.103.1-2'), d('PSA.9.1-2'), d('PSA.95.1-2'), r('JAS.1.17'), r('PSA.9.3-20'), r('PSA.107.2-43'), r('PSA.136.4-26'), r('PSA.103.3-22'), r('PSA.95.3-11'), r('PSA.65.1-13'), r('PSA.92.1-15'), r('PSA.111.1-10'), r('PSA.116.1-19'), r('PSA.118.1-29'), r('PSA.145.1-21'), r('PSA.150.1-6'), r('COL.3.12-17'), r('EPH.5.15-21'), r('LUK.17.1-19')],
    ['What are three small things from today you are thankful for?', 'Who could you thank?'], '1TH.5.16-18'),
  W('forgiveness', 'Forgiveness', ['forgiveness', 'mercy', 'reconciliation'], 'Passages on forgiving and being forgiven.', 'Forgiveness here runs both ways: being forgiven and forgiving. Take the one that is yours today.',
    [d('PSA.103.1-22'), d('1JN.1.9'), d('EPH.4.17-32'), d('COL.3.1-17'), d('MAT.6.9-15'), d('MAT.18.15-35'), d('PSA.32.1-2'), d('MIC.7.14-20'), r('LUK.6.37'), r('PSA.51.1-2'), r('PSA.32.3-11'), r('PSA.51.3-19'), r('PSA.130.1-8'), r('ISA.1.10-20'), r('ISA.43.22-28'), r('LUK.7.36-50'), r('LUK.15.11-32'), r('LUK.23.32-43'), r('JHN.8.1-11'), r('ROM.12.9-21')],
    ['Is there something you need to be forgiven for, or to forgive?', 'What would setting it down feel like?'], 'EPH.4.31-32'),
  W('grief-and-comfort', 'Grief and Comfort', ['grief', 'comfort', 'loss'], 'Passages for loss and for those who mourn.', 'These passages sit with sorrow and do not hurry it. Grief does not follow a schedule.',
    [d('PSA.34.1-22'), d('MAT.5.1-12'), d('REV.21.1-7'), d('2CO.1.3-11'), d('JHN.11.1-44'), d('1TH.4.13-18'), d('PSA.56.1-13'), r('PSA.30.5'), r('PSA.126.5-6'), r('ROM.8.38-39'), r('PSA.6.1-10'), r('PSA.13.1-6'), r('PSA.22.1-31'), r('PSA.42.1-11'), r('PSA.77.1-20'), r('PSA.88.1-18'), r('PSA.116.1-19'), r('PSA.130.1-8'), r('PSA.147.1-20'), r('ISA.40.1-11'), r('ISA.61.1-4'), r('LUK.7.11-17')],
    ['Who or what are you missing today?', 'What is one memory you would like to hold gently?'], 'PSA.34.18'),
  W('morning-strength', 'Morning Strength', ['morning', 'strength', 'new day'], 'A deep Scripture collection for beginning the day with strength and purpose.', 'Listen through the collection at your own pace, then carry one phrase with you into the day.',
    [d('LAM.3.19-33'), d('PSA.143.8'), d('PSA.5.1-12'), d('PSA.90.14'), d('PSA.118.24'), d('PSA.46.1'), d('ISA.33.2'), r('NEH.8.10'), r('PSA.28.7'), r('PSA.59.16'), r('EXO.15.2'), c('PHP.4.4-9', 'Paul is speaking of contentment and prayer in every circumstance, not of achieving anything he wants.'), r('PSA.19.1-14'), r('PSA.27.1-14'), r('PSA.30.1-12'), r('PSA.63.1-11'), r('PSA.90.1-13'), r('PSA.92.1-15'), r('PSA.118.1-23'), r('PSA.143.1-7'), r('PSA.143.9-12'), r('ISA.40.1-31'), r('ISA.50.4-11'), r('MAT.6.25-34'), r('MRK.1.35-39'), r('LUK.5.1-11'), r('EPH.6.10-18')],
    ['What is one thing you want to carry into today?', 'What would make today a good day, however small?'], 'LAM.3.22-23'),
  W('evening-reflection', 'Evening Reflection', ['evening', 'rest', 'sleep'], 'Passages for winding down.', 'Quiet passages for the end of the day. Set a sleep timer if you like.',
    [d('PSA.4.8'), d('PSA.91.1-2'), d('PSA.121.1-8'), d('PSA.23.1-6'), d('PSA.63.6-7'), d('PSA.134.1-3'), d('PSA.3.5'), r('PSA.16.7-9'), r('PSA.139.23-24'), r('PRO.3.24'), r('PSA.127.2'), r('PSA.3.1-4'), r('PSA.3.6-8'), r('PSA.4.1-7'), r('PSA.91.3-16'), r('PSA.63.1-5'), r('PSA.63.8-11'), r('PSA.139.1-18'), r('PSA.143.1-12'), r('PSA.130.1-8'), r('PSA.116.1-19'), r('PSA.19.1-14'), r('PSA.90.1-17'), r('MAT.11.25-30'), r('MRK.4.35-41'), r('JHN.14.1-6'), r('PHP.4.4-9'), r('1PE.5.6-11')],
    ['What from today do you want to set down?', 'What went well, even a little?'], 'PSA.4.8'),
  W('before-a-difficult-conversation', 'Before a Difficult Conversation', ['conversation', 'speech', 'reconciliation'], 'Passages on speaking with care.', 'These passages are about how we speak: slowly, honestly and kindly. Read them before you go in.',
    [d('PRO.15.1'), d('JAS.1.19-20'), d('COL.4.6'), d('EPH.4.15'), d('EPH.4.29'), d('PSA.141.3'), d('PSA.19.14'), r('PRO.18.13'), r('MAT.5.23-24'), r('PRO.12.18'), c('EXO.4.11-12', 'Moses is being sent to speak to Pharaoh; the setting is his fear of speaking.'), r('PRO.10.11-21'), r('PRO.12.13-17'), r('PRO.15.2-4'), r('PRO.15.18-23'), r('PRO.16.21-28'), r('PRO.17.9-17'), r('PRO.18.1-12'), r('PRO.25.11-15'), r('PRO.26.17-28'), r('PRO.29.11-20'), r('ECC.5.1-7'), r('MAT.5.38-48'), r('MAT.7.1-5'), r('MAT.18.15-20'), r('LUK.6.27-36'), r('JAS.1.21-27'), r('JAS.3.1-18'), r('EPH.4.17-28'), r('COL.3.12-17'), r('COL.4.2-5'), r('1PE.3.8-12')],
    ['What do you most want the other person to understand?', 'What do you most need to hear from them?'], 'PRO.15.1'),
  W('patience-and-waiting', 'Patience and Waiting', ['patience', 'waiting', 'perseverance'], 'Passages for seasons of waiting.', 'Waiting in these passages is active and often painful. They do not say it is easy.',
    [d('PSA.27.14'), d('PSA.37.7'), d('ISA.30.18'), d('LAM.3.25-26'), d('PSA.40.1-3'), d('ROM.8.24-25'), d('JAS.5.7-8'), d('PSA.130.5-6'), d('MIC.7.7'), r('GAL.6.9'), r('HAB.2.3'), r('ROM.12.12'), r('HEB.10.36'), r('ECC.3.1-8'), r('GEN.16.1-16'), r('GEN.21.1-7'), r('GEN.29.15-30'), r('EXO.2.11-25'), r('PSA.27.1-13'), r('PSA.37.1-6'), r('PSA.37.8-11'), r('PSA.40.4-17'), r('PSA.62.1-12'), r('ISA.30.15-17'), r('ISA.40.27-31'), r('LAM.3.19-24'), r('LAM.3.27-33'), r('HAB.2.1-2'), r('ROM.5.1-5'), r('ROM.8.18-23'), r('ROM.8.26-27'), r('GAL.6.7-8'), r('GAL.6.10'), r('HEB.6.9-20'), r('HEB.10.32-35'), r('HEB.10.37-39'), r('JAS.5.9-11'), r('1PE.5.6-11')],
    ['What are you waiting for?', 'What is one thing you can do while you wait?'], 'PSA.27.14'),
  W('purpose-and-calling', 'Purpose and Calling', ['purpose', 'calling', 'work'], 'Passages about meaning, gifts and work.', 'Calling in these passages is often ordinary: faithful work, shared gifts, and doing justice. Read them as invitations to look, not as a map.',
    [d('EPH.2.10'), d('1PE.4.7-11'), d('COL.3.23-24'), d('PSA.138.8'), d('MIC.6.8'), d('ISA.6.8'), d('PSA.90.17'), r('1CO.12.4-7'), r('MAT.5.14-16'), r('ROM.12.4-8'), c('EST.4.1-17', 'The message to Esther is part of the account of her risk in approaching the king.'), c('PHP.1.6', 'Paul is speaking of a church\u2019s shared work, not a personal guarantee.'), r('GEN.12.1-9'), r('EXO.3.1-22'), r('1SA.3.1-21'), r('ISA.6.1-7'), r('JER.1.4-10'), r('MAT.9.35-38'), r('MAT.25.14-30'), r('LUK.4.14-21'), r('JHN.15.1-17'), r('ACT.9.1-22'), r('ROM.12.1-3'), r('1CO.12.8-31'), r('EPH.4.1-16'), r('COL.3.12-22')],
    ['What work or task feels most like yours?', 'Who benefits when you do it well?'], 'MIC.6.8'),
  W('family-and-relationships', 'Family and Relationships', ['family', 'love', 'friendship'], 'Passages on love, family and friendship.', 'Relationships in these passages are shown with both joy and effort. Use them to bring someone to mind.',
    [d('ECC.4.9-12'), d('PRO.17.17'), d('COL.3.12-21'), d('1CO.13.1-13'), d('1JN.4.7-8'), d('ROM.12.9-10'), d('PHP.2.3-4'), r('JOS.24.15'), r('EPH.6.1-4'), r('PRO.27.17'), r('PSA.133.1'), r('PRO.18.24'), c('RUT.1.1-18', 'Ruth is speaking to her mother-in-law, not a spouse.'), r('GEN.2.18-25'), r('1SA.1.1-28'), r('PSA.127.1-5'), r('PSA.128.1-6'), r('PSA.133.2-3'), r('PRO.31.10-31'), r('MAT.5.21-26'), r('MAT.7.24-27'), r('MAT.18.1-6'), r('MAT.19.3-9'), r('MRK.10.13-16'), r('JHN.13.1-17'), r('JHN.15.9-17'), r('EPH.5.21-33'), r('1PE.3.1-12')],
    ['Who comes to mind first?', 'What is one kind thing you could do for them this week?'], 'PRO.17.17'),
  W('revelation-and-knowledge', 'Wisdom, Revelation and Knowledge', ['revelation', 'knowledge', 'discernment', 'understanding'], 'Scriptures on wisdom, spiritual understanding, discernment and the knowledge of God.', 'Follow the theme through prayers for insight, accounts of God revealing what is hidden, and teaching about wisdom. These passages are read in their original contexts; they are not a formula for private certainty.',
    [d('EPH.1.15-23'), d('EPH.2.1-10'), d('EPH.3.1-21'), d('COL.1.1-23'), d('ISA.11.1-5'), d('DAN.1.17-21'), d('DAN.2.14-30'), d('DAN.4.1-18'), d('DAN.5.1-31'), d('DAN.6.1-5'), d('1KI.3.5-15'), d('EXO.31.1-11'), d('1CO.2.1-16'), d('1CO.12.1-11'), d('JAS.1.2-8'), d('PRO.2.1-22'), d('PRO.8.1-36'), d('LUK.24.13-35'), d('JHN.16.12-15'), d('1JN.2.18-27'), d('ROM.11.33-36'), d('DAN.2.31-49'), d('DAN.7.1-14'), d('JOB.28.1-28'), d('EXO.18.13-27'), d('1KI.4.29-34')],
    ['Where do you need wisdom or clearer understanding?', 'What does this passage show about the source and purpose of wisdom?'], 'EPH.1.17-18'),
];
export const GENERIC_PROMPTS = ['What phrase stands out to you?', 'What concern are you bringing to this passage?', 'What would you like to remember today?', 'What part would you like to revisit?'];

export const refOf = (k: string): Ref => { const x = parseRefKey(k); if (!x) throw new Error(`Bad reference ${k}`); return x; };
/** About 10 seconds a verse read slowly, plus a short pause between passages. */
export function estimateMinutes(w: StarterWell): number {
  const sec = w.items.reduce((n, i) => n + Math.max(1, verseCount(refOf(i.ref))) * 10 + 4, 0);
  return Math.max(1, Math.round(sec / 60));
}

/** Checks every starter passage against the imported text: the chapter must exist and be long enough. Returns the problems, empty when all is well. */
export function validateStarter(verses: (book: number, chapter: number) => number | undefined): string[] {
  const bad: string[] = [];
  for (const w of STARTER_WELLS) for (const i of w.items) {
    const r = refOf(i.ref); const max = verses(r.book.n, r.chapter);
    if (max === undefined) bad.push(`${w.id}: ${i.ref} (chapter not found)`);
    else if ((r.verseEnd ?? r.verseStart ?? 1) > max || (r.verseStart ?? 1) > max) bad.push(`${w.id}: ${i.ref} (chapter has ${max} verses)`);
  }
  return bad;
}
