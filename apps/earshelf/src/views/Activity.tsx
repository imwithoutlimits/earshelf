import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Bookmark, BookOpenCheck, BrainCircuit, Download, Highlighter, Layers, List, StickyNote, Trash2 } from 'lucide-react';
import { mergeDays, minutesOf, secondsBetween, toCsv, toMarkdown, toReadwiseCsv, type ExportItem } from '@wells/core';
import { DEFAULT_TARGET_DAYS, addDays, listenedDays, localDay, longestStreak, streakInfo, weekStart, weeklyProgress } from '@wells/activity';
import { db, queueSync } from '../db';
import { downloadAiResources, pruneExpiredAiResources } from '../aiResources';
import { buildLearningActivity } from '../learningActivity';
import { syncListening } from '../activitySync';
import { apiGet, apiPost } from '../api';
import { useSetting } from '../hooks';
import { DocCard, useLibrary } from './Home';
import { DueCard } from './Review';
import { Select, ActionIconRow } from '@wells/ui';
const ICON = { bookmark: Bookmark, highlight: Highlighter, note: StickyNote } as const;
const LABEL = { bookmark: 'Bookmark', highlight: 'Highlight', note: 'Note' } as const;

async function exportAnnotations(format: 'md' | 'csv' | 'readwise') {
  const [anns, docs] = await Promise.all([db.annotations.filter((a) => !a.deletedAt).toArray(), db.docs.toArray()]);
  const byId = new Map(docs.map((d) => [d.id, d]));
  const items: ExportItem[] = anns.filter((a) => !a.docId.startsWith('sample-') && !byId.get(a.docId)?.ephemeral).map((a) => {
    const d = byId.get(a.docId);
    return { kind: a.kind, docTitle: d?.title ?? 'Deleted document', docAuthor: d?.author, section: d?.parsed.sections.find((s) => s.blockIds.includes(a.blockId))?.title, text: a.text, body: a.body, createdAt: a.createdAt };
  });
  const [name, type, body] = format === 'md' ? ['finishora-notes.md', 'text/markdown', toMarkdown(items)] : format === 'csv' ? ['finishora-notes.csv', 'text/csv', '\ufeff' + toCsv(items)] : ['finishora-readwise.csv', 'text/csv', '\ufeff' + toReadwiseCsv(items)];
  const url = URL.createObjectURL(new Blob([body], { type: `${type};charset=utf-8` }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const minutesText = (sec: number) => { const m = minutesOf(sec); return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`; };

/** The learning thread includes meaningful progress, while the time tiles remain listening-only. */
/** A dotted ring that fills as the week's learning days add up. Two rings of dots, each lighting up with a soft glow. */
function RadialGoalRing({ done, target, minutesToday }: { done: number; target: number; minutesToday: string }) {
  const totalDots = 36;
  const ratio = Math.min(1, Math.max(0, target > 0 ? done / target : 0));
  const litCount = Math.round(ratio * totalDots);
  return (
    <div className="radial-ring-wrap" role="img" aria-label={`${done} of ${target} learning days this week. Listening today: ${minutesToday}.`}>
      <svg className="radial-ring-svg" viewBox="0 0 200 200" aria-hidden="true">
        {Array.from({ length: totalDots }, (_, i) => {
          const angle = (i / totalDots) * Math.PI * 2;
          const isLit = i < litCount;
          const outerR = 84;
          const innerR = 72;
          const cx1 = 100 + Math.cos(angle) * outerR;
          const cy1 = 100 + Math.sin(angle) * outerR;
          const cx2 = 100 + Math.cos(angle + Math.PI / totalDots) * innerR;
          const cy2 = 100 + Math.sin(angle + Math.PI / totalDots) * innerR;
          const innerLit = isLit && i % 2 === 0;
          return (
            <g key={i}>
              <circle cx={cx1} cy={cy1} r={isLit ? 2.6 : 1.8} className={isLit ? 'radial-dot active' : 'radial-dot'} />
              <circle cx={cx2} cy={cy2} r={innerLit ? 2.1 : 1.4} className={innerLit ? 'radial-dot active' : 'radial-dot'} />
            </g>
          );
        })}
      </svg>
      <div className="radial-ring-center" aria-hidden="true">
        <span className="radial-ring-value wells-tabular">{minutesToday}</span>
        <span className="radial-ring-sub">{done} of {target} days</span>
      </div>
    </div>
  );
}

function Stats() {
  const local = useLiveQuery(() => db.listening.toArray(), [], []);
  const remote = useLiveQuery(() => db.remoteDays.toArray(), [], []);
  const progress = useLiveQuery(() => db.progress.toArray(), [], []);
  const annotations = useLiveQuery(() => db.annotations.filter((a) => !a.deletedAt).toArray(), [], []);
  const cards = useLiveQuery(() => db.cards.filter((c) => !c.deletedAt).toArray(), [], []);
  const pendingLearning = useLiveQuery(() => db.settings.get('pendingLearningDays'), [], undefined);
  // Listening time from every device, plus meaningful reading, saving and review actions.
  const rows = useMemo(() => mergeDays(local, remote), [local, remote]);
  const [target, setTarget] = useSetting<number>('weeklyTarget', DEFAULT_TARGET_DAYS);
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const today = localDay(Date.now(), tz);
  const s = useMemo(() => {
    const days = new Set(listenedDays(rows));
    for (const r of remote) if (r.learningActive) days.add(r.day);
    const pendingDays = Array.isArray(pendingLearning?.value) ? pendingLearning.value as Array<{ day?: string }> : [];
    for (const item of pendingDays) if (typeof item.day === 'string') days.add(item.day);
    for (const p of progress) if (p.index > 0 || p.completed) days.add(localDay(p.updatedAt, tz));
    for (const a of annotations) days.add(localDay(a.createdAt, tz));
    for (const c of cards) if (c.reps > 0 && c.updatedAt > c.createdAt) days.add(localDay(c.updatedAt, tz));
    const activeDays = [...days];
    const thread = streakInfo(activeDays, today);
    const start = weekStart(today);
    const week = Array.from({ length: 7 }, (_, i) => { const d = addDays(start, i); return { day: d, seconds: secondsBetween(rows, d, d) }; });
    return {
      thread, longest: Math.max(longestStreak(activeDays), thread.count), weekly: weeklyProgress(activeDays, today, target), week,
      weekSeconds: week.reduce((n, d) => n + d.seconds, 0), todaySeconds: secondsBetween(rows, today, today), max: Math.max(60, ...week.map((d) => d.seconds)),
      finishedWeek: progress.filter((p) => p.completed && localDay(p.updatedAt, tz) >= start).length,
    };
  }, [rows, remote, pendingLearning, progress, annotations, cards, today, target, tz]);
  const { thread, weekly } = s;
  const line = thread.todayDone ? 'You made progress today. Nice work.' : thread.count > 0 ? 'Make a little progress today to keep your learning streak going.' : 'Make a little progress today to start a learning streak.';
  return (
    <>
      <RadialGoalRing done={weekly.done} target={target} minutesToday={minutesText(s.todaySeconds)} />

      <section className="streak" aria-label="Learning streak">
        <p className="streak-num" aria-label={`${thread.count} day learning streak`}>{thread.count}</p>
        <div className="streak-text">
          <h2 className="streak-label">learning streak</h2>
          <p>{line}</p>
          <p className="hint">A day counts when you move forward in a document, listen for a minute, save a passage or review a flashcard. One rest day a week keeps your streak.</p>
        </div>
      </section>

      <ul className="stat-tiles">
        <li><span className="stat-num wells-tabular">{minutesText(s.todaySeconds)}</span><span className="stat-label">Listening today</span></li>
        <li><span className="stat-num wells-tabular">{minutesText(s.weekSeconds)}</span><span className="stat-label">Listening this week</span></li>
        <li><span className="stat-num wells-tabular">{s.finishedWeek}</span><span className="stat-label">Finished this week</span></li>
        <li><span className="stat-num wells-tabular">{s.longest}</span><span className="stat-label">Longest streak</span></li>
      </ul>

      <section className="week" aria-label="This week">
        <div className="week-head">
          <h2 className="sub">Weekly learning goal</h2>
          <label className="goal">Goal
            <Select value={target} onChange={(e) => setTarget(Number(e.target.value))} aria-label="Days to learn each week">
              {[1, 2, 3, 4, 5, 6, 7].map((n) => <option key={n} value={n}>{n} {n === 1 ? 'day' : 'days'} a week</option>)}
            </Select>
          </label>
        </div>
        <ul className="week-bars">
          {s.week.map((d, i) => {
            const isToday = d.day === today;
            return (
              <li key={d.day} className={[isToday ? 'today' : '', d.day > today ? 'future' : '', weekly.doneDays[i] ? 'done' : ''].filter(Boolean).join(' ')} aria-label={`${DAY_NAMES[i]}: ${d.seconds ? minutesText(d.seconds) + ' listening' : 'no listening'}${weekly.doneDays[i] ? ', learning day counted' : ''}`}>
                <span className="bar-col" aria-hidden><span style={{ height: `${Math.max(d.seconds ? 8 : 3, (d.seconds / s.max) * 100)}%` }} /></span>
                <span className="bar-day" aria-hidden>{DAY_NAMES[i][0]}</span>
              </li>
            );
          })}
        </ul>
        <p className="hint" role="status">{weekly.met ? `Learning goal reached: ${weekly.done} of ${target} days.` : `${weekly.done} of ${target} learning days so far.${weekly.reachable ? '' : ' A fresh week starts on Monday.'}`}</p>
        <p className="hint">Bars show listening time; the goal also counts reading progress, saved passages and flashcard practice.</p>
      </section>
    </>
  );
}

export function Activity({ onOpen, onReview }: { onOpen: (docId: string, blockId?: string) => void; onReview: () => void }) {
  const lib = useLibrary();
  const anns = useLiveQuery(() => db.annotations.filter((a) => !a.deletedAt).toArray(), [], []);
  const resources = useLiveQuery(() => db.aiResources.orderBy('createdAt').reverse().toArray(), [], []);
  const progressRows = useLiveQuery(() => db.progress.toArray(), [], []);
  const cards = useLiveQuery(() => db.cards.filter((c) => !c.deletedAt).toArray(), [], []);
  const pendingLearning = useLiveQuery(() => db.settings.get('pendingLearningDays'), [], undefined);
  const listeningRows = useLiveQuery(() => db.listening.toArray(), [], []);
  const remoteListeningRows = useLiveQuery(() => db.remoteDays.toArray(), [], []);
  const [expandedBooks, setExpandedBooks] = useState<Set<string>>(new Set());
  const [expandedItems, setExpandedItems] = useState<Set<string>>(new Set());
  const [showAllLearning, setShowAllLearning] = useState(false);
  const [showAllRecent, setShowAllRecent] = useState(false);
  useEffect(() => { void pruneExpiredAiResources(); void syncListening(); }, []);
  useEffect(() => {
    let live = true;
    const syncRemoteResources = async () => {
      try {
        const rows = await apiGet<Array<{ id: string; kind: string; input_ref: { documentId?: string } | null; output: unknown; created_at: string }>>('/v1/ai/resources');
        if (!live) return;
        for (const row of rows) {
          const docId = row.input_ref?.documentId;
          if (!docId) continue;
          const createdAt = new Date(row.created_at).getTime();
          const existing = await db.aiResources.where('docId').equals(docId).toArray();
          if (existing.some((r) => r.remoteId === row.id)) continue;
          const pending = existing.filter((r) => r.status === 'working' && Math.abs(r.createdAt - createdAt) < 30 * 60_000).sort((a, b) => Math.abs(a.createdAt - createdAt) - Math.abs(b.createdAt - createdAt))[0];
          const doc = await db.docs.get(docId);
          const title = row.kind.startsWith('summary:') ? ((row.output as any)?.label ?? 'AI summary') : row.kind === 'flashcards' ? 'Flashcards' : row.kind === 'quiz' ? 'Practice quiz' : row.kind === 'ask' ? 'Question and answer' : row.kind === 'library-ask' ? 'Library comparison' : row.kind;
          await db.aiResources.put({
            id: pending?.id ?? row.id, remoteId: row.id, docId, title: pending?.title ?? title,
            kind: pending?.kind ?? (row.kind.startsWith('summary:') ? 'summary' : row.kind === 'flashcards' ? 'flashcards' : row.kind === 'quiz' ? 'quiz' : 'answer'),
            prompt: pending?.prompt, status: 'complete', payload: row.output, createdAt: pending?.createdAt ?? createdAt, updatedAt: Date.now(), expiresAt: createdAt + 90 * 86_400_000,
          });
          if (!doc) continue;
        }
      } catch { /* The local Activity view remains available when offline or signed out. */ }
    };
    void syncRemoteResources();
    const timer = window.setInterval(() => void syncRemoteResources(), 20_000);
    return () => { live = false; window.clearInterval(timer); };
  }, []);
  const titles = new Map(lib.map((l) => [l.doc.id, l.doc.title]));
  const docs = lib.map((l) => l.doc);
  const recent = lib.filter((l) => l.doc.lastPlayedAt).sort((a, b) => (b.doc.lastPlayedAt ?? 0) - (a.doc.lastPlayedAt ?? 0)).slice(0, 8);
  const learning = useMemo(() => buildLearningActivity({ docs: lib.map((l) => l.doc), progress: progressRows, annotations: anns, resources, cards, listening: listeningRows, remoteDays: remoteListeningRows }), [lib, progressRows, anns, resources, cards, listeningRows, remoteListeningRows]);
  const annGroups = useMemo(() => {
    const groups = new Map<string, typeof anns>();
    for (const a of [...anns].sort((x, y) => y.createdAt - x.createdAt)) groups.set(a.docId, [...(groups.get(a.docId) ?? []), a]);
    return [...groups.entries()];
  }, [anns]);
  const resourceGroups = useMemo(() => {
    const groups = new Map<string, typeof resources>();
    for (const r of resources) groups.set(r.docId, [...(groups.get(r.docId) ?? []), r]);
    return [...groups.entries()];
  }, [resources]);
  const toggle = (set: Set<string>, setter: (v: Set<string>) => void, id: string) => { const next = new Set(set); next.has(id) ? next.delete(id) : next.add(id); setter(next); };
  const resourceText = (r: (typeof resources)[number]) => {
    const p = r.payload as any;
    if (!p) return r.error ?? (r.status === 'working' ? 'Generation is running in the background…' : 'No result was saved.');
    if (p.text) return p.text;
    if (p.answer) return p.answer;
    if (Array.isArray(p.items)) return p.items.map((x: string) => `• ${x}`).join('\n');
    if (Array.isArray(p.questions)) return p.questions.map((q: any, i: number) => `${i + 1}. ${q.question}\nAnswer: ${q.answer}\n${q.explanation}`).join('\n\n');
    if (Array.isArray(p.cards)) return p.cards.map((c: any) => `Q: ${c.front}\nA: ${c.back}`).join('\n\n');
    if (p.type === 'answer') return p.value?.data?.answer ?? JSON.stringify(p.value, null, 2);
    if (p.type === 'questions' && Array.isArray(p.value)) return p.value.map((q: any, i: number) => `${i + 1}. ${q.question}\nAnswer: ${q.answer}\n${q.explanation}`).join('\n\n');
    if (p.type === 'cards' && Array.isArray(p.value)) return p.value.map((c: any) => `Q: ${c.front}\nA: ${c.back}`).join('\n\n');
    return JSON.stringify(p, null, 2);
  };
  const shareResource = async (r: (typeof resources)[number]) => {
    const text = resourceText(r);
    if (navigator.share) { try { await navigator.share({ title: r.title, text }); return; } catch { /* fall back to copy */ } }
    await navigator.clipboard?.writeText(text);
  };

  return (
    <section className="page">
      <header className="page-head"><h1 className="sr-only">Activity</h1></header>
      <Stats />
      <section className="learning-overview" aria-labelledby="learning-overview-title">
        <div className="row-end activity-section-head"><h2 className="sub grow" id="learning-overview-title">Your learning, at a glance</h2><span className="hint">Beyond listening time</span></div>
        <ul className="learning-tiles">
          <li><BookOpenCheck size={18} /><strong>{learning.completed}</strong><span>Documents finished</span></li>
          <li><BrainCircuit size={18} /><strong>{learning.reviewed}</strong><span>Cards practised</span></li>
          <li><Bookmark size={18} /><strong>{learning.saved}</strong><span>Knowledge saved</span></li>
          <li><Layers size={18} /><strong>{learning.resources}</strong><span>AI resources</span></li>
        </ul>
        <div className="row-end activity-section-head"><h3 className="sub grow">Recent learning</h3>{learning.entries.length > 3 && <button className="chip" onClick={() => setShowAllLearning((v) => !v)} aria-expanded={showAllLearning}><List size={16} /> {showAllLearning ? 'Show less' : 'View all'}</button>}</div>
        {learning.entries.length === 0 ? <div className="empty"><p>As you finish books, save useful passages and review flashcards, your learning history will appear here.</p></div> : <ol className="learning-timeline">{(showAllLearning ? learning.entries : learning.entries.slice(0, 3)).map((e) => <li key={e.id}>
          <span className="learning-dot" aria-hidden="true" /><div className="grow"><strong>{e.title}</strong><p>{e.detail}</p></div>
          <div className="learning-entry-actions"><time>{new Date(e.at).toLocaleDateString()}</time>{e.docId && <button className="chip" style={{ minHeight: 44 }} onClick={() => onOpen(e.docId!, e.blockId)}>Open</button>}</div>
        </li>)}</ol>}
      </section>
      <DueCard onReview={onReview} />
      <div className="row-end activity-section-head"><h2 className="sub grow">Recently played</h2>{recent.length > 3 && <button className="chip" onClick={() => setShowAllRecent((v) => !v)} aria-expanded={showAllRecent}><List size={16} /> {showAllRecent ? 'Show less' : 'View all'}</button>}</div>
      {recent.length === 0 ? <div className="empty"><p>Documents you listen to will show up here.</p></div> : (
        <div className="doc-list">{(showAllRecent ? recent : recent.slice(0, 3)).map(({ doc, progress }) => <DocCard key={doc.id} doc={doc} progress={progress} onOpen={() => onOpen(doc.id)} />)}</div>
      )}

      <div className="row-end activity-section-head"><h2 className="sub grow">Highlights, bookmarks and notes</h2>
        {anns.length > 0 && <ActionIconRow label="Export highlights, bookmarks and notes" actions={[
          { key: 'md', label: 'Export as Markdown', caption: 'Markdown', icon: <Download size={22} aria-hidden />, onClick: () => void exportAnnotations('md') },
          { key: 'csv', label: 'Export as CSV', caption: 'CSV', icon: <Download size={22} aria-hidden />, onClick: () => void exportAnnotations('csv') },
          { key: 'readwise', label: 'Export for Readwise', caption: 'Readwise', icon: <Download size={22} aria-hidden />, onClick: () => void exportAnnotations('readwise') },
        ]} />}
      </div>
      {anns.length === 0 ? <div className="empty"><p>Tap a sentence in the reader to bookmark it, highlight it or add a note.</p></div> : (
        <div className="activity-folders">
          {annGroups.map(([docId, items]) => {
            const open = expandedBooks.has(`ann:${docId}`);
            return <section className="activity-folder" key={docId}>
              <button className="activity-folder-head" aria-expanded={open} onClick={() => toggle(expandedBooks, setExpandedBooks, `ann:${docId}`)}>
                <span><strong>{titles.get(docId) ?? 'Deleted document'}</strong><small>{items.length} saved {items.length === 1 ? 'passage' : 'passages'}</small></span><span>{open ? '−' : '+'}</span>
              </button>
              {open && <ul className="ann-list">{items.map((a) => {
                const Icon = ICON[a.kind]; const expanded = expandedItems.has(a.id);
                return <li key={a.id} className="ann">
                  <button className="ann-main" onClick={() => toggle(expandedItems, setExpandedItems, a.id)} aria-expanded={expanded}>
                    <Icon size={18} aria-label={LABEL[a.kind]} />
                    <span><span className={`ann-text reading ${expanded ? 'ann-expanded' : 'ann-preview'}`}>{a.text}</span>
                      {a.body && <span className="ann-body">{a.body}</span>}
                      <span className="doc-meta">{LABEL[a.kind]} · {new Date(a.createdAt).toLocaleDateString()} · {expanded ? 'Tap to collapse' : 'Tap to expand'}</span>
                    </span>
                  </button>
                  <button className="icon-btn small" aria-label={`Open ${LABEL[a.kind].toLowerCase()} in book`} onClick={() => onOpen(a.docId, a.blockId)}>↗</button>
                  <button className="icon-btn small" aria-label={`Delete ${LABEL[a.kind].toLowerCase()}`} onClick={() => void db.annotations.update(a.id, { deletedAt: Date.now(), updatedAt: Date.now() }).then(() => queueSync('annotations', a.id, 'delete'))}><Trash2 size={16} /></button>
                </li>;
              })}</ul>}
            </section>;
          })}
        </div>
      )}

      <div className="row-end activity-section-head"><h2 className="sub grow">AI learning resources</h2>
        {resources.some((r) => r.status === 'complete') && <ActionIconRow label="Export AI learning resources" actions={[
          { key: 'md', label: 'Export as Markdown', caption: 'Export', icon: <Download size={22} aria-hidden />, onClick: () => downloadAiResources(resources, docs, 'md') },
          { key: 'json', label: 'Export as JSON', caption: 'JSON', icon: <Download size={22} aria-hidden />, onClick: () => downloadAiResources(resources, docs, 'json') },
        ]} />}
      </div>
      <p className="hint">Saved automatically by book. Resources are kept for 90 days. Flashcards added to spaced review remain until you delete them.</p>
      {resources.length === 0 ? <div className="empty"><p>Summaries, answers, quizzes and learning materials you generate will appear here automatically.</p></div> : (
        <div className="activity-folders">
          {resourceGroups.map(([docId, items]) => {
            const open = expandedBooks.has(`ai:${docId}`);
            return <section className="activity-folder" key={docId}>
              <button className="activity-folder-head" aria-expanded={open} onClick={() => toggle(expandedBooks, setExpandedBooks, `ai:${docId}`)}>
                <span><strong>{titles.get(docId) ?? 'Deleted document'}</strong><small>{items.length} saved {items.length === 1 ? 'resource' : 'resources'}</small></span><span>{open ? '−' : '+'}</span>
              </button>
              {open && <ul className="ai-resource-list">{items.map((r) => <li className="ai-resource" key={r.id}>
                <div className="row-end"><strong className="grow">{r.title}</strong><span className={`resource-status ${r.status}`}>{r.status === 'working' ? 'Working' : r.status === 'failed' ? 'Failed' : 'Saved'}</span></div>
                <p className={`ai-resource-preview ${expandedItems.has(`ai:${r.id}`) ? 'ai-resource-expanded' : ''}`}>{expandedItems.has(`ai:${r.id}`) ? resourceText(r) : `${resourceText(r).slice(0, 220)}${resourceText(r).length > 220 ? '…' : ''}`}</p>
                <div className="row-end"><span className="hint grow">Expires {new Date(r.expiresAt).toLocaleDateString()}</span>
                  {resourceText(r).length > 220 && <button className="chip" onClick={() => toggle(expandedItems, setExpandedItems, `ai:${r.id}`)}>{expandedItems.has(`ai:${r.id}`) ? 'Show less' : 'Read more'}</button>}
                  {r.status === 'complete' && <button className="chip" onClick={() => void shareResource(r)}>Share</button>}
                  <button className="icon-btn small" aria-label={`Delete ${r.title}`} onClick={() => { void db.aiResources.delete(r.id); if (r.remoteId) void apiPost('/v1/ai/resources/delete', { id: r.remoteId }).catch(() => {}); }}><Trash2 size={16} /></button>
                </div>
              </li>)}</ul>}
            </section>;
          })}
        </div>
      )}
    </section>
  );
}
