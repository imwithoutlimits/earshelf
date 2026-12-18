import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState } from 'react';
import { db, getSetting, setSetting } from '../db';
import { wellView, loadPassage, lastListenedWellId, verseOfWell, deleteWell, type WellView, type Passage } from '../data';
import { usePinned } from '../pins';
import { useJourneys, useVisibleJourneys } from '../journeys';
import { useDueReminder } from '../reminders';
import { REMINDER_COPY } from '@wells/core';
import { enrolmentFor, journeyProgress, nextDay } from '@wells/scripture';
import { today } from '../activity';
import { summary } from '../activity';
import { player, unlockAudio, usePlayer } from '../audio';
import { Constellation, Icon, PlayGlyph, Ring, Seg } from '../ui';
import { useNav } from '../nav';
import { useTranslation } from '../tr';
import { dueRecall, formatReference, parseRefKey, type Ref } from '@wells/scripture';
import { hasFeature } from '@wells/billing/src/plans.ts';
import { usePlan } from '../billing';
import { sharedTransitionName } from '@wells/ui';

export const queueFor = async (w: WellView, from = 0) => {
  const out = []; for (let i = from; i < w.items.length; i++) { const p = await loadPassage(w.items[i].key); if (p) out.push({ key: p.key, title: p.title, text: p.text, wellId: w.id, wellName: w.name, index: i }); } return out;
};
/** Starts a Well immediately when nothing is queued, or appends it after the current listening session. */
export async function enqueueWell(w: WellView): Promise<number> {
  if (!w.items.length) return 0;
  const first = await loadPassage(w.items[0].key);
  if (!first) return 0;
  const firstItem = { key: first.key, title: first.title, text: first.text, wellId: w.id, wellName: w.name, index: 0 };
  const anchor = player.get().queue[0]?.key ?? firstItem.key;
  const beforeFirst = player.get().queue.length;
  player.enqueue([firstItem]);
  let added = player.get().queue.length - beforeFirst;
  for (let i = 1; i < w.items.length; i++) {
    try {
      const p = await loadPassage(w.items[i].key);
      if (!p) continue;
      const before = player.get().queue.length;
      player.append([{ key: p.key, title: p.title, text: p.text, wellId: w.id, wellName: w.name, index: i }], anchor);
      if (player.get().queue.length > before) added++;
    } catch { /* keep the passages already queued */ }
  }
  return added;
}
export function Home() {
  const nav = useNav(); const pl = usePlayer(); const tr = useTranslation();
  const [well, setWell] = useState<WellView | null>(null); const [idx, setIdx] = useState(0); const [p, setP] = useState<Passage | null>(null);
  // One verse, from the well listened to most recently. It changes each time the app is opened.
  const [one, setOne] = useState<{ key: string; text: string; label: string } | null>(null);
  const { pinned } = usePinned(); const [pins, setPins] = useState<WellView[]>([]);
  const journeys = useVisibleJourneys(); const jstate = useJourneys(); const reminder = useDueReminder();
  const [after, setAfter] = useState<'scripture' | 'reflect' | 'journal'>('scripture'); const [prompt, setPrompt] = useState('');
  const sum = useLiveQuery(summary, [], null); const wellId = useLiveQuery(() => getSetting('currentWell', 'courage-for-difficult-days'), [], 'courage-for-difficult-days');
  const prog = useLiveQuery(() => db.progress.toArray(), [], []);
  const savedWells = useLiveQuery(() => db.wells.filter((w) => !w.deleted).toArray(), [], []);
  const [savedWellViews, setSavedWellViews] = useState<WellView[]>([]);
  const [savedWellOrder, setSavedWellOrder] = useState<string[]>([]);
  const [draggingSavedWell, setDraggingSavedWell] = useState<string | null>(null);
  const [dragOverSavedWell, setDragOverSavedWell] = useState<string | null>(null);
  const [revealedDeleteWell, setRevealedDeleteWell] = useState<string | null>(null);
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressTriggered = useRef(false);
  useEffect(() => { void getSetting<string[]>('playlistOrder', []).then(setSavedWellOrder); }, []);
  useEffect(() => () => { if (longPressTimer.current) clearTimeout(longPressTimer.current); }, []);
  const orderedSavedWellViews = [...savedWellViews].sort((a, b) => {
    const ai = savedWellOrder.indexOf(a.id), bi = savedWellOrder.indexOf(b.id);
    return (ai < 0 ? Number.MAX_SAFE_INTEGER : ai) - (bi < 0 ? Number.MAX_SAFE_INTEGER : bi);
  });
  useEffect(() => {
    if (!draggingSavedWell) return;
    const move = (event: PointerEvent) => {
      const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-home-well]');
      setDragOverSavedWell(target?.dataset.homeWell ?? null);
    };
    const finish = (event: PointerEvent) => {
      const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-home-well]');
      const targetId = target?.dataset.homeWell;
      if (targetId && targetId !== draggingSavedWell) {
        const ids = orderedSavedWellViews.map((view) => view.id);
        const from = ids.indexOf(draggingSavedWell), to = ids.indexOf(targetId);
        if (from >= 0 && to >= 0) {
          const [moved] = ids.splice(from, 1);
          ids.splice(to, 0, moved);
          setSavedWellOrder(ids);
          void setSetting('playlistOrder', ids);
        }
      }
      setDraggingSavedWell(null); setDragOverSavedWell(null);
    };
    const cancel = () => { setDraggingSavedWell(null); setDragOverSavedWell(null); };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', finish, true);
    window.addEventListener('pointercancel', cancel, true);
    return () => {
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', finish, true);
      window.removeEventListener('pointercancel', cancel, true);
    };
  }, [draggingSavedWell, orderedSavedWellViews.map((view) => view.id).join('|')]);

  useEffect(() => {
    let cancelled = false;
    void Promise.all(savedWells.map((saved) => wellView(saved.id))).then((views) => {
      if (!cancelled) setSavedWellViews(views.filter((view): view is WellView => !!view && !view.starter));
    });
    return () => { cancelled = true; };
  }, [savedWells]);

  const plan = usePlan(); const memos = useLiveQuery(() => db.memo.toArray(), [], []);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      // A stale or damaged listening/progress record must not prevent Home
      // from falling back to the selected well or the built-in starter well.
      let recent: string | null = null;
      try {
        recent = await lastListenedWellId();
      } catch {
        // Continue with the selected/default well.
      }

      const safelyLoadWell = async (id: string | null | undefined) => {
        if (!id) return null;
        try {
          return await wellView(id);
        } catch {
          return null;
        }
      };

      const w =
        (await safelyLoadWell(recent)) ??
        (await safelyLoadWell(wellId)) ??
        (await safelyLoadWell('courage-for-difficult-days'));
      if (!w || cancelled) return;

      // Display the well immediately. Loading its optional verse is a
      // separate operation and must not hold the entire Home screen hostage.
      setWell(w);
      setIdx(0);
      setP(null);
      setOne(null);

      try {
        const v = await verseOfWell(w);
        if (cancelled) return;
        setIdx(v?.itemIndex ?? 0);
        setP(v?.passage ?? null);
        setOne(v ? {
          key: v.key,
          text: v.verse.text,
          label: formatReference({
            ...v.passage.ref,
            verseStart: v.verse.n,
            verseEnd: v.verse.n,
          } as Ref),
        } : null);
      } catch {
        // Home remains usable even if the Scripture API is unavailable.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [wellId, prog, pl.queue[0]?.wellId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void Promise.all(pinned.map((id) => wellView(id))).then((v) => setPins(v.filter((x): x is WellView => !!x))); }, [pinned.join(','), prog]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!well) return <div className="screen"><p className="mut">Loading…</p></div>;
  const due = hasFeature(plan, 'recall_scheduling') ? dueRecall(memos) : [];
  const dueRef = due.length ? parseRefKey(due[0].ref) : null;
  const listened = Math.min(idx, well.items.length); const upNext = well.items.slice(idx + 1, idx + 3);
  const ref = parseRefKey(well.items[idx]?.key ?? '');
  const listen = async () => {
    if (pl.playing && pl.queue[0]?.wellId === well.id) { player.toggle(); return; }
    // Unlock audio synchronously in the tap. Start the passage already on
    // screen immediately; loading the rest of the well must not consume the
    // browser's user-activation window and leave Play appearing unresponsive.
    unlockAudio();
    player.setMode({ silence: after !== 'scripture' });
    try {
      // If Home's background verse lookup has not finished yet, fetch only the
      // first passage needed to begin. Do not make playback wait for the entire Well.
      const first = p ?? await loadPassage(well.items[idx]?.key ?? '');
      if (!first) {
        nav.toast('The Bible text is not available yet. Connect to the internet and try again.');
        return;
      }
      player.play([{
        key: first.key, title: first.title, text: first.text,
        wellId: well.id, wellName: well.name, index: idx,
      }]);
      for (let i = idx + 1; i < well.items.length; i++) {
        try {
          const next = await loadPassage(well.items[i].key);
          if (next) player.append([{
            key: next.key, title: next.title, text: next.text,
            wellId: well.id, wellName: well.name, index: i,
          }], first.key);
        } catch (error) {
          console.error('[Tapestry] Could not prepare the next Well passage', {
            wellId: well.id, passage: well.items[i].key, error,
          });
          // Keep the current passage playing; a later passage can still load.
        }
      }
    } catch (error) {
      console.error('[Tapestry] Could not start Well playback', {
        wellId: well.id, passage: well.items[idx]?.key, error,
      });
      nav.toast('Could not load the passages. Check your connection and try again.');
    }
  };
  return (
    <div className="screen">
      <div className="row between"><div><div className="label">{new Intl.DateTimeFormat('en', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date())}</div><div className="b" style={{ fontSize: 16 }}>{well.name}</div></div>
        <button className="icon-btn" aria-label="Search" onClick={() => nav.go({ t: 'search' })}><Icon n="search" /></button></div>
      {sum && <button className="row sec" style={{ marginTop: 12, borderBottom: '1px solid var(--line)', background: 'none', border: 0, borderTop: '1px solid var(--line)', width: '100%', textAlign: 'left' }} onClick={() => nav.tab('activity')}>
        <Ring done={sum.weekly.done} target={sum.weekly.target} /><div className="grow"><div className="b">{sum.thread.count}-day thread</div><div className="sm mut">{sum.thread.atRisk ? 'Listen today to keep it' : sum.weekly.met ? 'Weekly target reached' : `${sum.weekly.remaining} more ${sum.weekly.remaining === 1 ? 'day' : 'days'} to your weekly target`}</div></div><span className="mut"><Icon n="right" s={20} /></span></button>}
      {due.length > 0 && <button className="row sec" style={{ marginTop: 12, width: '100%', textAlign: 'left', background: 'none', border: 0, borderTop: '1px solid var(--line)', borderBottom: '1px solid var(--line)' }} onClick={() => nav.go({ t: 'memorize', key: due[0].ref })}><div className="grow"><div className="b">{due.length} {due.length === 1 ? 'passage is' : 'passages are'} ready to recall</div><div className="sm mut">Start with {dueRef ? formatReference(dueRef) : due[0].ref}</div></div></button>}
      <div style={{ marginTop: 6 }}><Constellation n={well.items.length} done={listened} label={`${well.items.length} passages in ${well.name}; ${listened} listened, today's is the large star`} /></div>
      <p className="sm mut">Each star is a passage in this well. The large star is today's.</p>
      <div style={{ marginTop: 14 }}>
        {one ? <button style={{ all: 'unset', cursor: 'pointer', display: 'block' }} onClick={() => nav.go({ t: 'passage', key: one.key, wellId: well.id })}><h1 className="verse" style={{ viewTransitionName: sharedTransitionName('passage-title', one.key) }}>{one.text}</h1></button> : <h1 className="verse">{ref ? formatReference(ref) : '—'}</h1>}
        <p className="mut" style={{ marginTop: 10, fontWeight: 500, fontSize: 15 }}>{one ? one.label : ref ? formatReference(ref) : ''} · {tr.name}{!one && ' · text not loaded yet'}</p>
        <button className="btn primary big" style={{ marginTop: 18 }} onClick={() => void listen()}><PlayGlyph />{pl.playing && pl.queue[0]?.wellId === well.id ? 'Pause' : after === 'scripture' ? 'Listen to Scripture' : after === 'reflect' ? 'Listen, then reflect' : 'Listen, then journal'}</button>
        <div className="label" style={{ margin: '16px 0 6px' }}>After the passage</div>
        <Seg label="After the passage" value={after} options={[['scripture', 'Scripture only'], ['reflect', '+ Reflection'], ['journal', '+ Journal']]} onChange={async (v) => { setAfter(v); setPrompt(v === 'scripture' ? '' : (well.prompts[idx % Math.max(1, well.prompts.length)] ?? 'What phrase stands out to you?')); await setSetting('after', v); }} />
        {after !== 'scripture' && <div className="sec" style={{ border: 0 }}><div className="sm tx">Editorial prompt</div><div className="serif" style={{ fontSize: 20, lineHeight: 1.35, marginTop: 2 }}>{prompt || well.prompts[0] || 'What phrase stands out to you?'}</div>{after === 'journal' && p && <button className="btn" style={{ marginTop: 10 }} onClick={() => nav.go({ t: 'passage', key: p.key, wellId: well.id })}>Write a note</button>}</div>}
      </div>
      {upNext.length > 0 && <div style={{ marginTop: 18 }}><div className="sm tx" style={{ fontWeight: 500, marginBottom: 4 }}>Up next in this well</div>{upNext.map((it, k) => { const r = parseRefKey(it.key); return <button key={it.key} className="item" onClick={() => nav.go({ t: 'passage', key: it.key, wellId: well.id })}><span className="no">{String(idx + k + 2).padStart(2, '0')}</span><span className="t grow">{r ? formatReference(r) : it.key}</span></button>; })}</div>}
      {reminder && (
        <div className="sec" role="status" style={{ marginTop: 18 }}>
          <p className="b" style={{ fontSize: 15 }}>{REMINDER_COPY[reminder.category].text}</p>
          <div className="row" style={{ marginTop: 10, gap: 8 }}>
            <button className="btn primary" onClick={() => { reminder.dismiss(); if (reminder.category === 'journey') nav.go({ t: 'journeys' }); else if (reminder.category === 'memorize') void db.memo.toArray().then((m) => { const d = dueRecall(m)[0]; if (d) nav.go({ t: 'memorize', key: d.ref }); }); }}>{REMINDER_COPY[reminder.category].action}</button>
            <button className="btn" onClick={reminder.dismiss}>Not now</button>
          </div>
        </div>
      )}
      {journeys.length > 0 && (() => {
        const going = journeys.map((j) => ({ j, e: enrolmentFor(jstate, j.id) })).filter((x) => x.e && x.e.status === 'active').sort((a, b) => b.e!.updatedAt - a.e!.updatedAt)[0];
        const step = going ? nextDay(going.e!, going.j, today()) : null;
        const prog = going ? journeyProgress(going.e!, going.j) : null;
        return (
          <div className="sec" style={{ marginTop: 18 }}>
            <div className="row between"><span className="b">{going ? 'Your journey' : 'Scripture journeys'}</span><button className="sm tx" style={{ all: 'unset', cursor: 'pointer' }} onClick={() => nav.go({ t: 'journeys' })}>See all</button></div>
            {going ? (
              <>
                <p className="serif" style={{ fontSize: 20, margin: '8px 0 2px' }}>{going.j.title}</p>
                <p className="sm mut">{step ? `Day ${step.dayNumber}: ${step.title}` : going.j.kind === 'challenge' ? 'Today’s step is done. The next day opens tomorrow.' : 'Today’s step is done.'}{prog ? ` · ${prog.done} of ${prog.total} days` : ''}</p>
                {step && <button className="btn primary" style={{ marginTop: 10 }} onClick={() => nav.go({ t: 'journeyDay', id: going.j.id, day: step.dayNumber })}>Continue</button>}
              </>
            ) : (
              <>
                <p className="mut" style={{ margin: '6px 0' }}>A few days with Scripture on one theme, at your own pace.</p>
                <button className="btn" onClick={() => nav.go({ t: 'journeys' })}>Explore journeys</button>
              </>
            )}
          </div>
        );
      })()}
      <section style={{ marginTop: 22 }} aria-label="Your playlists">
        <div className="row between" style={{ marginBottom: 6 }}>
          <span className="b">Your playlists</span>
          <button className="sm tx" style={{ all: 'unset', cursor: 'pointer' }} onClick={() => nav.tab('wells')}>See all</button>
        </div>
        {orderedSavedWellViews.length === 0 && <p className="sm mut">Wells you save become your Scripture playlists. Find them in the Wells tab.</p>}
        {orderedSavedWellViews.map((saved) => <div key={saved.id} data-home-well={saved.id} className="item" style={{ position: 'relative', alignItems: 'center', outline: dragOverSavedWell === saved.id ? '2px dashed var(--acc)' : draggingSavedWell === saved.id ? '2px dashed var(--acc)' : 'none', opacity: draggingSavedWell === saved.id ? 0.65 : 1 }}>
          <button type="button" className="row grow" style={{ all: 'unset', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 12, minWidth: 0, flex: 1, textAlign: 'left' }}
            onPointerDown={() => { longPressTriggered.current = false; if (longPressTimer.current) clearTimeout(longPressTimer.current); longPressTimer.current = setTimeout(() => { longPressTriggered.current = true; setRevealedDeleteWell(saved.id); }, 550); }}
            onPointerUp={() => { if (longPressTimer.current) clearTimeout(longPressTimer.current); }}
            onPointerLeave={() => { if (longPressTimer.current) clearTimeout(longPressTimer.current); }}
            onPointerCancel={() => { if (longPressTimer.current) clearTimeout(longPressTimer.current); }}
            onContextMenu={(event) => event.preventDefault()}
            onClick={() => { if (longPressTriggered.current) { longPressTriggered.current = false; return; } if (revealedDeleteWell) { setRevealedDeleteWell(null); return; } nav.go({ t: 'well', id: saved.id }); }}>
            <span className="no" aria-hidden><Icon n="book" s={18} /></span>
            <span className="grow" style={{ minWidth: 0 }}><span className="t" style={{ display: 'block' }}>{saved.name}</span><span className="sm mut">{saved.items.length} passages · {saved.minutes} min</span></span>
            <Icon n="right" s={18} />
          </button>
          <button type="button" className="icon-btn plain" aria-label={`Drag to reorder ${saved.name}`} title="Hold and drag to reorder" onPointerDown={(event) => { event.preventDefault(); event.stopPropagation(); setDraggingSavedWell(saved.id); setRevealedDeleteWell(null); }} style={{ touchAction: 'none', cursor: 'grab', flex: 'none', opacity: draggingSavedWell === saved.id ? 1 : 0.65 }}><Icon n="grip-vertical" s={20} /></button>
          {revealedDeleteWell === saved.id && <button type="button" className="icon-btn plain" aria-label={`Delete ${saved.name}`} title="Delete playlist" onClick={(event) => { event.stopPropagation(); if (confirm(`Delete “${saved.name}”? This removes the saved playlist, not its passages from other playlists.`)) void deleteWell(saved.id).then(() => { setRevealedDeleteWell(null); setSavedWellViews((current) => current.filter((view) => view.id !== saved.id)); }); }} style={{ position: 'absolute', right: 38, top: 2, width: 26, height: 26, minWidth: 26, minHeight: 26, padding: 3, opacity: 0.72 }}><Icon n="x" s={15} /></button>}
        </div>)}
      </section>
      <div style={{ marginTop: 22, paddingBottom: 12 }}>
        <div className="sm tx" style={{ fontWeight: 500, marginBottom: 4 }}>Pinned wells</div>
        {pins.length === 0 && <p className="sm mut">Pin a well in the Wells tab and it will be here, one tap away.</p>}
        {pins.map((w) => <button key={w.id} className="item" onClick={() => nav.go({ t: 'well', id: w.id })}><span className="no" aria-hidden><Icon n="pin" s={18} /></span><span className="t grow">{w.name}</span><span className="sm mut">{w.items.length} passages</span></button>)}
      </div>
    </div>
  );
}
