import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { BookOpen, Library, Mic, Search as SearchIcon, Sparkles, Square, Volume2, AudioLines, Compass } from 'lucide-react';
import { db } from '../db';
import { player } from '../hooks';
import { apiPost } from '../api';
import { ensureDocumentSynced } from '../sync';
import { Sheet } from './Sheet';

/* ---------- the browser's speech recognition (typed fallback keeps the feature working everywhere) ---------- */

interface RecoAlternative { transcript: string }
interface RecoResult extends ArrayLike<RecoAlternative> { isFinal: boolean }
interface RecoEvent { resultIndex: number; results: ArrayLike<RecoResult> }
interface RecoLike {
  lang: string; continuous: boolean; interimResults: boolean;
  onresult: ((e: RecoEvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void; stop(): void; abort(): void;
}
const RecoCtor: (new () => RecoLike) | null = typeof window === 'undefined'
  ? null
  : ((window as unknown as { SpeechRecognition?: new () => RecoLike }).SpeechRecognition
    ?? (window as unknown as { webkitSpeechRecognition?: new () => RecoLike }).webkitSpeechRecognition
    ?? null);

/** One microphone session at a time. `onFinal` receives each finished phrase. */
function useDictation(onFinal?: (text: string) => void) {
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [error, setError] = useState<string | null>(null);
  const finalRef = useRef(onFinal);
  finalRef.current = onFinal;
  const reco = useRef<RecoLike | null>(null);
  const supported = !!RecoCtor;

  const start = () => {
    if (!RecoCtor || listening) return;
    setError(null); setInterim('');
    const r = new RecoCtor();
    r.lang = navigator.language || 'en-US';
    r.continuous = false;
    r.interimResults = true;
    r.onresult = (e) => {
      let live = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        const text = res[0]?.transcript ?? '';
        if (res.isFinal) { const phrase = text.trim(); if (phrase) finalRef.current?.(phrase); }
        else live += text;
      }
      setInterim(live.trim());
    };
    r.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') setError('Microphone access is blocked. Allow it in your browser settings, or type your request below.');
      else if (e.error === 'no-speech') setError('I did not catch that. Try again, or type your request below.');
      else if (e.error !== 'aborted') setError('Voice input is not available right now. You can type your request below.');
    };
    r.onend = () => { setListening(false); setInterim(''); };
    reco.current = r;
    try { r.start(); setListening(true); } catch { setError('Voice input is not available right now. You can type your request below.'); setListening(false); }
  };
  const stop = () => { try { reco.current?.stop(); } catch { /* already stopped */ } setListening(false); };
  useEffect(() => () => { try { reco.current?.abort(); } catch { /* already stopped */ } }, []);
  return { supported, listening, interim, error, start, stop };
}

/* ---------- what was said, understood ---------- */

const NOISE = new Set(['the', 'a', 'an', 'my', 'of', 'in', 'on', 'for', 'to', 'about', 'me', 'please']);
const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9' ]/g, ' ').split(/\s+/).filter((w) => w && !NOISE.has(w));
/** How much of this title the utterance covers. 1 = every meaningful word; fuzzy prefixes count partly, because speech rarely lands every syllable. */
function titleScore(heard: string[], title: string): number {
  const titleWords = words(title);
  if (!titleWords.length) return 0;
  const set = new Set(heard);
  let hit = 0;
  for (const w of titleWords) {
    if (set.has(w)) hit += 1;
    else if (w.length >= 5 && heard.some((u) => u.startsWith(w.slice(0, Math.ceil(w.length * 0.6))))) hit += 0.7;
  }
  return hit / titleWords.length;
}

type Intent =
  | { kind: 'play-book'; docId: string; docTitle: string; confident: boolean }
  | { kind: 'open-book'; docId: string; docTitle: string; confident: boolean }
  | { kind: 'resume'; docId: string; docTitle: string; confident: boolean }
  | { kind: 'play-well'; wellId: string; wellName: string; confident: boolean }
  | { kind: 'play-queue'; confident: boolean }
  | { kind: 'research'; topic: string; confident: boolean }
  | { kind: 'ask-library'; question: string; confident: boolean }
  | { kind: 'ask-book'; docId: string; docTitle: string; question: string; confident: boolean }
  | { kind: 'unclear'; text: string };

export interface VoiceDoc { id: string; title: string; author?: string; lastPlayedAt?: number }
export interface VoiceWell { id: string; name: string }

const strip = (t: string) => t.toLowerCase().replace(/[’]/g, "'").replace(/\s+/g, ' ')
  .replace(/^(hey |ok |okay )?(earshelf|ear shelf|wells)[,!. ]*/i, '')
  .replace(/^please\s+/i, '').trim();

const PLAY = /^(play|listen to|listen|resume|continue( (listening|reading))?|start( (listening|reading))?|hear)\b/;
const OPEN = /^(open|find|show( me)?|surface|look for|go to|pull up|where is|wheres)\b/;
const RESEARCH = /^(research|look up|investigate|study|start (a )?research( (on|about))?|research the web for|explain|teach me|help me understand|tell me about)\b/;
const QUEUE = /\b(my |the )?(queue|playlist)\b/;
const QUESTION = /^(what|which|who|when|where|why|how|is|are|do|does|did|can|could|should|tell)\b|\?$|\bwhat\b.*\babout\b/;

/**
 * Turns one spoken (or typed) sentence into a library action. Books win over wells when both match;
 * a question that names a book is asked of that book, a question without one is asked of the whole library.
 */
export function interpret(text: string, docs: VoiceDoc[], wells: VoiceWell[]): Intent {
  const t = strip(text);
  if (!t) return { kind: 'unclear', text };
  const heard = words(t);
  if (!heard.length) return { kind: 'unclear', text };

  // "play my queue" / "play my playlist" / "what's next"
  if (QUEUE.test(t) && (PLAY.test(t) || /^(what|whats|next)\b/.test(t))) return { kind: 'play-queue', confident: true };

  // research and explain-a-subject verbs: hand the rest of the sentence to the research workspace
  const research = t.match(RESEARCH);
  if (research) {
    const topic = t.slice(research[0].length).replace(/^( the web| web)?( for| about| on)?\s*/i, '').replace(/[.?!]+$/, '').trim();
    if (topic) return { kind: 'research', topic, confident: true };
  }

  // ask-the-library phrasings: "ask my library about X", "what did I save about X", "find me something about X"
  const ask = t.match(/^(ask (my |the )?(library|earshelf|shelf)( about)?|what do (i|you) have( about| on)?|what did i save( about| on)?|find me something( about| on)?)\b/);
  if (ask) {
    const question = t.slice(ask[0].length).replace(/^\s*/, '').replace(/[.?!]+$/, '').trim();
    if (question) return { kind: 'ask-library', question, confident: true };
  }

  // the best-matching book and the best-matching well in what was said (books win ties)
  const byDoc = docs.map((d) => ({ doc: d, score: titleScore(heard, `${d.title} ${d.author ?? ''}`) })).sort((a, b) => b.score - a.score);
  const byWell = wells.map((w) => ({ well: w, score: titleScore(heard, w.name) })).sort((a, b) => b.score - a.score);
  const bestDoc = byDoc[0] && byDoc[0].score >= 0.66 ? byDoc[0] : undefined;
  const bestWell = byWell[0] && byWell[0].score >= 0.8 && (!bestDoc || byWell[0].score > bestDoc.score + 0.15) ? byWell[0] : undefined;

  const isQuestion = QUESTION.test(t);
  if (isQuestion) {
    if (bestDoc) return { kind: 'ask-book', docId: bestDoc.doc.id, docTitle: bestDoc.doc.title, question: text.trim(), confident: bestDoc.score >= 0.75 };
    return { kind: 'ask-library', question: text.trim(), confident: true };
  }
  if (bestWell && PLAY.test(t)) return { kind: 'play-well', wellId: bestWell.well.id, wellName: bestWell.well.name, confident: bestWell.score >= 0.85 };
  if (bestDoc) {
    if (PLAY.test(t)) return { kind: 'play-book', docId: bestDoc.doc.id, docTitle: bestDoc.doc.title, confident: bestDoc.score >= 0.75 };
    return { kind: 'open-book', docId: bestDoc.doc.id, docTitle: bestDoc.doc.title, confident: bestDoc.score >= 0.8 };
  }
  if (PLAY.test(t)) {
    // a bare "play" / "keep listening": the book they were last with
    const last = [...docs].sort((a, b) => (b.lastPlayedAt ?? 0) - (a.lastPlayedAt ?? 0))[0];
    if (last) return { kind: 'resume', docId: last.id, docTitle: last.title, confident: true };
  }
  if (OPEN.test(t) || heard.length >= 2) {
    // a request with no book in it becomes a library question — "find something on stoicism"
    return { kind: 'ask-library', question: text.trim(), confident: true };
  }
  return { kind: 'unclear', text };
}

/* ---------- asking one book, inside the sheet ---------- */

interface DocAnswer { found: boolean; answer: string; citations: Array<{ passage: string; sectionId: string; sectionTitle: string; blockId: string; snippet: string }> }

function AskBookResult({ docId, docTitle, question, onOpenBook }: { docId: string; docTitle: string; question: string; onOpenBook: (docId: string, blockId?: string) => void }) {
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [answer, setAnswer] = useState<DocAnswer | null>(null);
  const [speaking, setSpeaking] = useState(false);
  useEffect(() => {
    let live = true;
    setBusy(true); setError(null); setAnswer(null);
    void (async () => {
      try {
        await ensureDocumentSynced(docId);
        const r = await apiPost<DocAnswer>('/v1/ai/ask', { documentId: docId, question });
        if (live) setAnswer(r);
      } catch (e) { if (live) setError(e instanceof Error ? e.message : 'Could not answer from that document.'); }
      finally { if (live) setBusy(false); }
    })();
    return () => { live = false; };
  }, [docId, question]);
  const speak = (text: string) => {
    if (speaking) { speechSynthesis.cancel(); setSpeaking(false); return; }
    player.pause();
    const u = new SpeechSynthesisUtterance(text);
    u.rate = player.getSnapshot().rate;
    u.onend = () => setSpeaking(false);
    u.onerror = () => setSpeaking(false);
    setSpeaking(true);
    speechSynthesis.speak(u);
  };
  return (
    <div className="voice-ask stack">
      <p className="eyebrow">From “{docTitle}”</p>
      <p className="voice-question reading">{question}</p>
      {busy && <p className="hint" role="status">Reading that document…</p>}
      {error && <p role="alert" className="error-text">{error}</p>}
      {answer && (
        <>
          <p className={`reading ${answer.found ? '' : 'muted'}`}>{answer.answer}</p>
          {answer.citations.length > 0 && (
            <ul className="results grouped">
              {answer.citations.map((c) => <li key={c.blockId + c.passage.slice(0, 10)}><button type="button" className="link-btn snippet" onClick={() => onOpenBook(docId, c.blockId)}><strong>{c.sectionTitle}.</strong> {c.snippet}…</button></li>)}
            </ul>
          )}
          <div className="row-end">
            <button type="button" className="chip" onClick={() => speak(answer.answer)}>{speaking ? <Square size={16} /> : <Volume2 size={16} />} {speaking ? 'Stop' : 'Listen'}</button>
            <button type="button" className="chip" onClick={() => onOpenBook(docId)}><BookOpen size={16} /> Read it</button>
          </div>
          <p className="hint">AI can make mistakes. Open the passages above to check.</p>
        </>
      )}
    </div>
  );
}

/* ---------- the sheet ---------- */

export interface VoiceActions {
  onOpenBook: (docId: string, blockId?: string) => void;
  onPlayBook: (docId: string) => void;
  onPlayQueue: () => void;
  onPlayWell: (wellId: string) => void;
  onResearch: (topic: string) => void;
  /** Open Search with the question already asked: 'ask' answers from the whole library, 'words' searches text. */
  onSearch: (query: string, mode: 'words' | 'meaning' | 'ask') => void;
}

/**
 * Speak to your library. One mic tap opens the sheet and starts listening; a clear request runs at once
 * (play a book, play a well or the queue, open a book, start research, ask a question), and anything
 * less certain shows what was heard as tappable choices. Where the microphone is not available the
 * same commands can be typed.
 */
export function VoiceCommandSheet({ onClose, actions }: { onClose: () => void; actions: VoiceActions }) {
  const docs = useLiveQuery(() => db.docs.filter((doc) => !doc.ephemeral).toArray(), [], []);
  const wells = useLiveQuery(() => db.wells.toArray(), [], []);
  const [heard, setHeard] = useState('');
  const [intent, setIntent] = useState<Intent | null>(null);
  const [typed, setTyped] = useState('');

  const runIntent = (value: Intent) => {
    switch (value.kind) {
      case 'play-book': case 'resume': actions.onPlayBook(value.docId); return;
      case 'open-book': actions.onOpenBook(value.docId); return;
      case 'play-well': actions.onPlayWell(value.wellId); return;
      case 'play-queue': actions.onPlayQueue(); return;
      case 'research': actions.onResearch(value.topic); return;
      case 'ask-library': actions.onSearch(value.question, 'ask'); return;
      case 'ask-book': setIntent(value); return; // the answer is shown here, in the sheet
      default: return;
    }
  };

  const handleText = (text: string) => {
    if (!text.trim()) return;
    setHeard(text);
    const docsForMatch = (docs ?? []).map((d) => ({ id: d.id, title: d.title, author: d.author, lastPlayedAt: d.lastPlayedAt ?? 0 }));
    const value = interpret(text, docsForMatch, (wells ?? []).map((w) => ({ id: w.id, name: w.name })));
    setIntent(value);
    if (value.kind !== 'unclear' && value.kind !== 'ask-book' && value.confident) runIntent(value); // a clear request runs at once
  };

  const dictation = useDictation(handleText);
  // The sheet opens from a tap on the mic, so listening can start straight away.
  useEffect(() => { dictation.start(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const stopAll = () => { dictation.stop(); speechSynthesis.cancel(); onClose(); };
  // Ask-a-book stays in the sheet with its answer. Everything else already ran (or waits for a choice below).
  const askBook = intent?.kind === 'ask-book' ? intent : null;

  return (
    <Sheet onClose={stopAll} label={askBook ? 'Ask a book by voice' : 'Speak to your library'}>
      <header className="sheet-head"><h2>{askBook ? 'Ask a book' : 'Speak to your library'}</h2><button className="icon-btn" onClick={stopAll} aria-label="Close"><Square size={22} /></button></header>

      {askBook ? (
        <>
          <AskBookResult docId={askBook.docId} docTitle={askBook.docTitle} question={askBook.question} onOpenBook={(docId, blockId) => { stopAll(); actions.onOpenBook(docId, blockId); }} />
          <p className="hint">Answered only from that document. Ask again to question your whole library.</p>
        </>
      ) : (
        <>
          <div className="voice-stage" aria-live="polite">
            <button
              type="button"
              className={dictation.listening ? 'voice-mic listening' : 'voice-mic'}
              onClick={dictation.listening ? dictation.stop : dictation.start}
              aria-label={dictation.listening ? 'Stop listening' : 'Start listening'}
              aria-pressed={dictation.listening}
            >
              {dictation.listening ? <AudioLines size={30} /> : <Mic size={30} />}
            </button>
            <p className="voice-state">{dictation.listening ? 'Listening…' : heard ? 'Heard' : 'Tap and say something like:'}</p>
            {(dictation.interim || heard) && <p className="voice-heard reading">{dictation.interim || heard}</p>}
            {!dictation.interim && !heard && (
              <p className="voice-hint">
                “Play <em>Meditations</em>” · “Play my To listen well” · “Find my notes on sleep” ·
                “Research climate adaptation” · “What did I save about memory?”
              </p>
            )}
            {dictation.error && <p role="alert" className="error-text">{dictation.error}</p>}
          </div>

          {intent?.kind === 'unclear' && heard && (
            <div className="voice-choices stack">
              <p className="hint">No book matched “{heard}”. Tap what you meant, or say it again.</p>
              <ul className="list-rows">
                <li className="list-row"><button className="list-open" onClick={() => { stopAll(); actions.onSearch(heard, 'words'); }}><SearchIcon size={20} /><span className="list-text"><span className="list-title">Search your library</span><span className="list-sub">For “{heard}”</span></span></button></li>
                <li className="list-row"><button className="list-open" onClick={() => { stopAll(); actions.onSearch(heard, 'ask'); }}><Library size={20} /><span className="list-text"><span className="list-title">Ask your library</span><span className="list-sub">Answer from everything you saved</span></span></button></li>
                <li className="list-row"><button className="list-open" onClick={() => { stopAll(); actions.onResearch(heard); }}><Compass size={20} /><span className="list-text"><span className="list-title">Research it</span><span className="list-sub">Start a web research project</span></span></button></li>
              </ul>
            </div>
          )}

          <form className="voice-type" onSubmit={(e) => { e.preventDefault(); dictation.stop(); handleText(typed); }}>
            <input className="text-input" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={dictation.supported ? '…or type your request' : 'Type your request, for example: play Meditations'} aria-label="Your request" maxLength={200} />
            <button className="btn primary" type="submit" disabled={!typed.trim()}><Sparkles size={16} /> Go</button>
          </form>
          <p className="hint">Speech recognition is handled by your browser’s voice service and needs a connection; everything else runs on your library as usual.</p>
        </>
      )}
    </Sheet>
  );
}

/* ---------- a small mic for any text field: say it instead of typing it ---------- */

export function MicInput({ onText, label = 'Speak instead of typing' }: { onText: (text: string) => void; label?: string }) {
  const d = useDictation(onText);
  return (
    <button type="button" className={d.listening ? 'icon-btn mic-live' : 'icon-btn'} onClick={d.listening ? d.stop : d.start} aria-label={d.listening ? 'Stop listening' : label} aria-pressed={d.listening} title={label}>
      {d.listening ? <AudioLines size={18} /> : <Mic size={18} />}
    </button>
  );
}
