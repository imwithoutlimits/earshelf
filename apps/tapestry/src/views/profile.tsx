import { useEffect, useState } from 'react';
import { Camera, Pencil } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Sheet, PlanSummary, openPlans } from '@wells/ui';
import { SignIn, useUser } from '@wells/auth';
import { TRANSLATIONS } from '@wells/scripture';
import { db, getSetting, setSetting } from '../db';
import { api, supabase } from '../api';
import { downloadBible, enabledTranslations, infoOf } from '../data';
import { useTranslation } from '../tr';
import { Seg } from '../ui';
import { openBillingPortal, usePlanDetails } from '../billing';
import { TogetherList, TogetherSheet } from './together';
import { ListeningSettings } from './listening';
import { RemindersCard } from './remindersCard';
import { AiPrivacyConsent } from '../components/ai-privacy-consent';

type TapestrySheet =
  | null
  | 'plan'
  | 'together'
  | 'reminders'
  | 'aiPrivacy'
  | 'listening'
  | 'translation'
  | 'offline'
  | 'admin';

export function Profile({ theme, setTheme }: { theme: string; setTheme: (t: string) => void }) {
  const user = useUser();
  const tr = useTranslation();
  const planInfo = usePlanDetails();

  const [sheet, setSheet] = useState<TapestrySheet>(null);
  const [billNote, setBillNote] = useState('');
  const [editingProfile, setEditingProfile] = useState(false);
  const [profileName, setProfileName] = useState('');
  const [profileEmail, setProfileEmail] = useState('');
  const [profilePassword, setProfilePassword] = useState('');
  const [profileBusy, setProfileBusy] = useState(false);
  const [together, setTogether] = useState(false);
  const [togetherKey, setTogetherKey] = useState(0);
  const [signIn, setSignIn] = useState(false);
  const [pct, setPct] = useState<number | null>(null);
  const [msg, setMsg] = useState('');
  const [admin, setAdmin] = useState(false);
  const [setup, setSetup] = useState('');
  const [avail, setAvail] = useState<string[]>(['engwebp']);

  const consentKey = `tapestry-gemini-consent:${user?.user.id ?? 'device'}`;
  const [geminiChoice, setGeminiChoice] = useState<string>(() => {
    try {
      return localStorage.getItem(consentKey) ?? 'no';
    } catch {
      return 'no';
    }
  });

  useEffect(() => {
    try {
      setGeminiChoice(localStorage.getItem(consentKey) ?? 'no');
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

  useEffect(() => {
    void enabledTranslations().then(setAvail);
  }, [user]);

  // Signing in is the end of that task: close the sign-in sheet by itself so the person lands back in the app.
  useEffect(() => {
    if (user) setSignIn(false);
  }, [user]);

  useEffect(() => {
    if (user) {
      void api
        .apiGet<{ admin: boolean }>('/v1/tapestry/capabilities')
        .then((c) => setAdmin(c.admin))
        .catch(() => setAdmin(false));
    }
  }, [user]);

  const have = useLiveQuery(() => db.verses.filter((v) => v.tr === tr.id).count(), [tr.id], 0);
  const downloaded = useLiveQuery(() => getSetting(`downloaded:${tr.id}`, false), [tr.id], false);

  const email = user?.user.email ?? '';
  const displayName =
    (user?.user.user_metadata as { full_name?: string; name?: string } | undefined)?.full_name ??
    (user?.user.user_metadata as { full_name?: string; name?: string } | undefined)?.name ??
    (email.includes('@') ? email.split('@')[0] : 'Reader');
  const monogram = displayName.trim().charAt(0).toUpperCase() || 'T';
  const avatarUrl = (user?.user.user_metadata as { avatar_url?: string; picture?: string } | undefined)?.avatar_url ?? (user?.user.user_metadata as { picture?: string } | undefined)?.picture;
  const saveProfile = async () => {
    if (!supabase || !user) return;
    setProfileBusy(true); setMsg('');
    try {
      const updates: { data?: Record<string, unknown>; email?: string; password?: string } = { data: { full_name: profileName.trim(), name: profileName.trim() } };
      if (profileEmail.trim() && profileEmail.trim() !== user.user.email) updates.email = profileEmail.trim();
      if (profilePassword.trim()) updates.password = profilePassword;
      const { error } = await supabase.auth.updateUser(updates);
      if (error) throw error;
      setProfilePassword(''); setEditingProfile(false);
      setMsg(updates.email ? 'Profile saved. Check your new email for a confirmation link.' : 'Profile updated.');
    } catch (error) { setMsg(error instanceof Error ? error.message : 'Could not update your profile.'); }
    finally { setProfileBusy(false); }
  };
  const uploadAvatar = async (file?: File) => {
    if (!file || !supabase || !user) return;
    setProfileBusy(true); setMsg('');
    try {
      const ext = file.name.split('.').pop()?.toLowerCase() || 'jpg';
      const path = `${user.user.id}/avatar.${ext}`;
      const { error: uploadError } = await supabase.storage.from('avatars').upload(path, file, { upsert: true, contentType: file.type });
      if (uploadError) throw uploadError;
      const { data } = supabase.storage.from('avatars').getPublicUrl(path);
      const { error } = await supabase.auth.updateUser({ data: { avatar_url: data.publicUrl } });
      if (error) throw error;
      setMsg('Profile photo updated.');
    } catch (error) { setMsg(error instanceof Error ? `${error.message} Check the Supabase avatars bucket and upload policies.` : 'Could not upload your profile photo.'); }
    finally { setProfileBusy(false); }
  };
  const planName = String(planInfo?.paidPlan ?? planInfo?.plan ?? 'free').toUpperCase();

  return (
    <div className="screen">
      <h1 className="h1">Profile</h1>

      {/* Profile & Plan Card */}
      <div className="sec stack" style={{ marginTop: 18 }}>
        <div className="row between" style={{ alignItems: 'flex-start' }}>
          <div className="row" style={{ alignItems: 'center', minWidth: 0 }}>
            <label className="tapestry-profile-avatar" title={user ? 'Change profile photo' : undefined}>
              {avatarUrl ? <img src={avatarUrl} alt="Profile" /> : <span>{monogram}</span>}
              {supabase && user && <><span className="tapestry-avatar-camera"><Camera size={11} /></span><input type="file" accept="image/*" aria-label="Upload profile picture" disabled={profileBusy} onChange={(e) => void uploadAvatar(e.target.files?.[0])} /></>}
            </label>
            <div style={{ minWidth: 0 }}>
              <div className="row" style={{ gap: 8 }}>
                <span className="b" style={{ fontSize: 17 }}>{displayName}</span>
                <span
                  className="pill"
                  style={{
                    minHeight: 26,
                    padding: '0 10px',
                    fontSize: 11,
                    fontWeight: 700,
                    background: 'var(--acc)',
                    color: 'var(--fg)',
                  }}
                >
                  {planName}
                </span>
              </div>
              <p className="sm mut">
                {user
                  ? `${email} · Activity follows you across devices`
                  : 'You can use Tapestry without an account. Sign in to keep your activity across devices.'}
              </p>
            </div>
          </div>
        </div>

        {supabase && user && <button type="button" className="btn tapestry-profile-edit" onClick={() => { setProfileName(displayName); setProfileEmail(user.user.email ?? ''); setEditingProfile((v) => !v); }}><Pencil size={13} />{editingProfile ? 'Close editor' : 'Edit profile'}</button>}
        {editingProfile && <div className="stack tapestry-profile-form">
          <label className="field-sm">Full name<input className="input" value={profileName} onChange={(e) => setProfileName(e.target.value)} autoComplete="name" /></label>
          <label className="field-sm">Email address<input className="input" type="email" value={profileEmail} onChange={(e) => setProfileEmail(e.target.value)} autoComplete="email" /></label>
          <label className="field-sm">New password<input className="input" type="password" value={profilePassword} onChange={(e) => setProfilePassword(e.target.value)} placeholder="Leave blank to keep current password" autoComplete="new-password" /></label>
          <button className="btn primary" type="button" disabled={profileBusy || !profileName.trim()} onClick={() => void saveProfile()}>{profileBusy ? 'Saving…' : 'Save profile'}</button>
        </div>}
        <div className="row" style={{ flexWrap: 'wrap', marginTop: 4, justifyContent: 'center' }}>
          {!user && supabase && (
            <button type="button" className="btn primary" onClick={() => setSignIn(true)}>
              Sign in or create an account
            </button>
          )}
          <button type="button" className="btn" onClick={() => setSheet('plan')}>
            Plan &amp; billing
          </button>
        </div>

        {!user && !supabase && (
          <p className="sm mut">Account sign-in is not connected on this copy of the app.</p>
        )}
      </div>

      {/* Appearance */}
      <div className="sec stack">
        <div className="b">Appearance</div>
        <p className="sm mut">Choose the room look for your reading space.</p>
        <Seg
          label="Theme"
          value={theme as 'dark'}
          onChange={setTheme}
          options={[
            ['system', 'System'],
            ['light', 'Light'],
            ['dark', 'Dark'],
            ['field', 'Colour'],
          ]}
        />
      </div>

      {/* Scripture, Listening & Together */}
      <div className="sec" style={{ padding: 0, overflow: 'hidden' }}>
        <button
          type="button"
          className="item"
          style={{ borderTop: 0, padding: '14px 16px' }}
          onClick={() => setSheet('translation')}
        >
          <div className="grow">
            <div className="t">Bible translation</div>
            <div className="sm mut">{tr.name}</div>
          </div>
          <span className="sm b" style={{ color: 'var(--tx)' }}>{tr.abbreviation} ›</span>
        </button>

        <button
          type="button"
          className="item"
          style={{ padding: '14px 16px' }}
          onClick={() => setSheet('listening')}
        >
          <div className="grow">
            <div className="t">Listening</div>
            <div className="sm mut">Natural or phone voice, narration &amp; speed</div>
          </div>
          <span className="sm mut">Audio ›</span>
        </button>

        <button
          type="button"
          className="item"
          style={{ padding: '14px 16px' }}
          onClick={() => setSheet('together')}
        >
          <div className="grow">
            <div className="t">Together</div>
            <div className="sm mut">Share wells with a partner, family or small group</div>
          </div>
          <span className="sm mut">Vaults ›</span>
        </button>

        <button
          type="button"
          className="item"
          style={{ padding: '14px 16px' }}
          onClick={() => setSheet('reminders')}
        >
          <div className="grow">
            <div className="t">Reminders</div>
            <div className="sm mut">Daily Scripture, journeys, memorisation &amp; reflection</div>
          </div>
          <span className="sm mut">Schedule ›</span>
        </button>

        <div className="row between" style={{ padding: '14px 16px', borderTop: '1px solid var(--line)' }}>
          <div className="grow" style={{ paddingRight: 12 }}>
            <div className="b" style={{ fontSize: 15 }}>Google Gemini AI</div>
            <p className="sm mut" style={{ marginTop: 2 }}>
              Allow sending passages &amp; prompts to Gemini for AI features.
            </p>
            <button
              type="button"
              className="link-btn sm"
              style={{ minHeight: 32, marginTop: 4 }}
              onClick={() => setSheet('aiPrivacy')}
            >
              Privacy details
            </button>
          </div>
          <div className="pills" role="group" aria-label="Google Gemini AI">
            <button
              type="button"
              className="pill"
              aria-pressed={geminiChoice === 'yes'}
              onClick={() => setGeminiAllowed(true)}
            >
              Allow
            </button>
            <button
              type="button"
              className="pill"
              aria-pressed={geminiChoice !== 'yes'}
              onClick={() => setGeminiAllowed(false)}
            >
              Off
            </button>
          </div>
        </div>
      </div>

      {/* Offline & Admin */}
      <div className="sec" style={{ padding: 0, overflow: 'hidden' }}>
        <button
          type="button"
          className="item"
          style={{ borderTop: 0, padding: '14px 16px' }}
          onClick={() => setSheet('offline')}
        >
          <div className="grow">
            <div className="t">Offline Scripture</div>
            <div className="sm mut">
              {downloaded ? `${tr.abbreviation} full Bible stored` : 'Passages kept automatically'}
            </div>
          </div>
          <span className="sm mut">{have.toLocaleString()} verses ›</span>
        </button>

        {admin && (
          <button
            type="button"
            className="item"
            style={{ padding: '14px 16px' }}
            onClick={() => setSheet('admin')}
          >
            <div className="grow">
              <div className="t">Owner setup</div>
              <div className="sm mut">Seed starter wells and Scripture translations</div>
            </div>
            <span className="sm mut">{setup === 'running' ? 'Loading…' : 'Admin ›'}</span>
          </button>
        )}
      </div>

      {msg && (
        <p role="status" className="sm mut" style={{ marginTop: 10 }}>
          {msg}
        </p>
      )}

      {supabase && user && (
        <div style={{ marginTop: 14 }}>
          <button
            type="button"
            className="btn"
            style={{ width: '100%' }}
            onClick={() => void supabase?.auth.signOut()}
          >
            Sign out
          </button>
        </div>
      )}

      {/* Sheets */}
      {sheet === 'plan' && (
        <Sheet label="Plan & billing" onClose={() => setSheet(null)}>
          <div className="stack">
            <h2 className="sub">Plan &amp; billing</h2>
            <PlanSummary
              product="tapestry"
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
                setSheet(null);
                setSignIn(true);
              }}
            />
            {billNote && (
              <p role="alert" className="up-error sm">
                {billNote}
              </p>
            )}
          </div>
        </Sheet>
      )}

      {sheet === 'translation' && (
        <Sheet label="Bible translation" onClose={() => setSheet(null)}>
          <div className="stack">
            <h2 className="sub">Bible translation</h2>
            <div className="pills" role="group" aria-label="Bible translation">
              {avail.map((id) => (
                <button
                  key={id}
                  type="button"
                  className="pill"
                  aria-pressed={tr.id === id}
                  onClick={() => void setSetting('translation', id)}
                >
                  {infoOf(id).abbreviation}
                </button>
              ))}
            </div>
            <p className="mut">
              <span className="b">{tr.name}.</span> {tr.description}
            </p>
            <p className="sm mut">{tr.notice}</p>
            <p className="sm mut">
              <a href={tr.licenseUrl} style={{ color: 'var(--tx)' }}>
                Source and license
              </a>
            </p>
            {avail.length < 2 && (
              <p className="sm mut">
                More translations appear here once they have been loaded for this app.
              </p>
            )}
          </div>
        </Sheet>
      )}

      {sheet === 'listening' && (
        <Sheet label="Listening" onClose={() => setSheet(null)}>
          <div className="stack">
            <h2 className="sub">Listening</h2>
            <ListeningSettings
              onSignIn={() => {
                setSheet(null);
                setSignIn(true);
              }}
            />
          </div>
        </Sheet>
      )}

      {sheet === 'together' && (
        <Sheet label="Together" onClose={() => setSheet(null)}>
          <div className="stack">
            <h2 className="sub">Together</h2>
            <p className="mut sm">Share wells with a partner, your family or a small group.</p>
            <TogetherList
              refreshKey={togetherKey}
              onOpen={() => {
                setSheet(null);
                setTogether(true);
              }}
            />
            <button
              type="button"
              className="btn"
              onClick={() => {
                setSheet(null);
                setTogether(true);
              }}
            >
              Create or join a vault
            </button>
          </div>
        </Sheet>
      )}

      {together && (
        <TogetherSheet
          onClose={() => {
            setTogether(false);
            setTogetherKey((k) => k + 1);
          }}
        />
      )}

      {sheet === 'reminders' && (
        <Sheet label="Reminders" onClose={() => setSheet(null)}>
          <div className="stack">
            <h2 className="sub">Reminders</h2>
            <p className="mut">
              Daily reminders and scheduled listening are part of Plus and arrive in the next update.
            </p>
            <RemindersCard />
          </div>
        </Sheet>
      )}

      {sheet === 'aiPrivacy' && (
        <Sheet label="AI privacy choice" onClose={() => setSheet(null)}>
          <div className="stack">
            <h2 className="sub">AI privacy choice</h2>
            <AiPrivacyConsent userId={user?.user.id} />
          </div>
        </Sheet>
      )}

      {sheet === 'offline' && (
        <Sheet label="Offline Scripture" onClose={() => setSheet(null)}>
          <div className="stack">
            <h2 className="sub">Offline</h2>
            <p className="mut">
              {have.toLocaleString()} verses of {tr.abbreviation} are stored on this device
              {downloaded ? ' (the whole Bible)' : ''}. Passages you read are kept automatically.
            </p>
            <div className="row" style={{ flexWrap: 'wrap' }}>
              {supabase && (
                <button
                  type="button"
                  className="btn"
                  disabled={pct !== null || !!downloaded}
                  onClick={async () => {
                    setMsg('');
                    setPct(0);
                    try {
                      await downloadBible(setPct);
                      setMsg(`Done. The whole ${tr.abbreviation} is on this device.`);
                    } catch (e) {
                      setMsg(
                        e instanceof Error
                          ? e.message
                          : 'Download failed. Check your connection and try again.',
                      );
                    }
                    setPct(null);
                  }}
                >
                  {pct !== null ? (
                    `Downloading ${Math.round(pct * 100)}%`
                  ) : downloaded ? (
                    <>
                      <svg
                        width="18"
                        height="18"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.4"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="M5 12.5l4.5 4.5L19 7.5" />
                      </svg>
                      {tr.abbreviation} downloaded
                    </>
                  ) : (
                    `Download the whole ${tr.abbreviation}`
                  )}
                </button>
              )}
              <button
                type="button"
                className="btn"
                onClick={async () => {
                  if (
                    window.confirm(
                      'Remove downloaded Scripture from this device? Your wells and notes are kept.',
                    )
                  ) {
                    await db.verses.clear();
                    for (const t of TRANSLATIONS) await setSetting(`downloaded:${t.id}`, false);
                    setMsg('Offline Scripture removed.');
                  }
                }}
              >
                Remove offline data
              </button>
            </div>
            {msg && (
              <p role="status" className="sm mut">
                {msg}
              </p>
            )}
          </div>
        </Sheet>
      )}

      {sheet === 'admin' && admin && (
        <Sheet label="Owner setup" onClose={() => setSheet(null)}>
          <div className="stack">
            <h2 className="sub">Owner setup</h2>
            <p className="mut">
              Loads the 16 starter wells and the Bible text (World English Bible) into your database.
              Takes a few minutes. Safe to run again.
            </p>
            <button
              type="button"
              className="btn primary"
              disabled={setup === 'running'}
              onClick={async () => {
                setSetup('running');
                try {
                  const r = await api.apiPost<{
                    seeded: { wells: number; passages: number };
                    imported: Array<{
                      translation: string;
                      verses?: number;
                      starterProblems?: string[];
                      error?: string;
                    }>;
                  }>('/v1/tapestry/admin/setup', { enable: true });
                  const ok = r.imported.filter((x) => x.verses);
                  const bad = r.imported.filter((x) => x.error);
                  setSetup(
                    `Loaded ${r.seeded.wells} wells and ${ok.length} translation(s) (${ok
                      .reduce((n, x) => n + (x.verses ?? 0), 0)
                      .toLocaleString()} verses).${
                      bad.length
                        ? ` Problems: ${bad.map((x) => `${x.translation}: ${x.error}`).join('; ')}`
                        : ' Every translation loaded.'
                    }`,
                  );
                } catch (e) {
                  setSetup(e instanceof Error ? e.message : 'Setup failed.');
                }
              }}
            >
              {setup === 'running' ? 'Loading…' : 'Load starter wells and Scripture'}
            </button>
            {setup && setup !== 'running' && (
              <p role="status" className="sm mut">
                {setup}
              </p>
            )}
          </div>
        </Sheet>
      )}

      {signIn && supabase && (
        <Sheet label="Sign in" onClose={() => setSignIn(false)}>
          <SignIn
            supabase={supabase}
            brand="tapestry"
            blurb="Find the passages you need, gather them into wells, and come back to them. New accounts get 7 days of Pro, free."
            onSkip={() => setSignIn(false)}
            google={import.meta.env.VITE_GOOGLE_SIGNIN !== 'off'}
          />
        </Sheet>
      )}
    </div>
  );
}
