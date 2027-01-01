import { useEffect, useState } from 'react';
import { DRAMATIZED_NOTE, NARRATION_TRANSLATIONS } from '@wells/scripture';
import { hasFeature } from '@wells/billing/src/plans.ts';
import { openPlans, Select } from '@wells/ui';
import { consumptionOnly } from '../native/consumptionOnly';
import { useUser } from '@wells/auth';
import { api } from '../api';
import { db } from '../db';
import { SPEEDS, player, saveVoicePrefs, sharedAudio, unlockAudio, usePlayer, usePrefs } from '../audio';
import { getTranslation } from '../data';
import { usePlan } from '../billing';
import { Seg } from '../ui';
import { AmbientControls } from './ambient';

interface VoiceInfo { id: string; name: string; lang?: string }

/**
 * How WellGems sounds, everywhere: in passages, in wells and in the player. The voice, the way it reads, its speed and the soundscape are set once here.
 * The natural voice is for everyone. Free accounts have a daily allowance; Plus and Pro have a much larger monthly one.
 */
export function ListeningSettings({ onSignIn }: { onSignIn: () => void }) {
  const user = useUser(); const plan = usePlan(); const prefs = usePrefs(); const pl = usePlayer();
  const canDrama = hasFeature(plan, 'dramatized_audio');
  const [voices, setVoices] = useState<VoiceInfo[] | null>(null); const [voiceErr, setVoiceErr] = useState(''); const [attempt, setAttempt] = useState(0);
  const [engines, setEngines] = useState<Array<{ id: string; label: string }>>([]);
  const [sample, setSample] = useState<'idle' | 'loading' | 'playing'>('idle'); const [sampleErr, setSampleErr] = useState('');
  const [paidDefaultsChecked, setPaidDefaultsChecked] = useState(false);
  // Keep the existing plan entitlement: Free gets Kokoro; Plus/Pro can choose any configured provider (including Deepgram).
  const availableEngines = plan === 'free' ? engines.filter((engine) => engine.id === 'kokoro') : engines;
  const selectedProvider = prefs.engine || 'kokoro';

  // New Plus/Pro accounts start with the recorded KJV narration voice. Existing
  // saved provider/voice rows are authoritative and are never overwritten here.
  useEffect(() => {
    if (!user || plan === 'free' || prefs.mode !== 'natural' || !engines.length || paidDefaultsChecked) return;
    setPaidDefaultsChecked(true);
    void Promise.all([db.settings.get('voiceEngine'), db.settings.get('voice')]).then(async ([savedEngine, savedVoice]) => {
      if (savedEngine || savedVoice || !engines.some((engine) => engine.id === 'deepgram')) return;
      const available = await api.apiGet<VoiceInfo[]>('/v1/voices?provider=deepgram');
      if (available.some((voice) => voice.id === 'aura-2-orion-en')) {
        await saveVoicePrefs({ engine: 'deepgram', voice: 'aura-2-orion-en', style: 'single' });
      }
    }).catch(() => {
      // A missing provider or temporary registry failure must leave normal defaults usable.
    });
  }, [user?.user.id, plan, prefs.mode, engines, paidDefaultsChecked]);

  useEffect(() => {
    if (!user || prefs.mode !== 'natural') { setVoices(null); return; }
    let live = true;
    setVoiceErr('');
    // Show the last list straight away, so a slow or failed request never leaves only "Automatic".
    const cacheKey = `voices:${selectedProvider}`;
    try { setVoices(JSON.parse(localStorage.getItem(cacheKey) ?? 'null')); } catch { setVoices(null); }
    // Load the provider registry first. Then ask that exact provider for its voices;
    // this avoids racing the two requests and accidentally clearing a real error.
    api.apiGet<{ engines: Array<{ id: string; label: string }> }>('/v1/capabilities')
      .then(async (c) => {
        if (!live) return;
        setEngines(c.engines ?? []);
        const allowed = plan === 'free' ? (c.engines ?? []).filter((engine) => engine.id === 'kokoro') : (c.engines ?? []);
        const provider = allowed.some((engine) => engine.id === selectedProvider)
          ? selectedProvider
          : (allowed.some((engine) => engine.id === 'kokoro') ? 'kokoro' : allowed[0]?.id);
        if (!provider) {
          setVoices([]);
          setVoiceErr('No natural voice providers are available right now. You can still use your phone voice.');
          return;
        }
        const list = await api.apiGet<VoiceInfo[]>(`/v1/voices?provider=${encodeURIComponent(provider)}`);
        if (live && list.length) { setVoices(list); setVoiceErr(''); if (provider === selectedProvider) { try { localStorage.setItem(cacheKey, JSON.stringify(list)); } catch { /* storage full */ } } }
      })
      .catch((e) => {
        if (live) { setTimeout(() => setAttempt((n) => Math.min(n + 1, 3)), 3000); }
        if (live) setVoiceErr(e instanceof Error ? 'Could not load voice providers or their voices: ' + e.message : 'Could not load voice providers. Please try again.');
      });
    return () => { live = false; };
  }, [user?.user.id, prefs.mode, prefs.engine, plan, attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  const hear = async () => {
    if (sample === 'playing') { sharedAudio().pause(); setSample('idle'); return; }
    setSampleErr(''); setSample('loading'); player.pause(); unlockAudio(); // inside the tap
    try {
      const trId = await getTranslation();
      const part = await api.apiPost<{ url: string }>('/v1/tapestry/narrate', { ref: 'JHN.1.1-3', translation: NARRATION_TRANSLATIONS.includes(trId) ? trId : 'engwebp', chunk: 0, mode: 'single', voice: prefs.voice || undefined, provider: prefs.engine || undefined });
      const a = sharedAudio(); a.onended = () => setSample('idle'); a.onerror = () => setSample('idle'); a.src = part.url; a.playbackRate = 1; await a.play(); setSample('playing');
    } catch (e) {
      setSample('idle');
      const code = (e as { code?: string })?.code;
      setSampleErr(code === 'limit_reached' ? 'Today’s free natural voice time is used up. It resets tomorrow.' : e instanceof Error ? e.message : 'Could not play a sample.');
    }
  };

  return (
    <div className="sec">
      <div className="b">Listening</div>
      <p className="mut sm" style={{ marginTop: 4 }}>These choices apply everywhere: passages, wells and the player.</p>
      <div style={{ marginTop: 12 }}><Seg label="Voice" value={prefs.mode} onChange={(m) => void saveVoicePrefs({ mode: m })} options={[[ 'natural', 'Natural voice' ], [ 'device', 'Phone voice' ]]} /></div>
      {prefs.mode === 'device' && <p className="sm mut" style={{ marginTop: 8 }}>The voice built into this phone or browser. It works offline and has no limit.</p>}
      {prefs.mode === 'natural' && <>
        {!user && <p className="sm mut" style={{ marginTop: 8 }}>Sign in to use natural voices. Until then the phone’s own voice reads. <button type="button" className="link-btn" style={{ minHeight: 0 }} onClick={onSignIn}>Sign in</button></p>}
        <p className="sm mut" style={{ marginTop: 8 }}>{plan === 'free' ? 'Free accounts get up to 20 minutes of natural voice each day, then the phone’s voice takes over. Plus and Pro have much more.' : 'Included in your plan, with a generous monthly allowance.'} Natural voices read the World English Bible, King James Version and American Standard Version.</p>
        <div className="label" style={{ margin: '14px 0 6px' }}>How it reads</div>
        <div className="pills" role="group" aria-label="How it reads">
          <button type="button" className="pill" aria-pressed={prefs.style === 'single'} onClick={() => void saveVoicePrefs({ style: 'single' })}>One voice</button>
          <button type="button" className="pill" disabled={!!prefs.engine} aria-pressed={prefs.style === 'dramatized' && canDrama && !prefs.engine} onClick={() => { if (canDrama) void saveVoicePrefs({ style: 'dramatized' }); else if (!consumptionOnly()) openPlans(); }}>Dramatized{canDrama ? '' : ' (Pro)'}</button>
        </div>
        {prefs.style === 'dramatized' && canDrama && <p className="sm mut" style={{ marginTop: 6 }}>{DRAMATIZED_NOTE}</p>}
        {!canDrama && <p className="sm mut" style={{ marginTop: 6 }}>Dramatized reading gives a narrator, God and Jesus, and other speakers their own voices. Included with Pro.</p>}
        {availableEngines.length > 0 && (
          <label className="field-sm"><span className="label">Voice provider</span>
            <Select value={selectedProvider} onChange={(e) => void saveVoicePrefs({ engine: e.target.value === 'kokoro' ? '' : e.target.value, voice: '', ...(e.target.value === 'kokoro' ? {} : { style: 'single' as const }) })} aria-label="Voice provider">
              {availableEngines.map((engine) => <option key={engine.id} value={engine.id}>{engine.label}</option>)}
            </Select>
          </label>
        )}
        <label className="field-sm"><span className="label">Voice</span>
          <Select value={prefs.voice} onChange={(e) => void saveVoicePrefs({ voice: e.target.value })} aria-label="Voice">
            <option value="">Automatic</option>
            {(voices ?? []).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </Select>
        </label>
        {voiceErr && <p className="sm mut" style={{ marginTop: 6 }}>{voiceErr}</p>}
        {prefs.style === 'dramatized' && canDrama && <p className="sm mut" style={{ marginTop: 6 }}>In a dramatized reading the voice you pick is the narrator.</p>}
        {user && <button type="button" className="btn" style={{ marginTop: 10 }} disabled={sample === 'loading'} onClick={() => void hear()}>{sample === 'loading' ? 'Getting a sample…' : sample === 'playing' ? 'Stop sample' : 'Hear this voice'}</button>}
        {sampleErr && <p role="alert" className="up-error sm" style={{ marginTop: 8 }}>{sampleErr}</p>}
      </>}
      <div className="label" style={{ margin: '16px 0 6px', textAlign: 'center' }}>Speed</div>
      <div className="seg-row" role="group" aria-label="Speed">{SPEEDS.map((r) => <button key={r} type="button" className="pill" aria-pressed={Math.abs(pl.rate - r) < 0.05} onClick={() => player.setRate(r)}>{r}×</button>)}</div>
      <div style={{ marginTop: 6 }}><AmbientControls /></div>
    </div>
  );
}
