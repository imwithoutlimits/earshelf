import { ChevronDown, ChevronUp, Bookmark, Moon, Pause, Play, RotateCcw, SkipBack, SkipForward, Volume2, FileText, Rewind, FastForward, SkipForward as Skip } from 'lucide-react';
import { SPEEDS, chooseRate, formatClock as clock, formatDuration, player, useSetting, usePlayer, useVoices } from '../hooks';
import type { CSSProperties } from 'react';
import type { SleepSetting } from '@wells/audio-player';
import { db, queueSync, uid } from '../db';
import { Sheet } from './Sheet';
import { NaturalVoice } from './NaturalVoice';
import { LiveWave } from './LiveWave';
import { DocCover } from './DocCover';
import { FitText } from './FitText';
import { SoundscapeControls } from './Soundscape';

const SLEEP: Array<{ label: string; value: SleepSetting | null }> = [
  { label: 'Off', value: null },
  { label: '15 minutes', value: { kind: 'minutes', minutes: 15 } },
  { label: '30 minutes', value: { kind: 'minutes', minutes: 30 } },
  { label: '60 minutes', value: { kind: 'minutes', minutes: 60 } },
  { label: 'End of section', value: { kind: 'end-of-section' } },
];
const sleepLabel = (s: SleepSetting | null) => SLEEP.find((o) => JSON.stringify(o.value) === JSON.stringify(s))?.label ?? 'Off';

/** The mini player sits above the tabs on library screens. Inside the reader it becomes the full transport dock. The full player sheet is opened from either. */
export function PlayerBar({ onOpenReader, reading, open, onOpenChange }: { onOpenReader: (docId: string) => void; reading: boolean; open: boolean; onOpenChange: (open: boolean) => void }) {
  const s = usePlayer();
  const setOpen = onOpenChange;
  const voices = useVoices();
  const [voiceURI, setVoiceURI] = useSetting<string | null>('voiceURI', null);
  if (!s.documentId || !s.length) return null;
  const playing = s.status === 'playing' || s.status === 'loading';

  const addBookmark = async () => {
    if (!s.utterance || !s.documentId) return;
    const now = Date.now();
    const id = uid();
    await db.annotations.add({ id, docId: s.documentId, kind: 'bookmark', blockId: s.utterance.blockId, utteranceIndex: s.index, text: s.utterance.text, createdAt: now, updatedAt: now });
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
          <div className="dock-times" aria-hidden><span>{clock(elapsed)}</span><span>−{clock(s.remainingSeconds)}</span></div>
          <div className="dock-controls">
            <button className="play-btn" onClick={() => player.toggle()} aria-label={playing ? 'Pause' : 'Play'} aria-pressed={playing}>
              {playing ? <Pause size={26} fill="currentColor" /> : <Play size={26} fill="currentColor" />}
            </button>
            <button className="tx-btn" onClick={() => player.back(15)} aria-label="Jump back 15 seconds"><span aria-hidden>−15s</span></button>
            <button className="tx-btn" onClick={() => player.forward(30)} aria-label="Jump ahead 30 seconds"><span aria-hidden>+30s</span></button>
            <button className="speed-pill" onClick={cycleSpeed} aria-label={`Speed ${s.rate} times. Tap to change`}><span aria-hidden>{s.rate}×</span></button>
            <button className="icon-btn" onClick={() => void addBookmark()} aria-label="Bookmark this sentence"><Bookmark size={22} /></button>
            <button className="icon-btn" onClick={() => setOpen(true)} aria-label="Open full player"><ChevronUp size={22} /></button>
          </div>
          {s.error && <p role="alert" className="error-text dock-error">{s.error}</p>}
        </div>
      ) : (
      <div className="miniplayer" role="region" aria-label="Player">
        <span className="mini-progress" aria-hidden style={{ width: `${Math.round((s.index / Math.max(1, s.length - 1)) * 100)}%` }} />
        <button className="mini-main" onClick={() => setOpen(true)} aria-label="Open full player">
          <span className="mini-title">{s.title}</span>
          <span className="mini-sub">{s.status === 'loading' ? 'Preparing audio…' : s.sectionTitle || (s.status === 'error' ? s.error : formatDuration(s.remainingSeconds) + ' left')}</span>
        </button>
        <button className="icon-btn" onClick={() => player.back(15)} aria-label="Back 15 seconds"><Rewind size={20} /></button>
        <button className="icon-btn primary" onClick={() => player.toggle()} aria-label={playing ? 'Pause' : 'Play'} aria-pressed={playing}>
          {playing ? <Pause size={22} /> : <Play size={22} />}
        </button>
        <div className="progress-line" style={{ width: `${(s.index / Math.max(1, s.length - 1)) * 100}%` }} aria-hidden />
      </div>
      )}

      {open && (
        <Sheet onClose={() => setOpen(false)} label="Full player" className="full-player">
          <header className="fp-top">
            <button className="icon-btn" onClick={() => setOpen(false)} aria-label="Close player"><ChevronDown size={26} /></button>
            <p className="eyebrow">Now playing</p>
            <span className="fp-engine" title={s.engine === 'speech' ? 'Your device voice' : 'Natural voice'}>{s.engine === 'speech' ? 'Device voice' : 'Natural voice'}</span>
          </header>
          <DocCover doc={{ id: s.documentId!, title: s.title }} className="fp-cover" />
          <FitText as="h2" className="fp-title" text={s.title} max={20} min={13} lines={3} />
          <p className="fp-section">{s.sectionTitle}</p>
          <LiveWave items={player.getItems()} className="fp-wave" />
          <p className="fp-line reading">{s.utterance?.text}</p>
          {s.error && <p role="alert" className="error-text">{s.error}</p>}

          <input type="range" className="scrubber" min={0} max={Math.max(0, s.length - 1)} value={s.index}
            onChange={(e) => player.seekTo(Number(e.target.value))} aria-label="Position in document"
            aria-valuetext={`${formatDuration(s.remainingSeconds)} left`}
            style={{ '--pos': `${(s.index / Math.max(1, s.length - 1)) * 100}%` } as CSSProperties} />
          <div className="fp-times"><span>{Math.round((s.index / Math.max(1, s.length - 1)) * 100)}%</span><span>{formatDuration(s.remainingSeconds)} left</span></div>

          <div className="fp-controls">
            <button className="icon-btn" onClick={() => player.previous()} aria-label="Previous paragraph"><SkipBack size={24} /></button>
            <button className="icon-btn" onClick={() => player.back(15)} aria-label="Back 15 seconds"><Rewind size={24} /></button>
            <button className="icon-btn primary big" onClick={() => player.toggle()} aria-label={playing ? 'Pause' : 'Play'} aria-pressed={playing}>
              {playing ? <Pause size={30} fill="currentColor" /> : <Play size={30} fill="currentColor" />}
            </button>
            <button className="icon-btn" onClick={() => player.forward(30)} aria-label="Forward 30 seconds"><FastForward size={24} /></button>
            <button className="icon-btn" onClick={() => player.nextSection()} aria-label="Next section"><SkipForward size={24} /></button>
          </div>

          <div className="chip-row">
            <button className="chip" onClick={() => player.replaySentence()}><RotateCcw size={16} /> Replay sentence</button>
            <button className="chip" onClick={() => player.replayParagraph()}><RotateCcw size={16} /> Replay paragraph</button>
            <button className="chip" onClick={() => player.skipHeading()}><Skip size={16} /> Skip heading</button>
            <button className="chip" onClick={() => void addBookmark()}><Bookmark size={16} /> Bookmark</button>
            <button className="chip" onClick={() => { setOpen(false); onOpenReader(s.documentId!); }}><FileText size={16} /> Transcript</button>
          </div>

          <h3 className="sub left">Speed</h3>
          <div className="chip-row" role="group" aria-label="Speed">
            {SPEEDS.map((r) => <button key={r} className="chip-pill" aria-pressed={Math.abs(r - s.rate) < 0.01} onClick={() => chooseRate(r)}>{r}×</button>)}
          </div>

          <div className="fp-grid">
            <label><Moon size={14} /> Sleep timer
              <select value={sleepLabel(s.sleep)} onChange={(e) => player.setSleep(SLEEP.find((o) => o.label === e.target.value)?.value ?? null)}>
                {SLEEP.map((o) => <option key={o.label}>{o.label}</option>)}
              </select>
            </label>
            <label><Volume2 size={14} /> Volume
              <input type="range" min={0} max={1} step={0.05} value={s.volume} onChange={(e) => player.setVolume(Number(e.target.value))} />
            </label>
            {s.engine === 'speech' && (
              <label>Device voice
                <select value={voiceURI ?? ''} onChange={(e) => { const v = e.target.value || null; setVoiceURI(v); player.setVoice(v); }}>
                  <option value="">Device default</option>
                  {voices.map((v) => <option key={v.voiceURI} value={v.voiceURI}>{v.name}</option>)}
                </select>
              </label>
            )}
          </div>

          <h3 className="sub left">Soundscape</h3>
          <SoundscapeControls compact />

          <details className="fp-more">
            <summary>Offline audio and audiobook file</summary>
            <NaturalVoice docId={s.documentId} bookOnly />
          </details>
          <p className="hint">The voice itself is chosen in the You tab, so it is the same for every book.</p>
        </Sheet>
      )}
    </>
  );
}
