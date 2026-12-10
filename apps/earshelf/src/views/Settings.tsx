import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Lock, Trash2 } from 'lucide-react';
import type { ReadingMode } from '@wells/core';
import { minimumPlanFor } from '@wells/billing/src/plans.ts';
import { db, deleteAllUserContent, uid } from '../db';
import {
  MODE_LABELS,
  VOICE_PROFILES,
  chooseRate,
  player,
  useVoices,
  useHasFeature,
  usePlan,
  useSetting,
  THEMES,
  type ThemeSetting,
} from '../hooks';
import { Reminders } from '../components/Reminders';
import { NaturalVoice } from '../components/NaturalVoice';
import { SoundscapeControls } from '../components/Soundscape';
import { PodcastCard } from '../components/PodcastCard';
import { VaultsCard } from '../components/VaultsCard';
import { AiPrivacyConsent } from '../components/AiPrivacyConsent';
import { useUser } from '../auth';
import { ApiError, apiPost, apiUrl, supabase } from '../supabase';
import { pendingChanges, stopSync, syncNow, useSyncStatus } from '../sync';
import { openBillingPortal, planStore } from '../billing';
import {
  PlanSummary,
  openPlans,
  Select,
  SettingsSection,
  SettingsRow,
  SegmentedPill,
  ToggleSwitch,
} from '@wells/ui';
import { usePlanInfo } from '@wells/billing/src/react.tsx';

const mb = (n: number) => `${(n / 1024 / 1024).toFixed(n > 1e8 ? 0 : 1)} MB`;
const ago = (t?: number) =>
  !t ? 'never' : Date.now() - t < 60_000 ? 'just now' : `${Math.round((Date.now() - t) / 60_000)} min ago`;

const AI_CONSENT_STORAGE_KEY = 'earshelf-gemini-consent';

export function Settings() {
  const user = useUser();
  usePlan();
  const planInfo = usePlanInfo(planStore);
  const sync = useSyncStatus();
  const pending = useLiveQuery(() => db.outbox.count(), [], 0);
  const canPron = useHasFeature('pronunciation');

  const [theme, setTheme] = useSetting<ThemeSetting>('theme', 'blue');
  const [profile, setProfile] = useSetting('voiceProfile', 'calm-nonfiction');
  const [rate, setRate] = useSetting('rate', 1);
  const [pause, setPause] = useSetting('pauseScale', 1);
  const [mode, setMode] = useSetting<ReadingMode>('defaultMode', 'clean');
  const [ahead, setAhead] = useSetting('prepareAhead', true);
  const voices = useVoices();
  const [voiceURI, setVoiceURI] = useSetting<string | null>('voiceURI', null);
  const [nCitations, setNCitations] = useSetting('narrCitations', '');
  const [nEquations, setNEquations] = useSetting('narrEquations', '');
  const [nTables, setNTables] = useSetting('narrTables', '');

  const [geminiEnabled, setGeminiEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem(AI_CONSENT_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });

  const prons = useLiveQuery(() => db.pron.toArray(), [], []);
  const [term, setTerm] = useState('');
  const [say, setSay] = useState('');
  const [usage, setUsage] = useState<{ used: number; quota: number } | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [billNote, setBillNote] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void navigator.storage?.estimate?.().then((e) =>
      setUsage({ used: e.usage ?? 0, quota: e.quota ?? 0 }),
    );
  }, [prons.length]);

  const handleGeminiToggle = (next: boolean) => {
    setGeminiEnabled(next);
    try {
      localStorage.setItem(AI_CONSENT_STORAGE_KEY, String(next));
    } catch {
      // Ignore storage write errors in restricted contexts
    }
  };

  const chooseProfile = (id: string) => {
    const p = VOICE_PROFILES.find((x) => x.id === id);
    if (!p) return;
    setProfile(id);
    setRate(p.rate);
    setPause(p.pause);
    setMode(p.mode);
    chooseRate(p.rate);
  };

  const signOut = async () => {
    if (!supabase) return;
    setBusy(true);
    setNote(null);
    await syncNow(false);
    if ((await pendingChanges()) > 0) {
      setNote(
        'Some changes have not reached the server yet. Connect to the internet and try again, so nothing is lost.',
      );
      setBusy(false);
      return;
    }
    player.pause();
    stopSync();
    await deleteAllUserContent();
    await supabase.auth.signOut();
    location.reload();
  };

  const wipe = async () => {
    setBusy(true);
    setNote(null);
    try {
      if (user && apiUrl) await apiPost('/v1/account/delete-content', {});
      player.pause();
      stopSync();
      await deleteAllUserContent();
      location.reload();
    } catch (e) {
      setNote(
        e instanceof ApiError || e instanceof Error
          ? `${e.message} Nothing was deleted from your account.`
          : 'Something went wrong. Nothing was deleted from your account.',
      );
      setBusy(false);
    }
  };

  const themeOptions = THEMES.map((t) => ({
    value: t.id,
    label: t.label,
  }));

  const syncStatusText =
    sync.state === 'syncing'
      ? `Syncing…${pending > 0 ? ` · ${pending} ${pending === 1 ? 'change' : 'changes'} still waiting` : ''}`
      : sync.state === 'offline'
        ? 'Offline. Changes will sync when you reconnect.'
        : sync.state === 'error'
          ? `Sync problem: ${sync.error}`
          : pending > 0
            ? `Saved on this device · synced ${ago(sync.lastSyncedAt)} · ${pending} ${pending === 1 ? 'change' : 'changes'} waiting to sync`
            : `Up to date · synced ${ago(sync.lastSyncedAt)}`;

  return (
    <section className="page settings-page">
      <header className="page-head">
        <h1>Profile</h1>
      </header>

      <SettingsSection title="Appearance" description="Switch the room look without leaving your place.">
        <SegmentedPill
          label="Theme"
          value={theme}
          options={themeOptions}
          onChange={(nextTheme) => setTheme(nextTheme)}
        />
      </SettingsSection>

      {supabase && (
        <SettingsSection title="Account">
          {user ? (
            <>
              <SettingsRow label={user.user.email ?? 'Signed in'} value={sync.state === 'syncing' ? 'Syncing' : undefined} />
              <p className="hint" role="status">
                {syncStatusText}
              </p>
              <div className="row-end">
                <button
                  type="button"
                  className="btn"
                  onClick={() => void syncNow(true)}
                  disabled={sync.state === 'syncing'}
                >
                  Sync now
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => void signOut()}
                  disabled={busy}
                >
                  Sign out
                </button>
              </div>
            </>
          ) : (
            <p className="hint">You are using earshelf on this device only. Sign in to sync.</p>
          )}
          {note && (
            <p role="alert" className="error-text">
              {note}
            </p>
          )}
        </SettingsSection>
      )}

      <div className="card stack">
        <h2 className="sub">Plan</h2>
        <PlanSummary
          product="earshelf"
          info={planInfo}
          signedIn={!!user}
          onSeePlans={openPlans}
          onManage={() =>
            void openBillingPortal().catch((e) =>
              setBillNote(e instanceof Error ? e.message : 'Could not open the billing page.'),
            )
          }
          onSignIn={() => {
            localStorage.removeItem('earshelf-local-only');
            location.reload();
          }}
        />
        {billNote && (
          <p role="alert" className="error-text">
            {billNote}
          </p>
        )}
        <p className="hint">Your plan updates a moment after payment, once it is confirmed.</p>
      </div>

      <SettingsSection title="AI & Privacy" description="Binary consent for optional AI assistance.">
        <ToggleSwitch
          id="gemini-consent-switch"
          checked={geminiEnabled}
          onChange={handleGeminiToggle}
          label="Allow Google Gemini for AI features"
          description="Turn on to allow sending relevant text snippets to Gemini when you request AI help."
        />
        <AiPrivacyConsent userId={user?.user.id} />
      </SettingsSection>

      <PodcastCard />

      <VaultsCard />

      <details className="card stack settings-group">
        <summary className="settings-group-summary">
          <h2 className="sub">Listening</h2>
        </summary>
        <div className="settings-group-body stack">
          <label className="field">
            Voice style
            <Select value={profile} onChange={(e) => chooseProfile(e.target.value)}>
              {VOICE_PROFILES.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} — {p.blurb}
                </option>
              ))}
            </Select>
            <span className="hint">
              A style sets pace, pauses and reading mode. Choose the voice itself in Natural voices below.
            </span>
          </label>

          <label className="field">
            Speed: {rate}×
            <input
              type="range"
              min={0.5}
              max={2}
              step={0.05}
              value={rate}
              onChange={(e) => chooseRate(Number(e.target.value))}
            />
          </label>

          <ToggleSwitch
            id="prepare-ahead-switch"
            checked={ahead}
            onChange={(nextAhead) => setAhead(nextAhead)}
            label="Get the next parts ready while I listen"
            description="Prepares a few upcoming parts locally (up to ~120 MB) so playback stays smooth. Turn off to save mobile data."
          />

          <label className="field">
            Device voice (used when a natural voice is off)
            <Select
              value={voiceURI ?? ''}
              onChange={(e) => {
                const v = e.target.value || null;
                setVoiceURI(v);
                player.setVoice(v);
              }}
            >
              <option value="">Device default</option>
              {voices.map((v) => (
                <option key={v.voiceURI} value={v.voiceURI}>
                  {v.name}
                </option>
              ))}
            </Select>
          </label>

          <label className="field">
            Pause length: {Math.round(pause * 100)}%
            <input
              type="range"
              min={0.5}
              max={2}
              step={0.1}
              value={pause}
              onChange={(e) => setPause(Number(e.target.value))}
            />
          </label>

          <label className="field">
            Default reading mode
            <Select value={mode} onChange={(e) => setMode(e.target.value as ReadingMode)}>
              {(Object.keys(MODE_LABELS) as ReadingMode[]).map((m) => (
                <option key={m} value={m}>
                  {MODE_LABELS[m].name}
                </option>
              ))}
            </Select>
          </label>
        </div>
      </details>

      <details className="card stack settings-group">
        <summary className="settings-group-summary">
          <h2 className="sub">What gets read aloud</h2>
        </summary>
        <div className="settings-group-body stack">
          <p className="hint">
            These choices sit on top of the reading mode. Leave them on &ldquo;Follow the reading mode&rdquo; to let each mode decide.
          </p>
          <label className="field">
            Citations like [3] or (Smith, 2020)
            <Select value={nCitations} onChange={(e) => setNCitations(e.target.value)}>
              <option value="">Follow the reading mode</option>
              <option value="skip">Skip them</option>
              <option value="author-year">Read author and year</option>
              <option value="full">Read them in full</option>
            </Select>
          </label>
          <label className="field">
            Equations
            <Select value={nEquations} onChange={(e) => setNEquations(e.target.value)}>
              <option value="">Follow the reading mode</option>
              <option value="off">Skip them</option>
              <option value="symbols">Say them in words</option>
            </Select>
            <span className="hint">Works on formulas written in LaTeX between dollar signs, such as $x^2$.</span>
          </label>
          <label className="field">
            Tables
            <Select value={nTables} onChange={(e) => setNTables(e.target.value)}>
              <option value="">Follow the reading mode</option>
              <option value="skip">Skip them</option>
              <option value="announce">Just say there is a table</option>
              <option value="read">Read the rows</option>
            </Select>
          </label>
        </div>
      </details>

      <details className="card stack settings-group">
        <summary className="settings-group-summary">
          <h2 className="sub">Reminder</h2>
        </summary>
        <div className="settings-group-body">
          <Reminders />
        </div>
      </details>

      <details className="card stack settings-group">
        <summary className="settings-group-summary">
          <h2 className="sub">Natural voices</h2>
        </summary>
        <div className="settings-group-body">
          <NaturalVoice />
        </div>
      </details>

      <details className="card stack settings-group">
        <summary className="settings-group-summary">
          <h2 className="sub">Soundscape</h2>
        </summary>
        <div className="settings-group-body">
          <SoundscapeControls />
        </div>
      </details>

      <details className="card stack settings-group">
        <summary className="settings-group-summary">
          <h2 className="sub">Pronunciation</h2>
        </summary>
        <div className="settings-group-body stack">
          {!canPron ? (
            <p className="locked">
              <Lock size={16} /> Custom pronunciations are included with {minimumPlanFor('pronunciation')}.
            </p>
          ) : (
            <>
              <form
                className="stack"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!term.trim() || !say.trim()) return;
                  void db.pron.add({ id: uid(), term: term.trim(), say: say.trim() });
                  setTerm('');
                  setSay('');
                }}
              >
                <label className="field">
                  Written as
                  <input
                    className="text-input"
                    value={term}
                    onChange={(e) => setTerm(e.target.value)}
                    placeholder="e.g. NASA"
                  />
                </label>
                <label className="field">
                  Say it as
                  <input
                    className="text-input"
                    value={say}
                    onChange={(e) => setSay(e.target.value)}
                    placeholder="e.g. nassa"
                  />
                </label>
                <div className="row-end">
                  <button
                    className="btn primary"
                    type="submit"
                    disabled={!term.trim() || !say.trim()}
                  >
                    Add pronunciation
                  </button>
                </div>
              </form>
              {prons.length === 0 ? (
                <p className="hint">No custom pronunciations yet.</p>
              ) : (
                <ul className="check-list">
                  {prons.map((p) => (
                    <li key={p.id}>
                      <span>
                        {p.term} → {p.say}
                      </span>
                      <button
                        type="button"
                        className="icon-btn small"
                        aria-label={`Remove ${p.term}`}
                        onClick={() => void db.pron.delete(p.id)}
                      >
                        <Trash2 size={16} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
      </details>

      <div className="card stack">
        <h2 className="sub">Your data</h2>
        <p>
          {usage
            ? `${mb(usage.used)} used on this device${usage.quota ? ` of about ${mb(usage.quota)} available` : ''}.`
            : 'Storage use is not available in this browser.'}
        </p>
        {!confirm ? (
          <button type="button" className="btn danger" onClick={() => setConfirm(true)}>
            <Trash2 size={16} /> Delete all my content
          </button>
        ) : (
          <div className="error-box">
            <p>
              {user
                ? 'This permanently deletes every document, note, highlight, well, setting and generated audio from your account and this device. Your account and billing stay.'
                : 'This removes every document, note, highlight, well and setting from this device.'}{' '}
              It can’t be undone.
            </p>
            <div className="row-end">
              <button type="button" className="btn" onClick={() => setConfirm(false)}>
                Keep my content
              </button>
              <button
                type="button"
                className="btn danger"
                disabled={busy}
                onClick={() => void wipe()}
              >
                {busy ? 'Deleting…' : 'Delete everything'}
              </button>
            </div>
          </div>
        )}
        {note && !supabase && (
          <p role="alert" className="error-text">
            {note}
          </p>
        )}
      </div>
    </section>
  );
}
