import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AudioLines,
  Camera,
  Pencil,
  BookOpen,
  Cloud,
  Database,
  Headphones,
  Languages,
  Lock,
  Mic,
  Palette,
  Podcast,
  Shield,
  Sparkles,
  Trash2,
  Users,
  Volume2,
} from 'lucide-react';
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
import { ConfirmSheet } from '../components/WellSheets';
import { VaultsCard } from '../components/VaultsCard';
import { AiPrivacyConsent } from '../components/AiPrivacyConsent';
import { useUser } from '../auth';
import { ApiError, apiPost, authClient, signOutUser } from '../api';
import { dataApiDownload, dataApiPut, dataApiUpload } from '../dataApi';
import { stopSync, useSyncStatus } from '../sync';
import { openBillingPortal, planStore } from '../billing';
import { consumptionOnly } from '../native/consumptionOnly';
import { NativeDiagnostics } from '../native/Diagnostics';
import {
  PlanSummary,
  openPlans,
  Select,
  Sheet,
  SettingsSection,
  SettingsRow,
  SegmentedPill,
  ToggleSwitch,
} from '@wells/ui';
import { usePlanInfo } from '@wells/billing/src/react.tsx';

type ActiveSheet =
  | null
  | 'plan'
  | 'listening'
  | 'readAloud'
  | 'reminder'
  | 'naturalVoices'
  | 'soundscape'
  | 'pronunciation'
  | 'aiPrivacy'
  | 'podcast'
  | 'vaults';

const mb = (n: number) => `${(n / 1024 / 1024).toFixed(n > 1e8 ? 0 : 1)} MB`;
const ago = (t?: number) =>
  !t ? 'never' : Date.now() - t < 60_000 ? 'just now' : `${Math.round((Date.now() - t) / 60_000)} min ago`;

const compactThemeLabel = (id: ThemeSetting, fallback: string) =>
  id === 'system' ? 'Auto' : fallback;

export function Settings() {
  const user = useUser();
  const plan = usePlan();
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
  const [ambientMode] = useSetting<string>('ambient', 'off');
  const [pushEnabled] = useSetting<boolean>('pushEnabled', false);

  const consentKey = `earshelf-gemini-consent:${user?.user.id ?? 'device'}`;
  const [geminiChoice, setGeminiChoice] = useState<string | null>(() => {
    try {
      return localStorage.getItem(consentKey);
    } catch {
      return 'no';
    }
  });
  useEffect(() => {
    try {
      setGeminiChoice(localStorage.getItem(consentKey));
    } catch {
      setGeminiChoice('no');
    }
  }, [consentKey]);

  const setGeminiAllowed = (allowed: boolean) => {
    const next = allowed ? 'yes' : 'no';
    try {
      localStorage.setItem(consentKey, next);
    } catch {
      // Ignore restricted storage
    }
    setGeminiChoice(next);
  };

  const [sheet, setSheet] = useState<ActiveSheet>(null);
  const prons = useLiveQuery(() => db.pron.toArray(), [], []);
  const [term, setTerm] = useState('');
  const [say, setSay] = useState('');
  const [usage, setUsage] = useState<{ used: number; quota: number } | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [billNote, setBillNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [editingProfile, setEditingProfile] = useState(false);
  const [profileName, setProfileName] = useState('');
  const [profileEmail, setProfileEmail] = useState('');
  const [profilePassword, setProfilePassword] = useState('');
  const [profileBusy, setProfileBusy] = useState(false);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);

  useEffect(() => {
    void navigator.storage?.estimate?.().then((e) =>
      setUsage({ used: e.usage ?? 0, quota: e.quota ?? 0 }),
    );
  }, [prons.length]);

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
    if (!user) return;
    setBusy(true);
    setNote(null);
    // Logout must never wait for document uploads or a full sync cycle.
    // Stop scheduling new work immediately and preserve the account-scoped
    // database/outbox so pending changes can resume on the next sign-in.
    player.pause();
    stopSync();
    try {
      await signOutUser();
      location.reload();
    } catch (error) {
      setNote(error instanceof Error ? error.message : 'Could not sign out. Please try again.');
      setBusy(false);
    }
  };

  const wipe = async () => {
    setBusy(true);
    setNote(null);
    try {
      if (user) await apiPost('/v1/account/delete-content', {});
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

  const email = user?.user.email ?? 'Local device only';
  const displayName = user?.user.name ?? (email.includes('@') ? email.split('@')[0] : 'Listener');
  const monogram = displayName.trim().charAt(0).toUpperCase() || 'Y';
  useEffect(() => {
    let live = true;
    setAvatarUrl(null);
    if (user) {
      void dataApiDownload('/v1/files/download?key=avatars/avatar')
        .then((blob) => { if (live) setAvatarUrl(URL.createObjectURL(blob)); })
        .catch(() => { if (live) setAvatarUrl(user.user.image ?? null); });
    }
    return () => { live = false; };
  }, [user?.user.id, user?.user.image]);
  useEffect(() => () => {
    if (avatarUrl?.startsWith('blob:')) URL.revokeObjectURL(avatarUrl);
  }, [avatarUrl]);
  const saveProfile = async () => {
    if (!user) return;
    setProfileBusy(true); setNote(null);
    try {
      if (profileEmail.trim() && profileEmail.trim() !== user.user.email) {
        throw new Error('Email changes must be completed through the account email-verification flow.');
      }
      if (profilePassword.trim()) {
        throw new Error('Password changes must be completed through the secure password-change flow.');
      }
      const profileResult = await authClient.updateUser({ name: profileName.trim() });
      if (profileResult.error) throw new Error(profileResult.error.message);
      await dataApiPut('/v1/profile', { display_name: profileName.trim() });
      setEditingProfile(false); setNote('Profile updated.');
    } catch (e) { setNote(e instanceof Error ? e.message : 'Could not update your profile.'); }
    finally { setProfileBusy(false); }
  };
  const uploadAvatar = async (file?: File) => {
    if (!file || !user) return;
    setProfileBusy(true); setNote(null);
    try {
      await dataApiUpload('/v1/files/upload?key=avatars/avatar', file);
      const blob = await dataApiDownload('/v1/files/download?key=avatars/avatar');
      setAvatarUrl(URL.createObjectURL(blob));
      setNote('Profile photo updated.');
    } catch (e) { setNote(e instanceof Error ? e.message : 'Could not upload your profile photo.'); }
    finally { setProfileBusy(false); }
  };

  const syncStatusText =
    sync.state === 'syncing'
      ? `Syncing…${pending > 0 ? ` · ${pending} waiting` : ''}`
      : sync.state === 'offline'
        ? 'Offline · changes queue locally'
        : sync.state === 'error'
          ? `Sync issue: ${sync.error}`
          : pending > 0
            ? `Saved locally · synced ${ago(sync.lastSyncedAt)} · ${pending} waiting`
            : `Synced ${ago(sync.lastSyncedAt)}`;

  const activeProfile = VOICE_PROFILES.find((p) => p.id === profile);
  const readAloudOverrides = [nCitations, nEquations, nTables].filter(Boolean).length;
  const planBadge = String(planInfo?.paidPlan ?? plan ?? 'free').toUpperCase();

  return (
    <section className="page settings-page wells-stagger">
      {/* Tier 1: Profile & Sanctuary Header (no Sync now button) */}
      <div className="card stack settings-profile-card">
        <div className="settings-identity settings-identity-centered">
          <label className="settings-avatar settings-avatar-upload" title="Change profile photo">
            {avatarUrl ? <img src={avatarUrl} alt="Profile" /> : <span>{monogram}</span>}
            {user && <><span className="settings-avatar-camera"><Camera size={12} /></span><input type="file" accept="image/*" aria-label="Upload profile picture" onChange={(e) => void uploadAvatar(e.target.files?.[0])} /></>}
          </label>
          <div className="settings-identity-meta">
            <div className="settings-identity-top"><strong className="settings-identity-name">{displayName}</strong><span className="settings-plan-pill">{planBadge}</span></div>
            <p className="hint settings-identity-sub">{email}</p>
            {user && <p className="hint settings-identity-sync" role="status"><Cloud size={14} aria-hidden="true" /><span>{syncStatusText}</span></p>}
          </div>
          {user && <button type="button" className="settings-pill-btn wells-pressable" onClick={() => { setProfileName(displayName); setProfileEmail(user.user.email ?? ''); setEditingProfile((v) => !v); }}><Pencil size={15} /> {editingProfile ? 'Close editor' : 'Edit profile'}</button>}
        </div>
        {editingProfile && <div className="profile-edit-form"><label className="field">Full name<input className="text-input" value={profileName} onChange={(e) => setProfileName(e.target.value)} autoComplete="name" /></label><label className="field">Email address<input className="text-input" type="email" value={profileEmail} onChange={(e) => setProfileEmail(e.target.value)} autoComplete="email" /></label><label className="field">New password<input className="text-input" type="password" value={profilePassword} onChange={(e) => setProfilePassword(e.target.value)} placeholder="Leave blank to keep current password" autoComplete="new-password" /></label><button className="btn primary wide" type="button" disabled={profileBusy || !profileName.trim()} onClick={() => void saveProfile()}>{profileBusy ? 'Saving…' : 'Save profile'}</button></div>}

        <div className="settings-profile-billing">
          <button type="button" className="settings-pill-btn wells-pressable" onClick={() => setSheet('plan')}>{consumptionOnly() ? 'Plan' : 'Plan & billing'}</button>
        </div>
        {!user && <div className="settings-header-actions"><button type="button" className="settings-pill-btn wells-pressable" onClick={() => { localStorage.removeItem('earshelf-local-only'); location.reload(); }}>Sign in to sync</button></div>}

        {note && user && (
          <p role="alert" className="error-text">
            {note}
          </p>
        )}
      </div>

      {/* Tier 2: Atmosphere / Theme Selector (single-line compact pill labels) */}
      <SettingsSection title="Appearance" description="Choose the room look for your listening space.">
        <div className="settings-theme-box">
          <span className="settings-theme-label">
            <Palette size={18} aria-hidden="true" />
            <span>Look</span>
          </span>
          <SegmentedPill
            label="Theme"
            value={theme}
            options={THEMES.map((t) => ({
              value: t.id,
              label: compactThemeLabel(t.id, t.label),
            }))}
            onChange={(next) => setTheme(next)}
          />
        </div>
      </SettingsSection>

      {/* Tier 3A: Listening & Voice */}
      <SettingsSection title="Listening & Voice">
        <SettingsRow
          icon={<Headphones size={18} />}
          label="Listening & playback"
          description={activeProfile ? activeProfile.name : 'Pace, pauses & reading mode'}
          value={`${rate}× · ${MODE_LABELS[mode]?.name ?? mode}`}
          chevron
          onClick={() => setSheet('listening')}
        />
        <SettingsRow
          icon={<Mic size={18} />}
          label="Natural voices"
          description="Server voice engine & sample preview"
          value={ahead ? 'Pre-fetch on' : 'Data saver'}
          chevron
          onClick={() => setSheet('naturalVoices')}
        />
        <SettingsRow
          icon={<AudioLines size={18} />}
          label="Soundscape"
          description="Ambient layer while reading"
          value={ambientMode === 'off' ? 'Off' : ambientMode}
          chevron
          onClick={() => setSheet('soundscape')}
        />
        <SettingsRow
          icon={<BookOpen size={18} />}
          label="What gets read aloud"
          description="Citations, equations & tables"
          value={readAloudOverrides > 0 ? `${readAloudOverrides} custom` : 'Follow mode'}
          chevron
          onClick={() => setSheet('readAloud')}
        />
        <SettingsRow
          icon={<Languages size={18} />}
          label="Pronunciation"
          description="Custom word overrides"
          value={canPron ? `${prons.length} saved` : minimumPlanFor('pronunciation')}
          chevron
          onClick={() => setSheet('pronunciation')}
        />
      </SettingsSection>

      {/* Tier 3B: Circles, Rhythm & AI Privacy */}
      <SettingsSection title="Library, Rhythm & AI">
        <SettingsRow
          icon={<Podcast size={18} />}
          label="Private podcast feed"
          description="Follow finished audio in a podcast app"
          value="Feed"
          chevron
          onClick={() => setSheet('podcast')}
        />
        <SettingsRow
          icon={<Users size={18} />}
          label="Shared vaults"
          description="Articles and notes with a partner or group"
          value="Vaults"
          chevron
          onClick={() => setSheet('vaults')}
        />
        <SettingsRow
          icon={<Volume2 size={18} />}
          label="Listening reminders"
          description="Daily read, midday nudge & streak check"
          value={pushEnabled ? 'On' : 'Off'}
          chevron
          onClick={() => setSheet('reminder')}
        />
        <div className="settings-inline-toggle">
          <ToggleSwitch
            id="you-gemini-toggle"
            checked={geminiChoice === 'yes'}
            onChange={setGeminiAllowed}
            label="Google Gemini AI"
            description="Allow sending excerpts to Gemini for AI features."
          />
          <button
            type="button"
            className="link-btn settings-details-btn"
            onClick={() => setSheet('aiPrivacy')}
          >
            <Shield size={14} aria-hidden="true" />
            <span>Privacy details</span>
          </button>
        </div>
      </SettingsSection>

      {/* Tier 4A: Data & Storage Card with styled Delete all my content button */}
      <SettingsSection title="Your Data & Session">
        <div className="settings-storage-row">
          <span className="settings-storage-meta">
            <Database size={18} aria-hidden="true" />
            <span>Device storage</span>
          </span>
          <span className="settings-storage-val">
            {usage
              ? `${mb(usage.used)}${usage.quota ? ` / ${mb(usage.quota)}` : ''}`
              : 'Unavailable'}
          </span>
        </div>

        {!confirm ? (
          <button
            type="button"
            className="settings-pill-btn settings-pill-btn--danger wells-pressable"
            onClick={() => setConfirm(true)}
          >
            <Trash2 size={16} /> Delete all my content
          </button>
        ) : (
          <div className="error-box stack">
            <p>
              {user
                ? 'This permanently deletes every document, note, highlight, well, setting and generated audio from your account and this device. Your account and billing stay.'
                : 'This removes every document, note, highlight, well and setting from this device.'}{' '}
              It can’t be undone.
            </p>
            <div className="row-end">
              <button
                type="button"
                className="settings-pill-btn wells-pressable"
                onClick={() => setConfirm(false)}
              >
                Keep my content
              </button>
              <button
                type="button"
                className="settings-pill-btn settings-pill-btn--danger wells-pressable"
                disabled={busy}
                onClick={() => void wipe()}
              >
                {busy ? 'Deleting…' : 'Delete everything'}
              </button>
            </div>
          </div>
        )}

        {note && !user && (
          <p role="alert" className="error-text">
            {note}
          </p>
        )}
      </SettingsSection>

      {/* Tier 4B: Separate Standalone Sign Out Button */}
      {user && (
        <div className="settings-signout-wrap">
          <button
            type="button"
            className="settings-pill-btn settings-pill-btn--signout wells-pressable"
            disabled={busy}
            onClick={() => setConfirmSignOut(true)}
          >
            Sign out
          </button>
        </div>
      )}

      {confirmSignOut && (
        <ConfirmSheet
          title="Sign out of earshelf?"
          body={pending > 0 ? "Your synced library will remain in your account. Any changes still waiting to sync will be kept safely on this device and retried when you sign back into this same account." : "Your synced library will remain in your account. You can sign back in any time on this device or another."}
          action="Sign out"
          onClose={() => setConfirmSignOut(false)}
          onYes={() => { setConfirmSignOut(false); void signOut(); }}
        />
      )}

      <NativeDiagnostics />

      {/* Modals / Sheets for Deep Settings */}
      {sheet === 'plan' && (
        <Sheet label={consumptionOnly() ? 'Plan' : 'Plan & billing'} onClose={() => setSheet(null)}>
          <div className="stack">
            <h2 className="sub">{consumptionOnly() ? 'Plan' : 'Plan & billing'}</h2>
            {consumptionOnly() ? (
              <>
                <p className="hint">You are on the {planBadge.charAt(0) + planBadge.slice(1).toLowerCase()} plan. Everything included with your plan works in this app.</p>
              </>
            ) : (
              <>
                <PlanSummary
                  product="earshelf"
                  info={planInfo}
                  signedIn={!!user}
                  onSeePlans={() => {
                    setSheet(null);
                    openPlans();
                  }}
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
              </>
            )}
          </div>
        </Sheet>
      )}

      {sheet === 'listening' && (
        <Sheet label="Listening & playback" onClose={() => setSheet(null)}>
          <div className="stack">
            <h2 className="sub">Listening & playback</h2>
            <label className="field">
              Voice style
              <Select value={profile} onChange={(e) => chooseProfile(e.target.value)}>
                {VOICE_PROFILES.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} — {p.blurb}
                  </option>
                ))}
              </Select>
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
              id="sheet-prepare-ahead"
              checked={ahead}
              onChange={(nextAhead) => setAhead(nextAhead)}
              label="Get the next parts ready while I listen"
              description="Keeps a few upcoming parts on this device (up to ~120 MB). Turn off to save mobile data."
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
        </Sheet>
      )}

      {sheet === 'readAloud' && (
        <Sheet label="What gets read aloud" onClose={() => setSheet(null)}>
          <div className="stack">
            <h2 className="sub">What gets read aloud</h2>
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
        </Sheet>
      )}

      {sheet === 'reminder' && (
        <Sheet label="Listening reminders" onClose={() => setSheet(null)}>
          <div className="stack">
            <h2 className="sub">Reminder</h2>
            <Reminders />
          </div>
        </Sheet>
      )}

      {sheet === 'naturalVoices' && (
        <Sheet label="Natural voices" onClose={() => setSheet(null)}>
          <div className="stack">
            <h2 className="sub">Natural voices</h2>
            <NaturalVoice />
          </div>
        </Sheet>
      )}

      {sheet === 'soundscape' && (
        <Sheet label="Soundscape" onClose={() => setSheet(null)}>
          <div className="stack">
            <h2 className="sub">Soundscape</h2>
            <SoundscapeControls />
          </div>
        </Sheet>
      )}

      {sheet === 'pronunciation' && (
        <Sheet label="Pronunciation" onClose={() => setSheet(null)}>
          <div className="stack">
            <h2 className="sub">Pronunciation</h2>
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
        </Sheet>
      )}

      {sheet === 'aiPrivacy' && (
        <Sheet label="AI privacy choice" onClose={() => setSheet(null)}>
          <div className="stack">
            <div className="settings-sheet-head">
              <Sparkles size={18} aria-hidden="true" />
              <h2 className="sub">AI privacy choice</h2>
            </div>
            <ToggleSwitch
              id="sheet-gemini-toggle"
              checked={geminiChoice === 'yes'}
              onChange={setGeminiAllowed}
              label="Allow Google Gemini on this device"
              description="Toggle on or off anytime."
            />
            <AiPrivacyConsent userId={user?.user.id} />
          </div>
        </Sheet>
      )}

      {sheet === 'podcast' && (
        <Sheet label="Private podcast feed" onClose={() => setSheet(null)}>
          <div className="stack">
            <PodcastCard />
          </div>
        </Sheet>
      )}

      {sheet === 'vaults' && (
        <Sheet label="Shared vaults" onClose={() => setSheet(null)}>
          <div className="stack">
            <VaultsCard />
          </div>
        </Sheet>
      )}
    </section>
  );
}
