import { useState } from 'react';
import { callPlugin, isNativeShell } from './capacitor';
import { authPersistenceStatus } from './nativeAuth';

/**
 * Spike diagnostics (shell only, device-test D4/D6): secure-store roundtrip,
 * the device-voice probe and the media-card permission. Renders nothing on
 * the plain web build. Nothing here leaves the device.
 */
export function NativeDiagnostics() {
  const [result, setResult] = useState('');
  if (!isNativeShell()) return null;

  const secureRoundtrip = async () => {
    const stamp = `probe-${Date.now()}`;
    await callPlugin('WellGemsNative', 'secureSet', { key: 'diagnostics-probe', value: stamp });
    const read = await callPlugin<{ value?: string }>('WellGemsNative', 'secureGet', { key: 'diagnostics-probe' });
    await callPlugin('WellGemsNative', 'secureDelete', { key: 'diagnostics-probe' });
    const after = await callPlugin<{ value?: string }>('WellGemsNative', 'secureGet', { key: 'diagnostics-probe' });
    setResult(read?.value === stamp && !after?.value
      ? 'Secure store roundtrip OK (write/read/clear, Keystore-backed).'
      : 'Secure store roundtrip FAILED — see logcat.');
  };

  const deviceVoice = async () => {
    const r = await callPlugin<{ voices?: string }>('WellGemsAudio', 'describeVoices');
    setResult(`Device voice: ${r?.voices ?? 'no response'} (tap again if tts-not-ready)`);
  };

  const sessionState = async () => {
    const r = await callPlugin<{ running?: boolean }>('WellGemsAudio', 'getState');
    setResult(`Media session service: ${r?.running ? 'running' : 'not started (starts at the first play)'}`);
  };

  const authStatus = () => {
    const st = authPersistenceStatus();
    setResult(st.degraded
      ? `Auth persistence DEGRADED (D8 FAIL): secure-store write failed (${st.error}); session will not survive force-stop.`
      : 'Auth persistence OK: secure-store writes healthy.');
  };

  const notification = async () => {
    const r = await callPlugin<{ granted?: boolean; required?: boolean }>('WellGemsNative', 'notificationPermission');
    setResult(`Media-card notification permission: ${JSON.stringify(r ?? {})}`);
  };

  return (
    <div className="stack">
      <h2 className="sub">WellGems shell diagnostics</h2>
      <p className="up-note sm">Spike checks for this Android build. Nothing here leaves the device.</p>
      <div className="up-actions">
        <button type="button" className="btn" onClick={() => void secureRoundtrip()}>Secure-store roundtrip</button>
        <button type="button" className="btn" onClick={() => void deviceVoice()}>Device voice</button>
        <button type="button" className="btn" onClick={() => void sessionState()}>Media session</button>
        <button type="button" className="btn" onClick={authStatus}>Auth persistence (D8)</button>
        <button type="button" className="btn" onClick={() => void notification()}>Notification permission</button>
      </div>
      {result && <p className="up-note sm" role="status">{result}</p>}
    </div>
  );
}
