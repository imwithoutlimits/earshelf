import { sharedTransitionName, withViewTransition, ActionIconRow } from '@wells/ui';
import { ChevronDown, ChevronUp, Bookmark, Moon, Pause, Play, RotateCcw, SkipBack, SkipForward, FileText, Rewind, FastForward } from 'lucide-react';
import { SPEEDS, chooseRate, formatClock as clock, formatDuration, player, usePlayer } from '../hooks';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { SleepSetting } from '@wells/audio-player';
import { markLearningDay } from '../activitySync';
import { db, queueSync, uid } from '../db';
import { Sheet } from './Sheet';
import { NaturalVoice } from './NaturalVoice';
import { LiveWave } from './LiveWave';
import { DocCover } from './DocCover';
import { FitText } from './FitText';
import { SoundscapeControls } from './Soundscape';
import { useLiveQuery } from 'dexie-react-hooks';
import { activeItems, currentItem } from '@wells/core';
import { useQueue } from '../queue';
import { useBackLayer } from '@wells/ui';
import { useLongPress } from './longPress';

const SLEEP: Array<{ label: string; value: SleepSetting | null }> = [
  { label: 'Off', value: null },
  { label: '15 minutes', value: { kind: 'minutes', minutes: 15 } },
  { label: '30 minutes', value: { kind: 'minutes', minutes: 30 } },
  { label: '60 minutes', value: { kind: 'minutes', minutes: 60 } },
  { label: 'End of section', value: { kind: 'end-of-section' } },
];
const sleepLabel = (s: SleepSetting | null) => SLEEP.find((o) => JSON.stringify(o.value) === JSON.stringify(s))?.label ?? 'Off';

/**
 * The sleep timer: just a moon. Press and hold (or tap) it and the choices pop up right under it, in the same style as the rest of the app.
 * While a timer is running the moon is lit and says how it will stop.
 */
function SleepMenu({ sleep }: { sleep: SleepSetting | null }) {
  const [open, setOpen] = useState(false);
  const press = useLongPress(() => setOpen(true));
  useBackLayer(open, () => setOpen(false));
  const on = sleep !== null;
  const short = !sleep ? '' : sleep.kind === 'minutes' ? `${sleep.minutes}m` : 'End';
  return (
    <div className="sleep-wrap">
      <button className={on ? 'icon-btn sleep-btn on' : 'icon-btn sleep-btn'} aria-label={on ? `Sleep timer: ${sleepLabel(sleep)}. Press and hold to change` : 'Sleep timer. Press and hold to choose'} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)} {...press}>
        <Moon size={22} />{on && <span className="sleep-badge">{short}</span>}
      </button>
      {open && (
        <>
          <button className="pop-scrim" aria-label="Close sleep timer menu" onClick={() => setOpen(false)} />
          <ul className="pop-menu" role="menu" aria-label="Sleep timer">
            {SLEEP.map((o) => (
              <li key={o.label} role="none"><button role="menuitemradio" aria-checked={JSON.stringify(o.value) === JSON.stringify(sleep)} className={JSON.stringify(o.value) === JSON.stringify(sleep) ? 'pop-item on' : 'pop-item'} onClick={() => { player.setSleep(o.value); setOpen(false); }}>{o.label === 'Off' ? 'Sleep timer off' : o.label}</button></li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/** "Next up" under the title: the next waiting item of the listening queue, when the book playing is part of it. */
function NextUp({ docId }: { docId: string }) {
  const q = useQueue();
  const cur = currentItem(q);
  const waiting = activeItems(q).filter((i) => i.status === 'queued');
  const next = cur?.docId === docId ? waiting[0] : undefined;
  const doc = useLiveQuery(() => (next ? db.docs.get(next.docId) : undefined), [next?.docId]);
  if (!next || !doc) return null;
  return <p className="fp-next">Next up: <strong>{doc.title}</strong>{waiting.length > 1 ? ` · ${waiting.length - 1} more` : ''}</p>;
}

/** The mini player sits above the tabs on library screens. Inside the reader it becomes the full transport dock. The full player sheet is opened from either. */
export function PlayerBar({ onOpenReader, reading, open, onOpenChange }: { onOpenReader: (docId: string) => void; reading: boolean; open: boolean; onOpenChange: (open: boolean) => void }) {
  const s = usePlayer();
  const activeDoc = useLiveQuery(() => s.documentId ? db.docs.get(s.documentId) : undefined, [s.documentId]);
  const lastPulsedDoc = useRef<string | null>(null);
  const [readyPulse, setReadyPulse] = useState(false);
  useEffect(() => {
    if (s.status !== 'playing' || !s.documentId || lastPulsedDoc.current === s.documentId) return;
    lastPulsedDoc.current = s.documentId;
    setReadyPulse(true);
    const timer = window.setTimeout(() => setReadyPulse(false), 950);
    return () => window.clearTimeout(timer);
  }, [s.documentId, s.status]);
  const isSample = !!s.documentId?.startsWith('sample-') || activeDoc?.ephemeral === true;
  const setOpen = onOpenChange;
  if (!s.documentId || !s.length) return null;
  const playing = s.status === 'playing' || s.status === 'loading';

  const addBookmark = async () => {
    if (!s.utterance || !s.documentId) return;
    const now = Date.now();
    const id = uid();
    await db.annotations.add({ id, docId: s.documentId, kind: 'bookmark', blockId: s.utterance.blockId, utteranceIndex: s.index, text: s.utterance.text, createdAt: now, updatedAt: now });
    if (!isSample) void markLearningDay('bookmark', now);
    await queueSync('bookmarks', id);
  };

  const cycleSpeed = () => {
    const at = SPEEDS.findIndex((r) => Math.abs(r - s.rate) < 0.01);
    chooseRate(SPEEDS[(at + 1) % SPEEDS.length]);
  };
  const elapsed = Math.max(0, s.totalSeconds - s.remainingSeconds);

  return (
    <>
      {reading ? (
        <div className="dock" role="region" aria-label="Player">
          <input type="range" className="scrubber dock-scrub" min={0} max={Math.max(0, s.length - 1)} value={s.index}
            onChange={(e) => player.seekTo(Number(e.target.value))} aria-label="Position in document"
            aria-valuetext={`${formatDuration(s.remainingSeconds)} left`}
            style={{ '--pos': `${(s.index / Math.max(1, s.length - 1)) * 100}%` } as CSSProperties} />
          <div className="dock-times wells-tabular" aria-hidden><span>{clock(elapsed)}</span><span>−{clock(s.remainingSeconds)}</span></div>
          <div className="dock-controls">
            <button className={`play-btn${readyPulse ? ' wells-accent-pulse' : ''}`} onClick={() => player.toggle()} aria-label={playing ? 'Pause' : 'Play'} aria-pressed={playing}>
              {playing ? <Pause size={26} fill="currentColor" /> : <Play size={26} fill="currentColor" />}
            </button>
            <button className="tx-btn" onClick={() => player.back(15)} aria-label="Jump back 15 seconds"><span aria-hidden>−15s</span></button>
            <button className="tx-btn" onClick={() => player.forward(30)} aria-label="Jump ahead 30 seconds"><span aria-hidden>+30s</span></button>
            <button className="speed-pill" onClick={cycleSpeed} aria-label={`Speed ${s.rate} times. Tap to change`}><span aria-hidden>{s.rate}×</span></button>
            <button className="icon-btn" onClick={() => void addBookmark()} aria-label="Bookmark this sentence"><Bookmark size={22} /></button>
            <button className="icon-btn" onClick={() => withViewTransition(() => setOpen(true))} aria-label="Open full player"><ChevronUp size={22} /></button>
          </div>
          {s.error && <p role="alert" className="error-text dock-error">{s.error}</p>}
        </div>
      ) : (
      <div className={`miniplayer wells-player-rise${readyPulse ? ' wells-accent-pulse' : ''}${s.status === 'loading' ? ' is-preparing' : ''}${s.status === 'playing' ? ' is-speaking' : ''}`} role="region" aria-label="Player">
        <span className="mini-progress" aria-hidden style={{ width: `${Math.round((s.index / Math.max(1, s.length - 1)) * 100)}%` }} />
        <button className="mini-main" onClick={(e) => { const title = e.currentTarget.querySelector('.mini-title') as HTMLElement | null; if (title) title.style.viewTransitionName = sharedTransitionName('player-title', s.documentId!); withViewTransition(() => setOpen(true)); }} aria-label="Open full player">
          <span className="mini-title">{s.title}{isSample && <span className="sample-badge">SAMPLE</span>}</span>
          <span className="mini-sub wells-tabular">{s.status === 'loading' ? 'Preparing audio…' : s.sectionTitle || (s.status === 'error' ? s.error : formatDuration(s.remainingSeconds) + ' left')}</span>
        </button>
        <button className="icon-btn" onClick={() => player.back(15)} aria-label="Back 15 seconds"><Rewind size={20} /></button>
        <button className={`icon-btn primary${readyPulse ? ' wells-accent-pulse' : ''}`} onClick={() => player.toggle()} aria-label={playing ? 'Pause' : 'Play'} aria-pressed={playing}>
          {playing ? <Pause size={22} strokeWidth={2.25} fill="currentColor" /> : <Play size={22} fill="currentColor" />}
        </button>
        <div className="progress-line" style={{ width: `${(s.index / Math.max(1, s.length - 1)) * 100}%` }} aria-hidden />
      </div>
      )}

      {open && (
        <Sheet onClose={() => setOpen(false)} label="Full player" className="full-player">
          <header className="fp-top">
            <button className="icon-btn" onClick={() => setOpen(false)} aria-label="Close player"><ChevronDown size={26} /></button>
            <p className="eyebrow">Now playing</p>
            <SleepMenu sleep={s.sleep} />
          </header>
          <div className="fp-read-row"><button className="chip" onClick={() => { setOpen(false); onOpenReader(s.documentId!); }}><FileText size={15} /> Read</button></div>
          <DocCover doc={{ id: s.documentId!, title: s.title }} className="fp-cover" />
          <div style={{ viewTransitionName: sharedTransitionName('player-title', s.documentId!) }}><FitText as="h2" className="fp-title" text={s.title} max={20} min={13} lines={3} />{isSample && <span className="sample-badge">SAMPLE</span>}</div>
          <p className="fp-section">{s.sectionTitle}</p>
          <NextUp docId={s.documentId!} />
          <LiveWave items={player.getItems()} className="fp-wave" />
          <p className="fp-line reading">{s.utterance?.text}</p>
          {s.error && <p role="alert" className="error-text">{s.error}</p>}

          <input type="range" className="scrubber" min={0} max={Math.max(0, s.length - 1)} value={s.index}
            onChange={(e) => player.seekTo(Number(e.target.value))} aria-label="Position in document"
            aria-valuetext={`${formatDuration(s.remainingSeconds)} left`}
            style={{ '--pos': `${(s.index / Math.max(1, s.length - 1)) * 100}%` } as CSSProperties} />
          <div className="fp-times wells-tabular"><span>{Math.round((s.index / Math.max(1, s.length - 1)) * 100)}%</span><span>{formatDuration(s.remainingSeconds)} left</span></div>

          <div className="fp-controls">
            <button className="icon-btn" onClick={() => player.previous()} aria-label="Previous paragraph"><SkipBack size={24} /></button>
            <button className="icon-btn" onClick={() => player.back(15)} aria-label="Back 15 seconds"><Rewind size={24} /></button>
            <button className="icon-btn primary big" onClick={() => player.toggle()} aria-label={playing ? 'Pause' : 'Play'} aria-pressed={playing}>
              {playing ? <Pause size={30} fill="currentColor" /> : <Play size={30} fill="currentColor" />}
            </button>
            <button className="icon-btn" onClick={() => player.forward(30)} aria-label="Forward 30 seconds"><FastForward size={24} /></button>
            <button className="icon-btn" onClick={() => player.nextSection()} aria-label="Next section"><SkipForward size={24} /></button>
          </div>

          <ActionIconRow label="Player actions" actions={[
            { key: 'sentence', label: 'Replay sentence', caption: 'Sentence', icon: <RotateCcw size={22} aria-hidden />, onClick: () => player.replaySentence() },
            { key: 'paragraph', label: 'Replay paragraph', caption: 'Paragraph', icon: <RotateCcw size={22} aria-hidden />, onClick: () => player.replayParagraph() },
            { key: 'bookmark', label: 'Bookmark', caption: 'Bookmark', icon: <Bookmark size={22} aria-hidden />, onClick: () => void addBookmark() },
          ]} />

          <p className="fp-label">Speed</p>
          <div className="seg-row" role="group" aria-label="Speed">
            {SPEEDS.map((r) => <button key={r} className="chip-pill" aria-pressed={Math.abs(r - s.rate) < 0.01} onClick={() => chooseRate(r)}>{r}×</button>)}
          </div>

          <p className="fp-label">Soundscape</p>
          <SoundscapeControls compact />

          <details className="fp-more">
            <summary>Offline audio and audiobook file</summary>
            <NaturalVoice docId={s.documentId} bookOnly />
          </details>
        </Sheet>
      )}
    </>
  );
}
