import { useState } from 'react';
import { callPlugin, isNativeShell } from './capacitor';
import { authPersistenceStatus } from './nativeAuth';

/**
 * Spike diagnostics (shell only, device-test D4/D6): secure-store roundtrip
 * and the en-NG SpeechRecognizer probe. The mic permission is requested here
 * and nowhere else. Renders nothing on the plain web build.
 */
export function NativeDiagnostics() {
  const [result, setResult] = useState<string>('');
  if (!isNativeShell()) return null;

  const secureRoundtrip = async () => {
    const stamp = `probe-${Date.now()}`;
    await callPlugin('FinishoraNative', 'secureSet', { key: 'diagnostics-probe', value: stamp });
    const read = await callPlugin<{ value?: string }>('FinishoraNative', 'secureGet', { key: 'diagnostics-probe' });
    await callPlugin('FinishoraNative', 'secureDelete', { key: 'diagnostics-probe' });
    const after = await callPlugin<{ value?: string }>('FinishoraNative', 'secureGet', { key: 'diagnostics-probe' });
    setResult(read?.value === stamp && !after?.value
      ? 'Secure store roundtrip OK (write/read/clear, Keystore-backed).'
      : 'Secure store roundtrip FAILED — see logcat.');
  };

  const speechProbe = async () => {
    const probe = await callPlugin<Record<string, unknown>>('FinishoraNative', 'speechProbe');
    setResult(`Speech probe: ${JSON.stringify(probe ?? {})}`);
  };

  const ttsVoices = async () => {
    const r = await callPlugin<{ voices?: string }>('FinishoraAudio', 'describeVoices');
    setResult(`Narration TTS: ${r?.voices ?? 'no response'} (tap again if tts-not-ready)`);
  };

  const authStatus = () => {
    const st = authPersistenceStatus();
    setResult(st.degraded
      ? `Auth persistence DEGRADED (D8 FAIL): secure-store write failed (${st.error}); session will not survive force-stop.`
      : 'Auth persistence OK: secure-store writes healthy.');
  };

  const requestMic = async () => {
    const r = await callPlugin<Record<string, unknown>>('FinishoraNative', 'requestMicPermission');
    setResult(`Mic permission: ${JSON.stringify(r ?? {})} — run the speech probe again after answering.`);
  };

  return (
    <div className="card stack">
      <h2 className="sub">Finishora shell diagnostics</h2>
      <p className="hint">Spike checks for this Android build. Nothing here records audio or leaves the device.</p>
      <div className="up-actions">
        <button type="button" className="btn" onClick={() => void secureRoundtrip()}>Secure-store roundtrip</button>
        <button type="button" className="btn" onClick={() => void speechProbe()}>Speech probe (en-NG)</button>
        <button type="button" className="btn" onClick={() => void ttsVoices()}>Narration TTS voices</button>
        <button type="button" className="btn" onClick={authStatus}>Auth persistence (D8)</button>
        <button type="button" className="btn" onClick={() => void requestMic()}>Request mic permission</button>
      </div>
      {result && <p className="hint" role="status">{result}</p>}
    </div>
  );
}
