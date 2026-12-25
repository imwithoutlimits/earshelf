import { useEffect, useRef, useState } from 'react';
import { AudioLines, Mic, MicOff, Send, Volume2, X } from 'lucide-react';
import { getSetting } from '../db';
import { earshelfApi } from '../api';

type Message = { role: 'user' | 'assistant'; text: string };
type RecognitionResult = { results: ArrayLike<ArrayLike<{ transcript: string; confidence?: number }>> };
type Recognition = {
  lang: string; continuous: boolean; interimResults: boolean; maxAlternatives: number;
  onresult: ((event: RecognitionResult) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start(): void; stop(): void;
};
type RecognitionConstructor = new () => Recognition;
declare global { interface Window { SpeechRecognition?: RecognitionConstructor; webkitSpeechRecognition?: RecognitionConstructor } }

export function VoiceAssistant({ onCommand, onClose }: { onCommand: (text: string, history: Message[]) => Promise<string>; onClose: () => void }) {
  const [messages, setMessages] = useState<Message[]>([{ role: 'assistant', text: 'Hello. You can ask about your library, find a book, start listening, manage your listening queue, or begin research.' }]);
  const [draft, setDraft] = useState('');
  const [listening, setListening] = useState(false);
  const [busy, setBusy] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [error, setError] = useState('');
  const [language, setLanguage] = useState('en-NG');
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const recognition = useRef<Recognition | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [messages, busy]);
  useEffect(() => () => { recognition.current?.stop(); if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel(); audioRef.current?.pause(); }, []);

  const speak = async (text: string) => {
    if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
    audioRef.current?.pause();
    setSpeaking(true);
    try {
      const provider = await getSetting<string>('ttsProvider', '');
      const voice = await getSetting<string>('ttsVoice', '');
      // Reuse the natural voice already selected in EarShelf settings when configured.
      if (provider && voice && text.length <= 280) {
        const blob = await earshelfApi.narrateText({ text, provider, voice });
        const url = URL.createObjectURL(blob);
        const audio = new Audio(url);
        audioRef.current = audio;
        await new Promise<void>((resolve, reject) => {
          audio.onended = () => resolve();
          audio.onerror = () => reject(new Error('Natural voice playback failed.'));
          void audio.play().catch(reject);
        });
        URL.revokeObjectURL(url);
        setSpeaking(false);
        return;
      }
    } catch { /* Use the phone's voice if the natural voice service is unavailable. */ }
    if (typeof speechSynthesis === 'undefined') { setSpeaking(false); return; }
    const utterance = new SpeechSynthesisUtterance(text);
    const voices = speechSynthesis.getVoices();
    const preferred = voices.find((v) => v.lang.toLowerCase() === 'en-ng') ?? voices.find((v) => v.lang.toLowerCase().startsWith('en-gb')) ?? voices.find((v) => v.lang.toLowerCase().startsWith('en-us'));
    if (preferred) utterance.voice = preferred;
    utterance.rate = 0.96;
    utterance.pitch = 1;
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    speechSynthesis.speak(utterance);
  };

  const submit = async (value = draft) => {
    const text = value.trim();
    if (!text || busy) return;
    setDraft(''); setError('');
    setMessages((items) => [...items, { role: 'user', text }]);
    setBusy(true);
    try {
      const answer = await onCommand(text, messages.slice(-8));
      setMessages((items) => [...items, { role: 'assistant', text: answer }]);
      speak(answer);
    } catch (e) {
      const message = e instanceof Error ? e.message : 'I could not complete that request. Please try again.';
      setError(message);
      setMessages((items) => [...items, { role: 'assistant', text: message }]);
      speak(message);
    } finally { setBusy(false); }
  };

  const toggleMic = () => {
    if (listening) { recognition.current?.stop(); setListening(false); return; }
    const Constructor = window.SpeechRecognition ?? window.webkitSpeechRecognition;
    if (!Constructor) { setError('Voice input is not supported by this browser. You can type below, or try Chrome on Android.'); return; }
    const instance = new Constructor();
    recognition.current = instance;
    instance.lang = language;
    instance.maxAlternatives = 5;
    instance.continuous = false;
    instance.interimResults = false;
    instance.onresult = (event) => {
      const transcript = Array.from(event.results).map((result) => Array.from(result).sort((a, b) => (b.confidence ?? 0) - (a.confidence ?? 0))[0]?.transcript ?? '').join(' ').trim();
      setListening(false);
      if (transcript) void submit(transcript);
    };
    instance.onerror = (event) => { setListening(false); setError(event.error === 'not-allowed' ? 'Microphone permission was denied. Allow microphone access in your browser settings.' : 'I could not hear that clearly. Please try again.'); };
    instance.onend = () => setListening(false);
    try { instance.start(); setListening(true); setError(''); }
    catch { setListening(false); setError('The microphone could not start. Please try again.'); }
  };

  return <div className="voice-assistant-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="voice-assistant" role="dialog" aria-modal="true" aria-labelledby="voice-assistant-title">
      <header className="voice-assistant-head"><div><span className="voice-assistant-kicker"><AudioLines size={14} /> EARSHELF VOICE</span><h2 id="voice-assistant-title">Talk to your library</h2></div><button className="icon-btn" onClick={onClose} aria-label="Close voice assistant"><X size={21} /></button></header>
      <div className="voice-assistant-messages" aria-live="polite">
        {messages.map((message, index) => <div key={index} className={`voice-message ${message.role}`}><span>{message.role === 'user' ? 'You' : 'Finishora'}</span><p>{message.text}</p>{message.role === 'assistant' && <button className="voice-replay" onClick={() => speak(message.text)} aria-label="Read answer aloud"><Volume2 size={15} /></button>}</div>)}
        {busy && <p className="voice-assistant-thinking">Thinking…</p>}
        <div ref={endRef} />
      </div>
      {error && <p className="voice-assistant-error" role="alert">{error}</p>}
      <div className="voice-assistant-controls">
        <button type="button" className={listening ? 'voice-mic listening' : 'voice-mic'} onClick={toggleMic} aria-label={listening ? 'Stop listening' : 'Speak to Finishora'} aria-pressed={listening}>{listening ? <MicOff size={23} /> : <Mic size={23} />}<span>{listening ? 'Listening…' : 'Tap and speak'}</span></button>
        <form className="voice-assistant-input" onSubmit={(event) => { event.preventDefault(); void submit(); }}><input value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Or type a request…" aria-label="Type a request" /><button className="icon-btn primary" disabled={busy || !draft.trim()} aria-label="Send request"><Send size={18} /></button></form>
      </div>
      {speaking && <p className="voice-assistant-speaking">Speaking your answer… <button className="link-btn inline" onClick={() => { speechSynthesis.cancel(); audioRef.current?.pause(); setSpeaking(false); }}>Stop</button></p>}
    </section>
  </div>;
}
