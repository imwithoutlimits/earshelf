import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  FolderOpen,
  Globe,
  KeyRound,
  Mic,
  RefreshCw,
  Share2,
  Smartphone,
  XCircle,
} from 'lucide-react';
import { SettingsSection } from '@wells/ui';
import { isNativePlatform, nativePlatformName } from '../native/capacitor';
import { nativeImport, nativeSecureStore, nativeShell, nativeSpeech, nativeTabs } from '../native/finishoraNative';
import type { NativeShellInfo } from '../native/finishoraNative';

/**
 * Spike-only diagnostics panel for the Finishora shell (never rendered on the web):
 * one card that exercises every FinishoraNative capability and prints what the device
 * answers, so go/no-go evidence can be captured on real hardware (DEVICE-TEST-PLAN).
 * Nothing here talks to the server, and the only thing stored is the probe roundtrip
 * key, which the roundtrip itself removes again.
 */

type Probe = { status: 'idle' | 'running' | 'ok' | 'fail'; detail: string };
const IDLE: Probe = { status: 'idle', detail: '' };

function ProbeLine({ probe }: { probe: Probe }) {
  if (probe.status === 'idle') return null;
  return (
    <p className={probe.status === 'fail' ? 'error-text' : 'hint'} role="status">
      {probe.status === 'ok' ? <CheckCircle2 size={14} aria-hidden="true" /> : probe.status === 'fail' ? <XCircle size={14} aria-hidden="true" /> : null}{' '}
      {probe.detail}
    </p>
  );
}

export function NativeDiagnostics() {
  const [info, setInfo] = useState<NativeShellInfo | null>(null);
  const [store, setStore] = useState<Probe>(IDLE);
  const [tabs, setTabs] = useState<Probe>(IDLE);
  const [pick, setPick] = useState<Probe>(IDLE);
  const [share, setShare] = useState<Probe>(IDLE);
  const [speech, setSpeech] = useState<Probe>(IDLE);
  const [mic, setMic] = useState<Probe>(IDLE);

  useEffect(() => { void nativeShell.info().then(setInfo).catch(() => setInfo(null)); }, []);

  const run = async (set: (p: Probe) => void, label: string, fn: () => Promise<string>) => {
    set({ status: 'running', detail: label });
    const started = Date.now();
    try {
      const detail = await fn();
      set({ status: 'ok', detail: `${detail} · ${Date.now() - started} ms` });
    } catch (e) {
      set({ status: 'fail', detail: e instanceof Error ? e.message : String(e) });
    }
  };

  const runStore = () => void run(setStore, 'Writing, reading back, removing…', async () => {
    const key = `spike-probe-${Date.now()}`;
    const secret = `secret-${Math.random().toString(36).slice(2)}`;
    await nativeSecureStore.set(key, secret);
    if ((await nativeSecureStore.get(key)) !== secret) throw new Error('The value did not read back unchanged.');
    const keys = await nativeSecureStore.keys();
    if (!keys.includes(key)) throw new Error('The key was missing from the key list.');
    await nativeSecureStore.remove(key);
    if ((await nativeSecureStore.get(key)) !== null) throw new Error('The removed value was still readable.');
    return `AES-GCM roundtrip kept the secret (${keys.length - 1} other key(s) untouched)`;
  });

  const runTabs = () => void run(setTabs, 'Opening a Custom Tab…', async () => {
    const r = await nativeTabs.openUrl('https://capacitorjs.com/docs');
    if (!r.opened) throw new Error('The shell did not open a tab.');
    return `Custom Tab launched for ${r.url} — check it, then come back`;
  });

  const runPick = () => void run(setPick, 'Opening the system file browser…', async () => {
    const r = await nativeImport.pick(false);
    if (!r.picked || !r.files.length) return 'Nothing picked (cancelled).';
    const f = r.files[0];
    return `Picked ${f.name} · ${f.mime} · ${(f.dataB64.length * 0.75 / 1024).toFixed(1)} KB copy handed to the app`;
  });

  const runShare = () => void run(setShare, 'Asking the shell for a pending share…', async () => {
    const pending = await nativeImport.pendingShare();
    if (!pending) return 'No share is waiting. Share something into Finishora to see it here.';
    if (pending.kind === 'files') return `${pending.files.length} staged file(s): ${pending.files.map((f) => `${f.name} (${f.bytes} B)`).join(', ')}`;
    if (pending.kind === 'url') return `URL share: ${pending.url}`;
    return `Text share${pending.title ? ` “${pending.title}”` : ''}: ${pending.text.slice(0, 80)}${pending.text.length > 80 ? '…' : ''}`;
  });

  const runSpeech = () => void run(setSpeech, 'Starting the device TTS engine…', async () => {
    const r = await nativeSpeech.probe();
    if (r.probeError) throw new Error(r.probeError);
    if (r.ttsTimeout) throw new Error('The device TTS engine never answered.');
    if (r.ttsError) throw new Error(r.ttsError);
    const t = r.tts;
    if (!t) throw new Error('No TTS report came back.');
    const top = t.voices.slice(0, 5).map((v) => `${v.name} (${v.locale})`).join(', ');
    return `Engine ${t.engine ?? '?'} · init ${t.initStatus} · ${t.voiceCount} voice(s)${top ? ` — e.g. ${top}` : ''} · recognizer ${r.recognizerAvailable ? 'available' : 'missing'} · mic ${r.micPermission}`;
  });

  const runMic = () => void run(setMic, 'Asking Android for the microphone…', async () => {
    const granted = await nativeSpeech.requestMic();
    return granted ? 'Microphone granted (probe only; the spike never records).' : 'Microphone denied.';
  });

  if (!isNativePlatform()) return null;

  return (
    <SettingsSection title="Finishora shell diagnostics" description="Spike-only probes of the native kit. Nothing here touches production.">
      <div className="card stack">
        <p className="hint"><Smartphone size={14} aria-hidden="true" /> {info ? `${info.appId} v${info.appVersion} · Android API ${info.sdkInt} · ${info.device} · platform ${nativePlatformName()}` : 'Reading shell info…'}</p>
        <div className="stack">
          <button type="button" className="settings-pill-btn wells-pressable" onClick={runStore}><KeyRound size={16} /> Secure store roundtrip</button>
          <ProbeLine probe={store} />
        </div>
        <div className="stack">
          <button type="button" className="settings-pill-btn wells-pressable" onClick={runTabs}><Globe size={16} /> Custom Tabs test</button>
          <ProbeLine probe={tabs} />
        </div>
        <div className="stack">
          <button type="button" className="settings-pill-btn wells-pressable" onClick={runPick}><FolderOpen size={16} /> SAF pick test</button>
          <ProbeLine probe={pick} />
        </div>
        <div className="stack">
          <button type="button" className="settings-pill-btn wells-pressable" onClick={runShare}><Share2 size={16} /> Check pending share</button>
          <ProbeLine probe={share} />
        </div>
        <div className="stack">
          <button type="button" className="settings-pill-btn wells-pressable" onClick={runSpeech}><RefreshCw size={16} /> Probe device speech</button>
          <ProbeLine probe={speech} />
        </div>
        <div className="stack">
          <button type="button" className="settings-pill-btn wells-pressable" onClick={runMic}><Mic size={16} /> Ask for microphone</button>
          <ProbeLine probe={mic} />
        </div>
        <button type="button" className="settings-pill-btn wells-pressable" onClick={() => { void nativeImport.clearShared().catch(() => { }); setShare(IDLE); }}>Clear staged shares</button>
      </div>
    </SettingsSection>
  );
}
