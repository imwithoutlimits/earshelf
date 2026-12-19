import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ListMusic, ListPlus, Moon, Play, X } from 'lucide-react';
import { ActionIconRow } from '@wells/ui';
import { activeItems, currentItem, queueSummary, rankRecovery, type RecoveryGroup, type Recommendation } from '@wells/core';
import { db } from '../db';
import { formatDuration, player, usePlayer } from '../hooks';
import { WEEK, queueAdd, recoveryRestore, recoverySnooze, useQueue, useRecoveryState } from '../queue';
import { DocCover } from './DocCover';
import { QueueSheet } from './QueueSheet';
import { Sheet } from './Sheet';

const useLib = () => {
  const docs = useLiveQuery(() => db.docs.filter((doc) => !doc.ephemeral).toArray(), [], []);
  const progress = useLiveQuery(() => db.progress.toArray(), [], []);
  return { docs, progress };
};

/** "Your listening queue": what is lined up, with one tap to play it. Always reachable, so a queue can be started from nothing. */
export function QueueCard() {
  const q = useQueue(); const { docs, progress } = useLib();
  const playback = usePlayer();
  const [open, setOpen] = useState(false);
  const byId = useMemo(() => new Map(docs.map((d) => [d.id, d])), [docs]);
  const pm = useMemo(() => new Map(progress.map((p) => [p.docId, p])), [progress]);
  const items = activeItems(q);
  const sum = queueSummary(q, byId, pm);
  const cur = currentItem(q) ?? items.find((i) => i.status === 'queued') ?? null;
  const title = cur ? byId.get(cur.docId)?.title : undefined;
  const isPlaying = !!cur && playback.documentId === cur.docId && (playback.status === 'playing' || playback.status === 'loading');
  const isPaused = !!cur && playback.documentId === cur.docId && playback.status === 'paused';
  return (
    <>
      <button type="button" className="queue-card" aria-label="Open your listening queue" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <span className="queue-card-icon" aria-hidden><ListMusic size={22} /></span>
        <span className="queue-card-body">
          <span className="queue-card-title">Your listening queue</span>
          <span className="queue-card-sub">{items.length ? `${isPlaying ? 'Playing' : isPaused ? 'Paused' : currentItem(q) ? 'Ready to play' : 'Up next'}${title ? ` · ${title}` : ''} · ${sum.count} ${sum.count === 1 ? 'book' : 'books'} · about ${formatDuration(sum.minutes * 60)}` : 'Tap to add books and arrange what plays next.'}</span>
        </span>
        <span className="queue-card-open" aria-hidden>›</span>
      </button>
      {open && <QueueSheet onClose={() => setOpen(false)} />}
    </>
  );
}

const GROUP_LABEL: Record<RecoveryGroup | 'snoozed', string> = { in_progress: 'In progress', almost_done: 'Almost done', not_started: 'Not started', stale: 'Picked up a while ago', snoozed: 'Snoozed' };

function RecRow({ rec, title, author, doc, onContinue, onQueueStart, onQueued, onSnoozed, big }: { rec: Recommendation; title: string; author?: string; doc: Parameters<typeof DocCover>[0]['doc']; onContinue: () => void; onQueueStart?: (docId: string) => void; onQueued?: (docId: string) => void; onSnoozed?: (docId: string) => void; big?: boolean }) {
  const q = useQueue();
  const [exiting, setExiting] = useState(false);
  const queued = activeItems(q).some((i) => i.docId === rec.docId);
  return (
    <li className={`${big ? 'rec-row big' : 'rec-row'}${exiting ? ' rec-row-exiting' : ''}`}>
      <DocCover doc={doc} className="rec-cover" />
      <div className="rec-body">
        <p className="rec-title">{title}</p>
        <p className="rec-reason">{rec.reason}{author ? ` · ${author}` : ''}</p>
        <ActionIconRow label={`Actions for ${title}`} align="start" actions={[
          { key: 'continue', label: `Continue ${title}`, caption: 'Continue', primary: true, icon: <Play size={22} fill="currentColor" aria-hidden />, onClick: () => { player.prime(); onContinue(); } },
          { key: 'queue', label: queued ? `${title} is in your queue` : `Add ${title} to queue`, caption: queued ? 'In queue' : 'Queue', icon: <ListPlus size={22} aria-hidden />, disabled: queued, active: queued, onClick: () => { if (exiting) return; void queueAdd(rec.docId); if (onQueued) { setExiting(true); onQueueStart?.(rec.docId); window.setTimeout(() => onQueued(rec.docId), 230); } } },
          { key: 'snooze', label: `Snooze ${title} for a week`, caption: 'Snooze', icon: <Moon size={22} aria-hidden />, onClick: () => { if (onSnoozed) { setExiting(true); window.setTimeout(() => onSnoozed(rec.docId), 260); } void recoverySnooze(rec.docId, WEEK); } },
        ]} />
      </div>
    </li>
  );
}

/** "Pick up where you left off": one main suggestion and a few more, each with the reason, and a way to see them all. No AI, and nothing to feel bad about. */
export function RecoveryCard({ excludeId, onContinue }: { excludeId?: string; onContinue: (docId: string) => void }) {
  const { docs, progress } = useLib(); const rs = useRecoveryState(); const q = useQueue();
  const [all, setAll] = useState(false);
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  const [leaving, setLeaving] = useState<Set<string>>(new Set());
  const queuedIds = useMemo(() => new Set(activeItems(q).map((i) => i.docId)), [q]);
  const hiddenQueued = [...queuedIds].filter((id) => !leaving.has(id));
  const recs = useMemo(() => rankRecovery(docs, progress, rs, Date.now(), { exclude: new Set([...(excludeId ? [excludeId] : []), ...removed, ...hiddenQueued]) }), [docs, progress, rs, excludeId, removed, hiddenQueued.join('|')]);
  const byId = useMemo(() => new Map(docs.map((d) => [d.id, d])), [docs]);
  if (!recs.length) return null;
  const top = recs.slice(0, 7);
  return (
    <>
      <section className="rec-card" aria-label="Pick up where you left off">
        <div className="rec-head"><h2 className="sub">Pick up where you left off</h2><button className="link-btn" onClick={() => setAll(true)}>See all {recs.length}</button></div>
        <ul className="rec-list">{top.map((r, k) => { const d = byId.get(r.docId)!; return <RecRow key={r.docId} rec={r} title={d.title} author={d.author} doc={d} big={k === 0} onContinue={() => onContinue(r.docId)} onQueueStart={(id) => setLeaving((prev) => new Set(prev).add(id))} onQueued={(id) => { setRemoved((prev) => new Set(prev).add(id)); setLeaving((prev) => { const next = new Set(prev); next.delete(id); return next; }); }} onSnoozed={(id) => setRemoved((prev) => new Set(prev).add(id))} />; })}</ul>
      </section>
      {all && <RecoverySheet onClose={() => setAll(false)} onContinue={(id) => { setAll(false); onContinue(id); }} />}
    </>
  );
}

/** Everything that could be picked up, by kind, plus what is snoozed or set aside (which can be brought back). */
export function RecoverySheet({ onClose, onContinue }: { onClose: () => void; onContinue: (docId: string) => void }) {
  const { docs, progress } = useLib(); const rs = useRecoveryState();
  const [tab, setTab] = useState<RecoveryGroup | 'all' | 'snoozed'>('all');
  const byId = useMemo(() => new Map(docs.map((d) => [d.id, d])), [docs]);
  const recs = useMemo(() => rankRecovery(docs, progress, rs, Date.now()), [docs, progress, rs]);
  const hidden = useMemo(() => docs.filter((d) => rs.dismissed.includes(d.id) || (rs.snoozed[d.id] ?? 0) > Date.now()), [docs, rs]);
  const counts: Record<string, number> = { in_progress: 0, almost_done: 0, not_started: 0, stale: 0, snoozed: hidden.length };
  recs.forEach((r) => { counts[r.group]++; });
  const shown = tab === 'snoozed' ? [] : tab === 'all' ? recs : recs.filter((r) => r.group === tab);
  return (
    <Sheet onClose={onClose} label="Your unfinished library" className="rec-sheet">
      <header className="sheet-head"><h2>Your unfinished library</h2><button className="icon-btn" onClick={onClose} aria-label="Close"><X size={22} /></button></header>
      <div className="chip-row scroll" role="tablist" aria-label="Kind">
        {(['all', 'in_progress', 'almost_done', 'not_started', 'stale', 'snoozed'] as const).map((g) => <button key={g} role="tab" aria-selected={tab === g} className="chip-pill" aria-pressed={tab === g} onClick={() => setTab(g)}>{g === 'all' ? `All · ${recs.length}` : `${GROUP_LABEL[g]} · ${counts[g]}`}</button>)}
      </div>
      {tab !== 'snoozed' && (shown.length ? <ul className="rec-list">{shown.map((r) => { const d = byId.get(r.docId)!; return <RecRow key={r.docId} rec={r} title={d.title} author={d.author} doc={d} onContinue={() => onContinue(r.docId)} />; })}</ul> : <p className="hint">Nothing here right now.{docs.length === 0 ? ' Add a document to get started.' : ''}</p>)}
      {tab === 'snoozed' && (hidden.length ? (
        <ul className="rec-list">{hidden.map((d) => (
          <li key={d.id} className="rec-row"><DocCover doc={d} className="rec-cover" /><div className="rec-body"><p className="rec-title">{d.title}</p><p className="rec-reason">{rs.dismissed.includes(d.id) ? 'Set aside. It is still in your library.' : `Snoozed until ${new Date(rs.snoozed[d.id]).toLocaleDateString()}.`}</p><div className="rec-actions"><button className="chip" onClick={() => void recoveryRestore(d.id)}>Bring back</button></div></div></li>
        ))}</ul>
      ) : <p className="hint">Nothing is snoozed or set aside.</p>)}
    </Sheet>
  );
}
