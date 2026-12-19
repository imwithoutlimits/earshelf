import { useEffect, useState } from 'react';
import { journeyProgress, availableDays, enrolmentFor, latestFor, nextDay, parseRefKey, formatReference, versionStatus, daysBetween, type Enrolment, type JourneyDay, type JourneyDefinition } from '@wells/scripture';
import { Sheet, ActionIconRow, type ActionIcon } from '@wells/ui';
import { loadPassage, type Passage } from '../data';
import { useTranslation } from '../tr';
import { player } from '../audio';
import { today } from '../activity';
import { Icon, PlayGlyph } from '../ui';
import { useNav } from '../nav';
import { completeJourneyDay, leaveJourneyNow, pauseJourneyNow, resumeJourneyNow, startJourneyNow, upgradeJourneyNow, useJourneys, useVisibleJourneys } from '../journeys';

const mins = (j: JourneyDefinition) => `${j.estimatedMinutesPerDay} min a day`;
const PromptNote = () => <p className="sm mut" style={{ marginTop: 6 }}>These are suggestions to think and pray with. They are not Scripture.</p>;

function Bar({ fraction }: { fraction: number }) { return <div className="bar" aria-hidden><i style={{ width: `${Math.round(fraction * 100)}%` }} /></div>; }

/** Browse: the journeys under way, then the rest. Nothing is hidden behind a sign-in. */
export function JourneysScreen() {
  const nav = useNav(); const state = useJourneys(); const list = useVisibleJourneys();
  const going = list.filter((j) => enrolmentFor(state, j.id));
  const rest = list.filter((j) => !enrolmentFor(state, j.id));
  const card = (j: JourneyDefinition) => {
    const e = enrolmentFor(state, j.id); const done = latestFor(state, j.id)?.status === 'completed';
    const p = e ? journeyProgress(e, j) : null;
    return (
      <button key={j.id} className="item" style={{ width: '100%', textAlign: 'left', flexDirection: 'column', alignItems: 'stretch', gap: 6 }} onClick={() => nav.go({ t: 'journey', id: j.id })}>
        <span className="row between"><span className="t b">{j.title}</span>{j.kind === 'challenge' && <span className="sm tx">Challenge</span>}</span>
        <span className="sm mut">{j.shortDescription}</span>
        <span className="sm mut">{j.durationDays} days · {mins(j)}{done ? ' · Completed' : e?.status === 'paused' ? ' · Paused' : ''}</span>
        {p && <Bar fraction={p.fraction} />}
      </button>
    );
  };
  return (
    <div className="screen">
      <button className="icon-btn plain" aria-label="Back" onClick={nav.back} style={{ marginLeft: -10 }}><Icon n="left" /></button>
      <h1 className="h1" style={{ fontSize: 34, marginTop: 4 }}>Scripture journeys</h1>
      <p className="mut" style={{ marginTop: 6 }}>A few days with Scripture on one theme. Go at your own pace; nothing is lost if you miss a day.</p>
      {list.length === 0 && <p className="mut" style={{ marginTop: 16 }} role="status">No journeys are available yet.</p>}
      {going.length > 0 && <><div className="label" style={{ margin: '18px 0 4px' }}>Your journeys</div>{going.map(card)}</>}
      {rest.length > 0 && <><div className="label" style={{ margin: '18px 0 4px' }}>{going.length ? 'Explore more' : 'Explore'}</div>{rest.map(card)}</>}
    </div>
  );
}

/** One journey: what it is, a taste of day 1, the days, and starting, pausing or leaving it. */
export function JourneyDetail({ id }: { id: string }) {
  const nav = useNav(); const state = useJourneys(); const list = useVisibleJourneys();
  const [leaving, setLeaving] = useState(false);
  const def = list.find((j) => j.id === id);
  if (!def) return <div className="screen"><button className="icon-btn plain" aria-label="Back" onClick={nav.back} style={{ marginLeft: -10 }}><Icon n="left" /></button><p className="mut" role="status">This journey is not available.</p></div>;
  const e = enrolmentFor(state, id); const last = latestFor(state, id);
  const date = today();
  const open = e ? availableDays(e, def, date) : [];
  const next = e ? nextDay(e, def, date) : null;
  const ver = e ? versionStatus(e, def) : 'current';
  const doneDays = e?.completedDays ?? last?.completedDays ?? [];
  const p = e ? journeyProgress(e, def) : last ? journeyProgress(last, def) : null;
  const sample = def.days[0];
  return (
    <div className="screen">
      <button className="icon-btn plain" aria-label="Back" onClick={nav.back} style={{ marginLeft: -10 }}><Icon n="left" /></button>
      <div className="label" style={{ marginTop: 4 }}>{def.kind === 'challenge' ? 'Challenge' : 'Journey'} · {def.durationDays} days · {mins(def)}</div>
      <h1 className="h1" style={{ fontSize: 32, marginTop: 4 }}>{def.title}</h1>
      <p className="mut" style={{ marginTop: 8 }}>{def.shortDescription}</p>
      {def.status !== 'published' && <p className="sm tx" role="note" style={{ marginTop: 8 }}>Draft: this journey is waiting for review.</p>}
      {p && <div style={{ marginTop: 12 }}><Bar fraction={p.fraction} /><p className="sm mut" style={{ marginTop: 6 }}>{p.done} of {p.total} days done{last?.status === 'completed' && !e ? ' · Completed' : ''}</p></div>}

      {!e && <button className="btn primary big" style={{ marginTop: 16, width: '100%' }} onClick={() => void startJourneyNow(def).then(() => nav.toast(last ? 'Started again' : 'Journey started'))}>{last?.status === 'completed' ? 'Do it again' : last ? 'Start again' : 'Start this journey'}</button>}
      {e && next && <button className="btn primary big" style={{ marginTop: 16, width: '100%' }} disabled={e.status === 'paused'} onClick={() => nav.go({ t: 'journeyDay', id, day: next.dayNumber })}><PlayGlyph />{e.status === 'paused' ? 'Paused' : `Continue · Day ${next.dayNumber}`}</button>}
      {e && !next && e.status === 'active' && <p className="sec" role="status">Today’s step is done. {def.kind === 'challenge' ? 'The next day opens tomorrow.' : ''}</p>}
      {ver === 'newer' && e && <div className="sec"><p className="sm">This journey has been updated. You are keeping the version you started.</p><button className="btn" onClick={() => void upgradeJourneyNow(def, e.id).then(() => nav.toast('Moved to the new version. Your progress is kept.'))}>Move to the new version</button></div>}
      {e && <div className="row" style={{ marginTop: 12, gap: 8, flexWrap: 'wrap' }}>
        {e.status === 'active' ? <button className="btn" onClick={() => void pauseJourneyNow(e.id)}>Pause</button> : <button className="btn" onClick={() => void resumeJourneyNow(e.id)}>Resume</button>}
        <button className="btn" onClick={() => setLeaving(true)}>Leave journey</button>
      </div>}

      <div className="sec"><div className="b">A taste of Day 1</div><p className="serif" style={{ fontSize: 19, margin: '8px 0' }}>{sample.title}</p>{sample.intro && <p className="mut">{sample.intro}</p>}<p className="sm mut" style={{ marginTop: 6 }}>{sample.passageRefs.map((r) => { const x = parseRefKey(r); return x ? formatReference(x) : r; }).join(' · ')}</p></div>

      <div className="label" style={{ margin: '18px 0 4px' }}>The days</div>
      {def.days.map((d) => {
        const done = doneDays.includes(d.dayNumber); const locked = !!e && !open.includes(d.dayNumber);
        const opensIn = e && locked ? Math.max(1, d.dayNumber - 1 - daysBetween(e.startDate, date)) : 0;
        return (
          <button key={d.dayNumber} className="item" style={{ width: '100%', textAlign: 'left', alignItems: 'center', opacity: locked ? 0.6 : 1 }} disabled={!e || locked || e.status !== 'active'} onClick={() => nav.go({ t: 'journeyDay', id, day: d.dayNumber })}>
            <span className="no" aria-hidden>{done ? '✓' : d.dayNumber}</span>
            <span className="grow"><span className="t">{d.title}</span><span className="sm mut" style={{ display: 'block' }}>{done ? 'Done' : locked ? `Opens in ${opensIn} ${opensIn === 1 ? 'day' : 'days'}` : `${d.estimatedMinutes} min`}</span></span>
          </button>
        );
      })}
      {leaving && e && (
        <Sheet onClose={() => setLeaving(false)} label="Leave this journey?">
          <h2 className="h1" style={{ fontSize: 24 }}>Leave this journey?</h2>
          <p className="mut" style={{ marginTop: 8 }}>Your saved passages and notes are not touched. You can start again any time.</p>
          <div className="row" style={{ marginTop: 16, gap: 8 }}><button className="btn" onClick={() => setLeaving(false)}>Stay</button><button className="btn primary" onClick={() => { void leaveJourneyNow(e.id); setLeaving(false); nav.back(); }}>Leave</button></div>
        </Sheet>
      )}
    </div>
  );
}

/** One day: the passages (from the translation, never written by AI), a way to listen, save or memorise, prompts, and marking it done. */
export function JourneyDayView({ id, day }: { id: string; day: number }) {
  const nav = useNav(); const tr = useTranslation(); const state = useJourneys(); const list = useVisibleJourneys();
  const def = list.find((j) => j.id === id);
  const d: JourneyDay | undefined = def?.days.find((x) => x.dayNumber === day);
  const e: Enrolment | undefined = def ? enrolmentFor(state, id) : undefined;
  const [ps, setPs] = useState<Array<{ ref: string; p: Passage | null }> | null>(null);
  useEffect(() => { if (d) void Promise.all(d.passageRefs.map(async (ref) => ({ ref, p: await loadPassage(ref) }))).then(setPs); }, [d?.dayNumber, id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!def || !d) return <div className="screen"><button className="icon-btn plain" aria-label="Back" onClick={nav.back} style={{ marginLeft: -10 }}><Icon n="left" /></button><p className="mut" role="status">This day is not available.</p></div>;
  const done = !!e?.completedDays.includes(day);
  const open = !!e && availableDays(e, def, today()).includes(day);
  const missing = ps?.some((x) => !x.p);
  const have = (ps ?? []).filter((x): x is { ref: string; p: Passage } => !!x.p);
  const nextAfter = e ? nextDay({ ...e, completedDays: [...new Set([...e.completedDays, day])] }, def, today()) : null;
  const listen = () => { if (!have.length) return; player.setMode({ silence: false }); player.play(have.map((x) => ({ key: x.p.key, title: x.p.title, text: x.p.text, wellName: def.title }))); nav.go({ t: 'player' }); };
  return (
    <div className="screen">
      <button className="icon-btn plain" aria-label="Back" onClick={nav.back} style={{ marginLeft: -10 }}><Icon n="left" /></button>
      <div className="label" style={{ marginTop: 4 }}>{def.title} · Day {d.dayNumber} of {def.durationDays}</div>
      <h1 className="h1" style={{ fontSize: 30, marginTop: 4 }}>{d.title}</h1>
      {d.intro && <p className="mut" style={{ marginTop: 8 }}>{d.intro}</p>}
      {ps === null && <p className="mut" style={{ marginTop: 16 }}>Loading…</p>}
      {have.map(({ ref, p }) => (
        <div key={ref} className="sec"><div className="b">{p.title}</div><p className="read" style={{ marginTop: 8 }}>{p.verses.map((v) => <span key={v.n}>{p.verses.length > 1 && <sup>{v.n}</sup>}{v.text} </span>)}</p></div>
      ))}
      {missing && <p className="mut" style={{ marginTop: 12 }} role="status">Some passages are not on this device yet. Connect to the internet once and they will be saved for offline use.</p>}
      <p className="sm mut" style={{ marginTop: 8 }}>{tr.name}</p>
      <div><button className="btn primary big" disabled={!have.length} onClick={listen}><PlayGlyph />Listen</button></div>
      <ActionIconRow label="Journey day actions" actions={[
        { key: 'save', label: 'Save to a well', caption: 'Save', icon: <Icon n="plus" s={22} />, onClick: () => nav.save(d.passageRefs) },
        ...(d.memorizationRef ? [{ key: 'memorize', label: 'Memorize a verse', caption: 'Memorize', icon: <Icon n="brain" s={22} />, onClick: () => nav.go({ t: 'memorize', key: d.memorizationRef! }) }] : []),
      ] as ActionIcon[]} />
      <div className="sec"><div className="b">To think about</div>{d.reflectionPrompts.map((x) => <p key={x} className="serif" style={{ fontSize: 19, margin: '8px 0' }}>{x}</p>)}<PromptNote /></div>
      {d.prayerPrompt && <div className="sec"><div className="b">A way to pray</div><p className="serif" style={{ fontSize: 19, margin: '8px 0' }}>{d.prayerPrompt}</p></div>}
      {e && (done
        ? <div className="sec" role="status"><p className="b">Day {day} is done.</p>{nextAfter ? <button className="btn primary" style={{ marginTop: 8 }} onClick={() => nav.go({ t: 'journeyDay', id, day: nextAfter.dayNumber })}>On to Day {nextAfter.dayNumber}</button> : <p className="mut" style={{ marginTop: 6 }}>{e.status === 'completed' ? 'You have finished this journey. Well done.' : 'The next day opens tomorrow.'}</p>}</div>
        : <button className="btn primary big" style={{ marginTop: 16, width: '100%' }} disabled={!open || e.status !== 'active'} onClick={() => void completeJourneyDay(def, e.id, day).then(() => nav.toast('Day complete'))}>{open ? 'Mark this day done' : 'This day is not open yet'}</button>)}
      {!e && <p className="sm mut" style={{ marginTop: 12 }}>Start the journey to mark days as done.</p>}
    </div>
  );
}
