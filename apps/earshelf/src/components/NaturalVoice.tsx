import { useEffect, useRef, useState } from 'react';
import { Download, FileAudio, Play, Trash2 } from 'lucide-react';
import { hasFeature } from '@wells/billing/src/plans.ts';
import { apiDownload, ApiError } from '../api';
import { useUser } from '../auth';
import { UpgradeNote } from './UpgradeNote';
import { addToPodcast } from './PodcastCard';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db';
import { usePlan, usePlayer, useSetting } from '../hooks';
import { downloadDocumentAudio, downloadStats, exportStatus, removeDownloads, startAudioExport, useCapabilities, useVoiceSpeed, useVoices as useServerVoices, type ExportStatus } from '../serverVoice';
import { Select } from '@wells/ui';
/**
 * The natural voice settings. In You it shows everything. Inside a book (`bookOnly`) the voice itself is NOT shown again, because it is the
 * same for every book and is chosen once in You: only what belongs to this one book (offline audio, the audiobook file) is.
 */
/** What the measured voice speed means for smooth listening, in plain words. */
function VoiceSpeedNote() {
  const sp = useVoiceSpeed(); const pl = usePlayer();
  if (sp.x === null) return <p className="hint">Voice speed is measured the first time a natural voice makes audio for you.</p>;
  const rate = pl.rate; const headroom = sp.x / Math.max(0.5, rate);
  const verdict = headroom >= 3 ? 'Very smooth: the voice is far ahead of you.' : headroom >= 1.5 ? 'Smooth: the voice stays ahead of you.' : headroom >= 1 ? `Tight at ${rate}×: the app keeps a deeper cushion, but short waits can still happen. A lower speed helps.` : `Slower than you listen at ${rate}×, so waits are likely. Listen a little slower, or choose Download for offline before a long session.`;
  return <p className="hint" role="status">Your voice makes audio about {sp.x.toFixed(1)}× faster than real time. {verdict}{sp.queuedMs > 3000 ? ` The server was busy: parts waited ${Math.round(sp.queuedMs / 1000)} s for their turn.` : ''}</p>;
}

export function NaturalVoice({ docId, bookOnly = false }: { docId?: string; bookOnly?: boolean }) {
  const user = useUser();
  const plan = usePlan();
  const capabilityState = useCapabilities(!!user);
  const caps = capabilityState.data;
  // The plan is read from the device after sign-in. Until it is there it looks like Free, and the engine choice must not be reset because of that (the choice is synced to every device).
  const planKnown = useLiveQuery(() => db.settings.get('plan'), [], undefined) !== undefined;
  const [on, setOn] = useSetting('useServerVoice', false);
  const [provider, setProvider] = useSetting('ttsProvider', '');
  const [voice, setVoice] = useSetting('ttsVoice', '');
  const [voiceByProvider, setVoiceByProvider] = useSetting<Record<string, string>>('ttsVoiceByProvider', {});
  const [dialogueVoice, setDialogueVoice] = useSetting('dialogueVoice', '');
  const voices = useServerVoices(provider);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState<'preview' | 'download' | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [stats, setStats] = useState<{ chunks: number; bytes: number } | null>(null);
  const cancel = useRef({ cancelled: false });
  const audio = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    if (!caps || !caps.engines.length || !planKnown) return;
    const allowed = hasFeature(plan, 'natural_tts') ? caps.engines : caps.engines.filter((e) => e.id === 'kokoro');
    if (allowed.length && !allowed.some((e) => e.id === provider)) setProvider(allowed[0].id);
  }, [caps, plan, planKnown, provider, setProvider]);
  useEffect(() => {
    if (voices.length && !voices.some((v) => v.id === voice)) {
      const next = voices[0].id;
      setVoice(next);
      setVoiceByProvider({ ...voiceByProvider, [provider]: next });
    }
  }, [voices, voice, provider]);
  useEffect(() => { if (dialogueVoice && voices.length && !voices.some((v) => v.id === dialogueVoice)) setDialogueVoice(''); }, [voices, dialogueVoice, setDialogueVoice]);
  useEffect(() => { if (docId) void downloadStats(docId).then(setStats); }, [docId, busy]);

  if (!user) return <p className="hint">Sign in to use natural voices. They need your account and a connection to the Finishora server.</p>;
  if (capabilityState.loading) return <p className="hint" role="status">Checking for natural voices…</p>;
  if (capabilityState.error) return <p className="error-text" role="alert">Natural voices could not load: {capabilityState.error}</p>;
  if (!caps) return <p className="hint" role="status">Natural voice information is not available yet. Please try again.</p>;
  if (!caps.engines.length) return <p className="hint">The server is reachable, but no natural voice engine is running on it yet. (Owner: start your Kokoro service and set <code>TTS_KOKORO_HOSTPORT</code> on the API service to its address, for example <code>kokoro:8880</code>, then redeploy the API.)</p>;
  const full = hasFeature(plan, 'natural_tts');
  // Free plan: a daily preview of the free Kokoro voice only.
  const engines = full ? caps.engines : caps.engines.filter((e) => e.id === 'kokoro');
  const canVoice = full || engines.length > 0;
  const canOffline = hasFeature(plan, 'offline_audio');
  const fail = (e: unknown) => setMsg(e instanceof ApiError || e instanceof Error ? e.message : 'Something went wrong. Try again.');

  const preview = async () => {
    setBusy('preview'); setMsg(null);
    try {
      const blob = await apiDownload('/v1/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider, voice }),
      });
      audio.current?.pause();
      audio.current = new Audio(URL.createObjectURL(blob));
      await audio.current.play();
    } catch (e) { fail(e); } finally { setBusy(null); }
  };
  const download = async () => {
    setBusy('download'); setMsg(null); cancel.current = { cancelled: false };
    try { await downloadDocumentAudio((done, total) => setProgress({ done, total }), cancel.current); }
    catch (e) { fail(e); } finally { setBusy(null); setProgress(null); }
  };

  return (
    <div className="stack">
      {!bookOnly && <>
      {!full && <UpgradeNote>{canVoice ? 'Free plan: 20 minutes a day of the natural Kokoro voice. Plus has no daily limit.' : 'Natural voices are included with Plus.'}</UpgradeNote>}
      <label className="check-row"><input type="checkbox" checked={on && canVoice} disabled={!canVoice} onChange={(e) => setOn(e.target.checked)} /> Use a natural voice when listening</label>
      <div className="inline-form">
        <label className="field grow">Engine
          <Select value={provider} onChange={(e) => { const next = e.target.value; setProvider(next); setVoice(voiceByProvider[next] ?? ''); }}>{(engines.length ? engines : caps.engines).map((e) => <option key={e.id} value={e.id}>{e.label}</option>)}</Select>
        </label>
        <label className="field grow">Voice
          <Select value={voice} onChange={(e) => { const next = e.target.value; setVoice(next); setVoiceByProvider({ ...voiceByProvider, [provider]: next }); }}>{voices.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</Select>
        </label>
      </div>
      {!hasFeature(plan, 'multi_speaker') ? <UpgradeNote>A second voice for dialogue is included with Plus.</UpgradeNote> : (
        <label className="field">Voice for quoted speech
          <Select value={dialogueVoice} onChange={(e) => setDialogueVoice(e.target.value)} disabled={!canVoice}>
            <option value="">Same voice for everything</option>
            {voices.filter((v) => v.id !== voice).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </Select>
          <span className="hint">Anything inside quotation marks is read in this voice. Best for fiction.</span>
        </label>
      )}
      <div className="row-end">
        <button className="btn" disabled={!voice || busy !== null} onClick={() => void preview()}><Play size={16} /> {busy === 'preview' ? 'Loading…' : 'Hear a sample'}</button>
      </div>
      <VoiceSpeedNote />
      </>}
      {bookOnly && !on && <p className="hint">Turn on a natural voice in the You tab to download this book for offline listening or make an audiobook file.</p>}
      {docId && (
        <div className="stack">
          {!canOffline ? <UpgradeNote>Offline audio is included with Plus.</UpgradeNote> : progress ? (
            <div><span className="bar" aria-hidden><span style={{ width: `${(progress.done / progress.total) * 100}%` }} /></span>
              <p className="hint" role="status">Downloading part {Math.min(progress.done + 1, progress.total)} of {progress.total}…</p>
              <button className="btn" onClick={() => { cancel.current.cancelled = true; }}>Stop</button></div>
          ) : (
            <div className="row-end">
              {stats && stats.chunks > 0 && <span className="hint grow">{stats.chunks} parts saved, {(stats.bytes / 1048576).toFixed(1)} MB</span>}
              {stats && stats.chunks > 0 && <button className="btn" onClick={() => void removeDownloads(docId).then(() => setStats({ chunks: 0, bytes: 0 }))}><Trash2 size={16} /> Remove</button>}
              <button className="btn" disabled={!canVoice || !voice || busy !== null} onClick={() => void download()}><Download size={16} /> Download for offline</button>
            </div>
          )}
        </div>
      )}
      {docId && <ExportBox docId={docId} allowed={hasFeature(plan, 'audio_export')} podcast={hasFeature(plan, 'podcast_feed')} ready={canVoice && !!voice} />}
      {msg && <p role="alert" className="error-text">{msg}</p>}
    </div>
  );
}

const STATE_LABEL: Record<string, string> = { queued: 'Waiting to start', generating: 'Creating the audio', packaging: 'Adding chapters', ready: 'Ready', failed: 'Something went wrong' };

/** Turns the whole document into one audiobook file with chapters. Runs on the server, so you can leave and come back. */
function ExportBox({ docId, allowed, podcast, ready }: { docId: string; allowed: boolean; podcast: boolean; ready: boolean }) {
  const [feedNote, setFeedNote] = useState('');
  const key = `export-job:${docId}`;
  const [format, setFormat] = useState<'mp3' | 'm4b'>('mp3');
  const [job, setJob] = useState<ExportStatus | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const active = !!job && ['queued', 'generating', 'packaging'].includes(job.state);

  useEffect(() => { const id = localStorage.getItem(key); if (id) exportStatus(id).then(setJob).catch(() => localStorage.removeItem(key)); }, [key]);
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => { exportStatus(job!.id).then(setJob).catch(() => {}); }, 3000);
    return () => clearInterval(t);
  }, [active, job?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const start = async () => {
    setBusy(true); setErr(null);
    try { const id = await startAudioExport(format); localStorage.setItem(key, id); setJob({ id, state: 'queued', progress: 0, error: null, result: null }); }
    catch (e) { setErr(e instanceof ApiError || e instanceof Error ? e.message : 'Something went wrong. Try again.'); }
    finally { setBusy(false); }
  };
  const reset = () => { localStorage.removeItem(key); setJob(null); };

  return (
    <div className="stack export-box">
      <h3 className="sub left">Audiobook file</h3>
      {!allowed ? <UpgradeNote>Exporting an audio file is included with Plus (5 a month). Pro has no limit.</UpgradeNote> : (
        <>
          {!job && (
            <div className="row-end">
              <label className="field grow">Format
                <Select value={format} onChange={(e) => setFormat(e.target.value as 'mp3' | 'm4b')}>
                  <option value="mp3">MP3 (plays everywhere)</option><option value="m4b">M4B (audiobook apps, remembers your place)</option>
                </Select>
              </label>
              <button className="btn" disabled={!ready || busy} onClick={() => void start()}><FileAudio size={16} /> Create file</button>
            </div>
          )}
          {job && (
            <div className="stack">
              <p role="status"><strong>{STATE_LABEL[job.state] ?? job.state}</strong>{active && ` · ${Math.round(job.progress * 100)}%`}</p>
              {active && <span className="bar" aria-hidden><span style={{ width: `${job.progress * 100}%` }} /></span>}
              {active && <p className="hint">This can take a while for a long book. You can close this and come back.</p>}
              {job.error && <p role="alert" className="error-text">{job.error}</p>}
              {job.result && <a className="btn primary" href={job.result.url} download><Download size={16} /> Download {job.result.ext.toUpperCase()} · {(job.result.bytes / 1048576).toFixed(1)} MB · {job.result.chapters} {job.result.chapters === 1 ? 'chapter' : 'chapters'}</a>}
              {job.result && (podcast
                ? <button className="btn" onClick={() => { setFeedNote(''); addToPodcast(job.id).then(() => setFeedNote('Added to your podcast feed. Find the feed address in Settings.')).catch((e) => setFeedNote(e instanceof Error ? e.message : 'Could not add it to your feed.')); }}>Add to my podcast feed</button>
                : <UpgradeNote>A private podcast feed for your audiobooks is included with Pro.</UpgradeNote>)}
              {feedNote && <p className="hint" role="status">{feedNote}</p>}
              {!active && <button className="btn" onClick={reset}>{job.state === 'failed' ? 'Try again' : 'Make a new file'}</button>}
            </div>
          )}
        </>
      )}
      {err && <p role="alert" className="error-text">{err}</p>}
    </div>
  );
}
