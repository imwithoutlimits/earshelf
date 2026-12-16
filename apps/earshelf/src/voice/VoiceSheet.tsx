import { useEffect, useState } from 'react';
import { BookOpen, ListMusic, Mic, MicOff, Play, Search, Sparkles, X } from 'lucide-react';
import { Sheet } from '../components/Sheet';
import { useSpeechInput, speechSupported } from './speech';
import { describeIntent, resolveVoiceIntent, type VoiceIntent } from './intents';

/** What the sheet asks the app to do once a sentence is understood. */
export interface VoiceActions {
  onOpenDoc: (docId: string) => void;
  onStartDoc: (docId: string) => void;
  onPlayQueue: () => void | Promise<void>;
  onPlayWell: (wellId: string) => void | Promise<void>;
  onResearch: (prompt: string) => void;
  onAsk: (question: string, docIds?: string[]) => void;
}

const EXAMPLES = ['Play the queue', 'Open my last book', 'Research the Roman Republic', 'What does my library say about habits?'];

/**
 * Speak to your library: the microphone listens, the sentence becomes one intent — open or play a
 * book, play the queue or a well, send a subject to the research workspace, or ask a question — and
 * one tap carries it out. When the browser cannot listen (or the microphone is denied), the same
 * parser runs on a typed sentence so the sheet is never a dead end.
 */
export function VoiceSheet({ onClose, onOpenDoc, onStartDoc, onPlayQueue, onPlayWell, onResearch, onAsk }: { onClose: () => void } & VoiceActions) {
  const mic = useSpeechInput();
  const supported = speechSupported();
  const [intent, setIntent] = useState<VoiceIntent | null>(null);
  const [parsing, setParsing] = useState(false);
  const [typed, setTyped] = useState('');

  // A finished sentence is parsed as soon as it arrives.
  useEffect(() => {
    const text = mic.finalText;
    if (!text || parsing) return;
    let live = true;
    setParsing(true);
    resolveVoiceIntent(text)
      .then((parsed) => { if (live) setIntent(parsed); })
      .catch(() => { if (live) setIntent({ kind: 'unknown', text }); })
      .finally(() => { if (live) setParsing(false); });
  }, [mic.finalText, parsing]);

  // One parser for the microphone and the keyboard.
  const parse = (text: string) => {
    const clean = text.trim();
    if (!clean || parsing) return;
    let live = true;
    setParsing(true);
    setIntent(null);
    resolveVoiceIntent(clean)
      .then((parsed) => { if (live) setIntent(parsed); })
      .catch(() => { if (live) setIntent({ kind: 'unknown', text: clean }); })
      .finally(() => { if (live) setParsing(false); });
  };

  const transcript = mic.finalText || mic.interim;
  const description = intent ? describeIntent(intent) : null;
  const ready = intent && intent.kind !== 'unknown';

  const run = () => {
    if (!intent || intent.kind === 'unknown') return;
    switch (intent.kind) {
      case 'play-doc': onStartDoc(intent.docId); return;
      case 'open-doc': onOpenDoc(intent.docId); return;
      case 'play-queue': void onPlayQueue(); return;
      case 'play-well': void onPlayWell(intent.wellId); return;
      case 'research': onResearch(intent.prompt); return;
      case 'ask-library': onAsk(intent.question, intent.docIds); return;
    }
  };

  const iconFor = (kind: VoiceIntent['kind']) =>
    kind === 'play-doc' || kind === 'play-queue' || kind === 'play-well' ? <Play size={20} fill="currentColor" />
    : kind === 'open-doc' ? <BookOpen size={20} />
    : kind === 'research' ? <Search size={20} />
    : <Sparkles size={20} />;

  return (
    <Sheet onClose={onClose} label="Speak to your library" className="voice-sheet">
      <header className="sheet-head">
        <h2>Speak to your library</h2>
        <button className="icon-btn" onClick={onClose} aria-label="Close"><X size={22} /></button>
      </header>

      {supported && (
        <>
          <div className="voice-stage">
            <button
              className={`voice-mic${mic.state === 'listening' ? ' is-listening' : ''}`}
              aria-pressed={mic.state === 'listening'}
              aria-label={mic.state === 'listening' ? 'Stop listening' : 'Listen for a command'}
              onClick={() => { if (mic.state === 'listening') mic.stop(); else { setIntent(null); mic.listen(); } }}
            >
              {mic.state === 'listening' ? <MicOff size={30} /> : <Mic size={30} />}
            </button>
            <p className="voice-hint" aria-live="polite">
              {mic.state === 'listening' ? 'Listening… say a command, then pause.' : 'Tap the microphone, or try one of the examples below.'}
            </p>
            <p className={`voice-transcript${transcript ? '' : ' is-empty'}`} aria-live="polite">
              {parsing ? 'Thinking…' : transcript || '“Play the queue.”'}
            </p>
          </div>

          {mic.error && <div className="voice-error" role="alert"><span>{mic.error}</span></div>}
        </>
      )}

      {!supported && (
        <div className="voice-error" role="note">
          <strong>Voice input is not available in this browser.</strong>
          <span>Chrome, Edge and Safari can listen. You can type a command below instead — it does exactly the same thing.</span>
        </div>
      )}

      {/* The typed path is always here: it covers browsers without speech recognition, denied
          microphones, and noisy rooms where speaking at the phone is awkward. */}
      <form
        className="voice-type"
        onSubmit={(e) => { e.preventDefault(); parse(typed); setTyped(''); }}
      >
        <input
          className="text-input"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          placeholder="Or type it: play the queue, open a book, research a subject, ask a question…"
          aria-label="Type a command for your library"
          maxLength={400}
        />
        <button className="btn primary" type="submit" disabled={typed.trim().length < 2 || parsing}>Go</button>
      </form>

      {intent && description && (
        <div className="voice-intent" role="status">
          <span className="voice-intent-icon" aria-hidden>{iconFor(intent.kind)}</span>
          <span className="voice-intent-body">
            <strong>{description.title}</strong>
            <span>{description.detail}</span>
          </span>
          {ready && <button className="btn primary" onClick={run}>Go</button>}
        </div>
      )}

      {intent && intent.kind === 'unknown' && (
        <div className="voice-error" role="status">
          <span>Nothing in your library matched that. Try naming a book, a well, or a subject to research.</span>
        </div>
      )}

      <div className="voice-examples">
        <span className="label">Try saying</span>
        <div className="chip-row" role="list" aria-label="Example commands">
          {EXAMPLES.map((example) => (
            <button key={example} className="chip" role="listitem" onClick={() => { mic.reset(); parse(example); }}>{example}</button>
          ))}
          <button className="chip" role="listitem" onClick={() => void onPlayQueue()}><ListMusic size={14} aria-hidden /> Play the queue</button>
        </div>
      </div>
    </Sheet>
  );
}
