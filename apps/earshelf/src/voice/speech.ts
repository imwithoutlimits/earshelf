import { useCallback, useEffect, useRef, useState } from 'react';

/* Minimal typings for the Web Speech API (it is prefixed in Safari). */
interface SpeechRecognitionAlternativeLike { transcript: string; confidence: number }
interface SpeechRecognitionResultLike { isFinal: boolean; length: number; [index: number]: SpeechRecognitionAlternativeLike }
interface SpeechRecognitionResultListLike { length: number; [index: number]: SpeechRecognitionResultLike }
interface SpeechRecognitionEventLike { resultIndex: number; results: SpeechRecognitionResultListLike }
interface SpeechRecognitionErrorEventLike { error: string; message?: string }
interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
}
type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function recognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as Window & { SpeechRecognition?: SpeechRecognitionCtor; webkitSpeechRecognition?: SpeechRecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export const speechSupported = (): boolean => recognitionCtor() !== null;

export type MicState = 'idle' | 'listening' | 'stopping';

/**
 * Listens to one utterance with the device's speech recognition. Interim words arrive as they are
 * heard so the sheet can show them live; the final transcript is what the intent parser reads.
 */
export function useSpeechInput(lang = 'en-US') {
  const [state, setState] = useState<MicState>('idle');
  const [interim, setInterim] = useState('');
  const [finalText, setFinalText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<SpeechRecognitionLike | null>(null);

  useEffect(() => () => ref.current?.abort(), []);

  const listen = useCallback(() => {
    const Ctor = recognitionCtor();
    if (!Ctor) { setError('Voice input needs Chrome, Edge or Safari.'); return; }
    ref.current?.abort();
    const rec = new Ctor();
    ref.current = rec;
    rec.lang = lang;
    rec.continuous = false;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    setInterim('');
    setFinalText('');
    setError(null);
    rec.onresult = (event) => {
      let live = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const text = result[0]?.transcript ?? '';
        if (result.isFinal) setFinalText(text.trim());
        else live += text;
      }
      setInterim(live.trim());
    };
    rec.onerror = (event) => {
      if (event.error === 'aborted') return;
      setError(event.error === 'not-allowed' || event.error === 'service-not-allowed'
        ? 'The microphone is not allowed for earshelf. Allow it in the browser bar, then try again.'
        : event.error === 'no-speech'
          ? 'Nothing was heard. Tap the microphone and speak again.'
          : `Listening stopped (${event.error}).`);
      setState('idle');
    };
    rec.onend = () => {
      // The final result arrives just before end; the state settles here whichever way it went.
      setState('idle');
    };
    try { rec.start(); setState('listening'); }
    catch { setError('The microphone is already in use.'); setState('idle'); }
  }, [lang]);

  const stop = useCallback(() => {
    setState('stopping');
    try { ref.current?.stop(); } catch { /* already closed */ }
  }, []);

  const reset = useCallback(() => { setInterim(''); setFinalText(''); setError(null); setState('idle'); }, []);

  return { state, interim, finalText, error, listen, stop, reset };
}
