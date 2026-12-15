import { Component, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { BADGES, analytics, dayIndex, localDay, type ProductActivityEvent } from '@wells/activity';
import { hasFeature } from '@wells/billing/src/plans.ts';
import { JOURNEYS, journeyById, readJourneys } from '@wells/scripture';
import { usePlan } from '../billing';
import { api, currentSession } from '../api';
import { flush, summary, today } from '../activity';
import { syncPrefs } from '../sync';
import { setSetting, db } from '../db';
import { player, unlockAudio } from '../audio';
import { BadgeArt, PlayGlyph, UpgradeNote, Weave } from '../ui';
import { useNav } from '../nav';
import { wellView, progressOf } from '../data';
import { queueFor } from './home';
import { timelineEntry, type TimelineItem } from '../timeline';

type LocalSummary = Awaited<ReturnType<typeof summary>>;
type DayEvent = { day: string; kind: string; amount: number };
type ActivitySnapshot = Omit<LocalSummary, 'weekEvents' | 'insight'> & {
  weekEvents: DayEvent[]; activityEvents: DayEvent[]; timeline: ProductActivityEvent[];
  newBadges: string[]; insight: { text: string; source: string; label?: string }; badgeCatalog?: typeof BADGES;
};
type TimelineFilter = 'all' | 'scripture' | 'journeys' | 'memorisation' | 'listening' | 'milestones';

const KIND: Record<string, string> = { save_passage: 'Saved passages', add_to_well: 'Added to Wells', create_well: 'Created Wells', order_well: 'Organised Wells', write_note: 'Created notes', listen_day: 'Listening days' };
const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
/** One timeline entry, or null when it cannot be shown. One damaged record must never take the whole Activity tab down (see ../timeline). */
const entry = (id: unknown, eventName: unknown, at: unknown, localDate: unknown, entityId?: unknown, properties?: TimelineItem['properties']) => timelineEntry((ms) => localDay(ms, tz()), id, eventName, at, localDate, entityId, properties);
/** The cloud snapshot is only used when it has every part this screen reads; otherwise the on-device summary is shown. */
const usableSnapshot = (x: unknown): x is ActivitySnapshot => {
  const o = x as Partial<ActivitySnapshot> | null | undefined;
  return !!o && typeof o === 'object' && !!o.thread && !!o.weekly && !!o.xp && !!o.badges && Array.isArray(o.badges.earned) && Array.isArray(o.weekEvents) && !!o.insight;
};
/** If the timeline ever fails to draw, only the timeline gives way, not the whole tab. */
class TimelineGuard extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? <p className="sm mut" role="status" style={{ marginTop: 12 }}>Your timeline could not be shown right now. Your activity is safe.</p> : this.props.children; }
}
const eventCategory = (name: string): TimelineFilter => {
  if (name.startsWith('journey_')) return 'journeys';
  if (name === 'memorisation_reviewed') return 'memorisation';
  if (name.startsWith('listening_')) return 'listening';
  if (name === 'milestone_earned') return 'milestones';
  return 'scripture';
};
function eventLabel(e: TimelineItem): string {
  switch (e.eventName) {
    case 'passage_saved': return 'Saved a Scripture passage';
    case 'passage_added_to_well': return 'Added a passage to a Well';
    case 'well_created': return 'Created a Well';
    case 'well_ordered': return 'Organised a Well';
    case 'note_created': return 'Created a private note';
    case 'listening_day': return 'Reached the daily listening goal';
    case 'listening_session': return `Listened for ${Math.max(1, Number(e.properties?.minutes ?? Math.round(Number(e.properties?.seconds ?? 0) / 60)))} min`;
    case 'journey_started': return `Started ${journeyById(e.entityId ?? '', JOURNEYS)?.title ?? 'a Scripture journey'}`;
    case 'journey_day_completed': return `Completed Day ${Number(e.properties?.dayNumber ?? 0)} of ${journeyById(e.entityId ?? '', JOURNEYS)?.title ?? 'a Scripture journey'}`;
    case 'journey_completed': return `Completed ${journeyById(e.entityId ?? '', JOURNEYS)?.title ?? 'a Scripture journey'}`;
    case 'memorisation_reviewed': return `Practised memorisation${e.entityId ? ` · ${e.entityId}` : ''}`;
    case 'milestone_earned': return `Reached ${BADGES.find((b) => b.id === e.entityId)?.name ?? 'a milestone'}`;
    default: return 'Spent time in Tapestry';
  }
}

export function Activity() {
  const nav = useNav();
  const local = useLiveQuery(summary, [], null);
  const plan = usePlan();
  const events = useLiveQuery(() => db.events.toArray(), [], []);
  const listens = useLiveQuery(() => db.listens.toArray(), [], []);
  const memoRows = useLiveQuery(() => db.memo.toArray(), [], []);
  const journeySetting = useLiveQuery(() => db.settings.get('journeys'), [], null);
  const [remote, setRemote] = useState<ActivitySnapshot | null>(null);
  const [remoteError, setRemoteError] = useState('');
  const [remoteLoading, setRemoteLoading] = useState(true);
  const [syncedAt, setSyncedAt] = useState<number | null>(null);
  const [filter, setFilter] = useState<TimelineFilter>('all');
  const s = usableSnapshot(remote) ? remote : local;

  useEffect(() => {
    let live = true, running = false;
    const refresh = async () => {
      if (running) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) { if (live) { setRemoteLoading(false); setRemoteError('Offline — showing activity saved on this device.'); } return; }
      running = true;
      try {
        const { session } = await currentSession();
        if (!session) { if (live) { setRemoteLoading(false); setRemoteError('Sign in to bring activity from your other devices into this timeline.'); } return; }
        await syncPrefs();
        await flush();
        const pendingTarget = await db.settings.get('pendingTargetDays');
        if (pendingTarget && Number.isInteger(pendingTarget.value) && Number(pendingTarget.value) >= 1 && Number(pendingTarget.value) <= 7) {
          await api.apiPost('/v1/tapestry/target', { days: Number(pendingTarget.value) });
          await db.settings.delete('pendingTargetDays');
        }
        const snapshot = await api.apiGet<ActivitySnapshot>('/v1/tapestry/activity');
        if (live) { setRemote(snapshot); setRemoteError(''); setSyncedAt(Date.now()); }
      } catch (e) {
        if (live) setRemoteError(e instanceof Error ? e.message : 'Could not sync activity. Your on-device activity is still available.');
      } finally { running = false; if (live) setRemoteLoading(false); }
    };
    void refresh();
    const onOnline = () => void refresh();
    const onVisible = () => { if (document.visibilityState === 'visible') void refresh(); };
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisible);
    const timer = window.setInterval(() => void refresh(), 120_000);
    return () => { live = false; window.removeEventListener('online', onOnline); document.removeEventListener('visibilitychange', onVisible); window.clearInterval(timer); };
  }, []);

  const localTimeline = useMemo<TimelineItem[]>(() => {
    const out: TimelineItem[] = [];
    const add = (e: TimelineItem | null) => { if (e) out.push(e); };
    const xpNames: Record<string, string> = { save_passage: 'passage_saved', add_to_well: 'passage_added_to_well', create_well: 'well_created', order_well: 'well_ordered', write_note: 'note_created', listen_day: 'listening_day' };
    for (const e of events) if (xpNames[e.kind]) add(entry(`local-xp-${e.id}`, xpNames[e.kind], e.at, e.day, e.ref || undefined, { amount: e.amount, kind: e.kind }));
    for (const l of listens) add(entry(`local-listen-${l.id}`, 'listening_session', l.at, l.day, undefined, { seconds: l.seconds, minutes: Math.round(l.seconds / 60) }));
    for (const m of memoRows) if ((m.reps ?? 0) > 0) add(entry(`local-memo-${m.ref}-${m.updatedAt}`, 'memorisation_reviewed', m.updatedAt, undefined, m.ref, { count: m.reps ?? 0 }));
    const journeys = readJourneys(journeySetting?.value);
    for (const e of journeys.enrolments) {
      add(entry(`local-journey-${e.id}-started`, 'journey_started', e.startedAt, e.startDate, e.journeyId));
      for (const [day, at] of Object.entries(e.completedAtByDay ?? {})) add(entry(`local-journey-${e.id}-day-${day}`, 'journey_day_completed', at, undefined, e.journeyId, { dayNumber: Number(day), completedDays: e.completedDays.length }));
      if (e.status === 'completed') add(entry(`local-journey-${e.id}-completed`, 'journey_completed', e.completedAt, undefined, e.journeyId, { completedDays: e.completedDays.length }));
    }
    return out.sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt)).slice(0, 100);
  }, [events, listens, memoRows, journeySetting]);

  const timeline = useMemo(() => {
    const serverItems = remote && Array.isArray(remote.timeline)
      ? remote.timeline.map((e) => entry(e?.eventId, e?.eventName, Date.parse(e?.occurredAt), e?.localDate, e?.entityId, e?.properties)).filter((e): e is TimelineItem => !!e && typeof e.id === 'string' && typeof e.eventName === 'string')
      : null;
    // Memorisation scheduling is device-local today; preserve those entries even when the cross-device server feed is available.
    const localMemorisation = localTimeline.filter((e) => e.eventName === 'memorisation_reviewed');
    const items = serverItems ? [...serverItems, ...localMemorisation] : localTimeline;
    const filtered = filter === 'all' ? items : items.filter((e) => eventCategory(e.eventName) === filter);
    const unique = new Map<string, TimelineItem>(filtered.map((e) => [e.id, e] as const));
    return [...unique.values()].sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt)).slice(0, 100);
  }, [remote, localTimeline, filter]);
  const months = useMemo(() => {
    const groups = new Map<string, TimelineItem[]>();
    for (const item of timeline) {
      const [year, month] = String(item.localDate).split('-').map(Number);
      const when = new Date(year, month - 1, 15, 12);
      if (!Number.isFinite(when.getTime())) continue;
      const key = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' }).format(when);
      groups.set(key, [...(groups.get(key) ?? []), item]);
    }
    return [...groups.entries()];
  }, [timeline]);

  if (!s) return <div className="screen"><h1 className="h1">Activity</h1><div className="sec" role="status">Loading your activity…</div></div>;
  const analyticsEvents = (usableSnapshot(remote) && Array.isArray(remote.activityEvents) ? remote.activityEvents : null) ?? events.map((e) => ({ day: e.day, kind: e.kind, amount: e.amount }));
  const by = new Map<string, number>(); (s.weekEvents ?? []).forEach((e) => by.set(e.kind, (by.get(e.kind) ?? 0) + e.amount));
  const nextId = s.badges.next?.id;
  const listen = async () => {
    const w = (await wellView((await db.settings.get('currentWell'))?.value as string ?? 'courage-for-difficult-days')) ?? (await wellView('courage-for-difficult-days'));
    if (!w) { nav.toast('No listening collection is available yet.'); return; }
    unlockAudio();
    try {
      const q = await queueFor(w, await progressOf(w.id));
      if (q.length) { player.setMode({ silence: true }); player.play(q); nav.go({ t: 'player' }); }
      else nav.toast('Passages are not on this device yet. Connect once to download them.');
    } catch {
      nav.toast('Could not load the passages. Check your connection and try again.');
    }
  };
  const changeTarget = async (days: number) => {
    await setSetting('targetDays', days);
    await setSetting('pendingTargetDays', days);
    setRemote(null); // show the new local value immediately, even when offline
    try {
      await api.apiPost('/v1/tapestry/target', { days });
      await db.settings.delete('pendingTargetDays');
      const snapshot = await api.apiGet<ActivitySnapshot>('/v1/tapestry/activity');
      setRemote(snapshot); setSyncedAt(Date.now()); setRemoteError('');
    } catch { setRemoteError('Your weekly target is saved on this device. It will sync when you are online.'); }
  };

  return (
    <div className="screen">
      <h1 className="h1">Activity</h1>
      <div className="row" style={{ alignItems: 'center', justifyContent: 'space-between', marginTop: 12 }}>
        <span className="sm mut">{remote ? `Across your devices · synced ${syncedAt ? new Date(syncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'just now'}` : 'Activity saved on this device'}</span>
        <button className="pill" style={{ minHeight: 44 }} onClick={() => { setRemoteLoading(true); void (async () => { try { await syncPrefs(); await flush(); const pending = await db.settings.get('pendingTargetDays'); if (pending && Number.isInteger(pending.value) && Number(pending.value) >= 1 && Number(pending.value) <= 7) { await api.apiPost('/v1/tapestry/target', { days: Number(pending.value) }); await db.settings.delete('pendingTargetDays'); } const r = await api.apiGet<ActivitySnapshot>('/v1/tapestry/activity'); setRemote(r); setSyncedAt(Date.now()); setRemoteError(''); } catch (e) { setRemoteError(e instanceof Error ? e.message : 'Could not sync activity.'); } finally { setRemoteLoading(false); } })(); }} disabled={remoteLoading}>{remoteLoading ? 'Syncing…' : 'Sync activity'}</button>
      </div>
      {remoteError && <div className="sec" role="status"><p className="sm mut">{remoteError}</p></div>}
      <div className="row" style={{ alignItems: 'flex-end', marginTop: 20 }}><div className="serif b" style={{ fontSize: 88, lineHeight: 0.85 }}>{s.thread.count}</div><div style={{ paddingBottom: 4 }}><div className="b" style={{ fontSize: 18 }}>day thread</div><div className="sm mut">Longest: {s.thread.longest} days</div></div></div>
      <div style={{ marginTop: 18 }}><Weave days={s.weekly.doneDays} todayIdx={dayIndex(today())} /></div>
      <p style={{ marginTop: 16 }}>{s.thread.todayDone ? 'Your thread is kept for today.' : s.thread.count ? 'One meaningful Scripture action today keeps your thread.' : 'One meaningful Scripture action today starts your thread.'} <span className="mut">Listening for a minute, saving a passage, organising a Well, writing a note or completing a journey day counts. One rest day each week keeps it whole{s.thread.restUsedThisWeek ? ' (this week’s is used)' : ''}.</span></p>
      {!s.thread.todayDone && <button className="btn primary big" style={{ marginTop: 14 }} onClick={() => void listen()}><PlayGlyph />Listen for 1 minute</button>}
      <div className="sec" style={{ marginTop: 22 }}><div className="row between"><span className="b">Weekly engagement target</span><span className="b tx">{s.weekly.done} of {s.weekly.target} days</span></div>
        <div className="segs" style={{ marginTop: 10 }}>{Array.from({ length: s.weekly.target }, (_, i) => <i key={i} className={i < s.weekly.done ? 'on' : ''} />)}</div>
        <div className="sm mut" style={{ marginTop: 8 }}>{s.weekly.met ? 'Target reached. Anything more is a bonus.' : s.weekly.reachable ? `${s.weekly.remaining} more ${s.weekly.remaining === 1 ? 'day' : 'days'} by Sunday reaches your target.` : 'This week’s target is out of reach. A fresh week starts Monday.'}</div>
        <div className="row" style={{ marginTop: 10, flexWrap: 'wrap', gap: 8 }}><span className="sm mut">Target:</span>{[3, 4, 5, 6, 7].map((d) => <button key={d} className="pill" aria-pressed={s.weekly.target === d} onClick={() => void changeTarget(d)}>{d} days</button>)}</div></div>
      <div className="sec"><div className="row between"><span className="b">Level {s.xp.level} · {s.xp.name}</span><span className="b tx">{s.xp.xp} XP</span></div><div className="bar" style={{ marginTop: 10 }}><i style={{ width: `${Math.round(s.xp.pct * 100)}%` }} /></div><div className="sm mut" style={{ marginTop: 8 }}>{s.xp.next ? `${s.xp.toNext} XP to level ${s.xp.level + 1}` : 'Highest level reached'}. XP is earned for saving and organising passages.</div></div>
      <div className="sec"><div className="row between"><span className="b">XP this week</span><span className="b tx">+{s.xp.week}</span></div>{[...by].map(([k, v]) => <div key={k} className="row between" style={{ padding: '10px 0', borderTop: '1px solid var(--line)' }}><span>{KIND[k] ?? k}</span><span className="b tx">+{v}</span></div>)}{!by.size && <p className="sm mut">Nothing yet this week. Save a passage to a well to earn your first XP.</p>}</div>
      <div className="sec"><div className="row between"><span className="b">Streak insights</span><span className="sm tx">Pro</span></div>
        {hasFeature(plan, 'recall_scheduling') ? (() => {
          const a = analytics(analyticsEvents, today()); const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
          return <>
            <div className="insights"><div><div className="serif b" style={{ fontSize: 34, lineHeight: 1 }}>{a.longest}</div><div className="sm mut">longest thread</div></div><div><div className="serif b" style={{ fontSize: 34, lineHeight: 1 }}>{a.activeDays30}</div><div className="sm mut">active days in 30</div></div><div><div className="serif b" style={{ fontSize: 34, lineHeight: 1 }}>{a.bestWeekday === null ? '–' : DAYS[a.bestWeekday].slice(0, 3)}</div><div className="sm mut">your best day</div></div></div>
            <div className="label" style={{ margin: '14px 0 6px' }}>Active days per week, last 8 weeks</div>
            <div className="bars" role="img" aria-label={`Active days per week over the last 8 weeks, oldest first: ${a.weeks.map((w) => w.days).join(', ')}`}>{a.weeks.map((w) => <span key={w.start} className="bar-col"><i style={{ height: `${Math.max(4, (w.days / 7) * 100)}%` }} /><em>{w.days}</em></span>)}</div>
            {a.kinds.length > 0 && <div style={{ marginTop: 12 }}>{a.kinds.map((k) => <div key={k.kind} className="row between" style={{ padding: '6px 0' }}><span>{KIND[k.kind] ?? k.kind}</span><span className="b tx">{k.amount}</span></div>)}<div className="sm mut">Last 30 days · across synced devices</div></div>}
          </>;
        })() : <UpgradeNote>Longest thread, your best day, weekly trends and what you spend your time on are included with Pro.</UpgradeNote>}
      </div>
      <div className="sec"><div className="b">Milestones</div><div className="row" style={{ marginTop: 12, alignItems: 'flex-start' }}>{BADGES.map((b) => { const earned = s.badges.earned.some((e) => e.id === b.id); const st = earned ? 'earned' : b.id === nextId ? 'next' : 'locked'; return <div key={b.id} className="grow stack" style={{ alignItems: 'center', gap: 6, textAlign: 'center' }}><BadgeArt strands={b.strands} state={st} progress={s.badges.progress} /><div className="b sm" style={{ lineHeight: 1.2 }}>{b.name}</div><div className="sm mut" style={{ fontSize: 12 }}>{st === 'next' ? `${s.thread.count} of ${b.days} days` : `${b.days} days`}</div></div>; })}</div>{s.badges.next && <p className="sm mut" style={{ marginTop: 12 }}>{s.badges.next.days - s.thread.count <= 1 ? `Tomorrow you could earn the ${s.badges.next.name}.` : `${s.badges.next.days - s.thread.count} more days to the ${s.badges.next.name}.`}</p>}</div>
      <div className="sec"><div className="row between"><span className="b">Weekly insight</span><span className="sm tx">Summary of your week</span></div><p className="serif" style={{ fontSize: 20, lineHeight: 1.4, marginTop: 10 }}>{s.insight.text}</p></div>

      <TimelineGuard><section className="sec" aria-labelledby="growth-timeline-title">
        <div className="row between"><span className="b" id="growth-timeline-title">Your spiritual growth timeline</span><span className="sm mut">Private to you</span></div>
        <p className="sm mut" style={{ marginTop: 6 }}>A record of activities and milestones, not a score or judgement.</p>
        <div className="row" style={{ flexWrap: 'wrap', gap: 6, marginTop: 12 }}>
          {(['all', 'scripture', 'journeys', 'memorisation', 'listening', 'milestones'] as TimelineFilter[]).map((f) => <button key={f} className="pill" style={{ minHeight: 44 }} aria-pressed={filter === f} onClick={() => setFilter(f)}>{f === 'all' ? 'All' : f[0].toUpperCase() + f.slice(1)}</button>)}
        </div>
        {months.length === 0 ? <p className="sm mut" style={{ marginTop: 12 }}>Your timeline will grow as you save passages, practise memorisation and take part in journeys.</p> : months.map(([month, items]) => <div key={month} style={{ marginTop: 16 }}>
          <div className="label mut">{month}</div>
          {items.map((e) => <div key={e.id} className="row" style={{ alignItems: 'flex-start', gap: 10, padding: '11px 0', borderBottom: '1px solid var(--line)' }}>
            <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: 99, background: 'var(--acc)', marginTop: 7, flex: 'none' }} />
            <span className="grow"><span className="b" style={{ fontSize: 14 }}>{eventLabel(e)}</span><span className="sm mut" style={{ display: 'block', marginTop: 3 }}>{new Date(`${e.localDate}T12:00:00`).toLocaleDateString([], { day: 'numeric', month: 'short' })}</span></span>
          </div>)}
        </div>)}
      </section></TimelineGuard>
    </div>
  );
}
