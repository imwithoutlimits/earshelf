import { useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { formatReference, parseRefKey, JOURNEYS, journeyById } from '@wells/scripture';
import { db, type MemoRow } from '../db';
import { useJourneys } from '../journeys';
import { useNav } from '../nav';
import type { TimelineItem } from '../timeline';

type Row = { id: string; title: string; sub: string; open?: () => void };
const refTitle = (ref: string) => { const r = parseRefKey(ref); return r ? formatReference(r) : ref; };
const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

function Section({ title, rows, empty }: { title: string; rows: Row[]; empty: string }) {
  const [all, setAll] = useState(false);
  const body = (r: Row): ReactNode => <span className="grow"><span className="b" style={{ fontSize: 14, display: 'block' }}>{r.title}</span><span className="sm mut">{r.sub}</span></span>;
  return (
    <section className="sec" aria-label={title} style={{ marginTop: 18 }}>
      <div className="row between"><span className="b">{title}</span><span className="sm mut">{rows.length}</span></div>
      {rows.length === 0 && <p className="sm mut">{empty}</p>}
      {(all ? rows : rows.slice(0, 4)).map((r) => r.open
        ? <button key={r.id} className="item" style={{ width: '100%', textAlign: 'left' }} onClick={r.open}>{body(r)}</button>
        : <div key={r.id} className="item">{body(r)}</div>)}
      {rows.length > 4 && <button className="btn" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show less' : `View all ${rows.length}`}</button>}
    </section>
  );
}

export function ActivitySections({ timeline, memoRows, label, category }: {
  timeline: TimelineItem[]; memoRows: MemoRow[];
  label: (e: TimelineItem) => string; category: (name: string) => string;
}) {
  const nav = useNav(); const journeys = useJourneys();
  const bookmarks = useLiveQuery(() => db.bookmarks.toArray(), [], []);
  const events = (c: string): Row[] => timeline.filter((e) => category(e.eventName) === c).map((e) => ({ id: e.id, title: label(e), sub: day(Date.parse(e.occurredAt)) }));
  return (
    <>
      <Section title="Bookmarks" empty="Passages you bookmark appear here."
        rows={[...bookmarks].sort((a, b) => b.createdAt - a.createdAt).map((b) => ({ id: b.id, title: refTitle(b.ref), sub: day(b.createdAt), open: () => nav.go({ t: 'passage', key: b.ref }) }))} />
      <Section title="Your journeys" empty="Journeys you start appear here."
        rows={[...journeys.enrolments].sort((a, b) => b.updatedAt - a.updatedAt).map((e) => ({ id: e.id, title: journeyById(e.journeyId, JOURNEYS)?.title ?? 'Scripture journey', sub: `${e.status} · ${Object.keys(e.completedAtByDay ?? {}).length} days done`, open: () => nav.go({ t: 'journey', id: e.journeyId }) }))} />
      <Section title="Memorised scriptures" empty="Passages you practise appear here."
        rows={[...memoRows].sort((a, b) => b.updatedAt - a.updatedAt).map((m) => ({ id: m.ref, title: refTitle(m.ref), sub: `Last practised ${day(m.updatedAt)} · tap to refresh`, open: () => nav.go({ t: 'memorize', key: m.ref }) }))} />
      <Section title="Scripture activity" empty="Saved passages and notes appear here." rows={events('scripture')} />
      <Section title="Listening" empty="Your listening appears here." rows={events('listening')} />
      <Section title="Milestones" empty="Milestones appear here." rows={events('milestones')} />
    </>
  );
}
