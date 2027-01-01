import { AccountSettings } from '@wells/ui';
import { askConfirm } from '@wells/ui';
import { useEffect, useState } from 'react';
import { Camera, Download, Pencil } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Sheet, PlanSummary, openPlans } from '@wells/ui';
import { SignIn, useUser } from '@wells/auth';
import { db, getSetting, setSetting } from '../db';
import { api, apiDownload, apiUpload, authClient, signOutUser } from '../api';
import { downloadBible, enabledTranslations, infoOf } from '../data';
import { useTranslation } from '../tr';
import { Seg } from '../ui';
import { openBillingPortal, usePlanDetails } from '../billing';
import { consumptionOnly } from '../native/consumptionOnly';
import { NativeDiagnostics } from '../native/Diagnostics';
import { TogetherList, TogetherSheet } from './together';
import { ListeningSettings } from './listening';
import { RemindersCard } from './remindersCard';
import { AiPrivacyConsent } from '../components/ai-privacy-consent';
import { TRANSLATIONS } from '@wells/scripture';

// KJV first, followed by the translations already enabled in the WellGems catalogue.
const INITIAL_TRANSLATION_IDS = ['eng-kjv2006', 'engwebp', 'engbsb', 'eng-asv', 'engylt', 'engBBE', 'enggnv', 'engwebu'];

type WellGemsSheet =
  | null
  | 'plan'
  | 'together'
  | 'reminders'
  | 'aiPrivacy'
  | 'listening'
  | 'translation'
  | 'admin';

export function Profile({ theme, setTheme }: { theme: string; setTheme: (t: string) => void }) {
  const user = useUser();
  const tr = useTranslation();
  const planInfo = usePlanDetails();

  const [sheet, setSheet] = useState<WellGemsSheet>(null);
  const [billNote, setBillNote] = useState('');
  const [editingProfile, setEditingProfile] = useState(false);
  const [profileName, setProfileName] = useState('');
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [profileBusy, setProfileBusy] = useState(false);
  const [together, setTogether] = useState(false);
  const [togetherKey, setTogetherKey] = useState(0);
  const [signIn, setSignIn] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<Record<string, number>>({});
  const [downloading, setDownloading] = useState<string | null>(null);
  // Keep the picker responsive immediately; Dexie's live query persists/synchronizes
  // the choice, but a download's frequent progress writes must not delay selection.
  const [translationChoice, setTranslationChoice] = useState(tr.id);
  useEffect(() => { setTranslationChoice(tr.id); }, [tr.id]);
  const chooseTranslation = (id: string) => {
    setTranslationChoice(id);
    void setSetting('translation', id).catch(() => {
      setMsg('Could not save that translation choice. Please try again.');
    });
  };
  const [msg, setMsg] = useState('');
  const [admin, setAdmin] = useState(false);
  const [setup, setSetup] = useState('');
  const [avail, setAvail] = useState<string[]>(INITIAL_TRANSLATION_IDS);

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
    let live = true;
    // Restore the last-known translation list from IndexedDB immediately on remount,
    // then refresh it from the API. Avoid briefly showing only the first fallback item.
    void getSetting<string[]>('enabledTranslations', INITIAL_TRANSLATION_IDS).then((saved) => {
      // A legacy one-item WEB bootstrap value is not the full translation catalogue.
      if (live && saved.length > 1) {
        const ordered = ['eng-kjv2006', ...TRANSLATIONS.map((t) => t.id).filter((id) => id !== 'eng-kjv2006')].filter((id) => saved.includes(id));
        if (ordered.length > 1) setAvail(ordered);
      }
    });
    void enabledTranslations().then((ids) => {
      if (live && ids.length > 1) {
        const ordered = ['eng-kjv2006', ...TRANSLATIONS.map((t) => t.id).filter((id) => id !== 'eng-kjv2006')].filter((id) => ids.includes(id));
        setAvail(ordered);
      }
    });
    return () => { live = false; };
  }, [user?.user.id]);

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

  const downloadSettings = useLiveQuery(() => db.settings.toArray(), [], []);
  const fullyDownloaded = (id: string) => downloadSettings?.some((entry) => entry.key === `downloaded:${id}` && entry.value === true) ?? false;
  const startTranslationDownload = async (id: string) => {
    if (downloading || fullyDownloaded(id)) return;
    if (!authClient) { setMsg('Sign in to download a complete Bible for offline use.'); return; }
    setMsg(''); setDownloading(id); setDownloadProgress((current) => ({ ...current, [id]: 0 }));
    try {
      await downloadBible((value) => setDownloadProgress((current) => ({ ...current, [id]: value })), id);
      setDownloadProgress((current) => { const next = { ...current }; delete next[id]; return next; });
    } catch (error) {
      setMsg(error instanceof Error ? error.message : `Could not download ${infoOf(id).abbreviation}. Check your connection and try again.`);
    } finally { setDownloading(null); }
  };

  const email = user?.user.email ?? '';
  const displayName = user?.user.name ?? (email.includes('@') ? email.split('@')[0] : 'Reader');
  const monogram = displayName.trim().charAt(0).toUpperCase() || 'T';

  useEffect(() => {
    let live = true;
    let objectUrl: string | null = null;
    if (user) {
      void apiDownload('/v1/avatar').then((blob) => {
        if (!live) return;
        objectUrl = URL.createObjectURL(blob);
        setAvatarUrl(objectUrl);
      }).catch(() => { if (live) setAvatarUrl(user.user.image ?? null); });
    } else setAvatarUrl(null);
    return () => { live = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [user?.user.id, user?.user.image]);

  const saveProfile = async () => {
    if (!user) return;
    setProfileBusy(true); setMsg('');
    try {
      const { error } = await authClient.updateUser({ name: profileName.trim() });
      if (error) throw new Error(error.message ?? 'Could not update your profile.');
      setEditingProfile(false);
      setMsg('Profile updated.');
    } catch (error) { setMsg(error instanceof Error ? error.message : 'Could not update your profile.'); }
    finally { setProfileBusy(false); }
  };
  const uploadAvatar = async (file?: File) => {
    if (!file || !user) return;
    setProfileBusy(true); setMsg('');
    try {
      await apiUpload('/v1/avatar', file);
      const blob = await apiDownload('/v1/avatar');
      setAvatarUrl(URL.createObjectURL(blob));
      setMsg('Profile photo updated.');
    } catch (error) { setMsg(error instanceof Error ? error.message : 'Could not upload your profile photo.'); }
    finally { setProfileBusy(false); }
  };
  const planName = String(planInfo?.paidPlan ?? planInfo?.plan ?? 'free').toUpperCase();

  return (
    <div className="screen">
      <h1 className="sr-only">Profile</h1>

      {/* Profile & Plan Card */}
      <div className="sec stack wellsgem-profile-card" style={{ marginTop: 18 }}>
        <div className="row between" style={{ alignItems: 'flex-start' }}>
          <div className="row" style={{ alignItems: 'center', minWidth: 0 }}>
            <label className="wellsgem-profile-avatar" title={user ? 'Change profile photo' : undefined}>
              {avatarUrl ? <img src={avatarUrl} alt="Profile" /> : <span>{monogram}</span>}
              {authClient && user && <><span className="wellsgem-avatar-camera"><Camera size={11} /></span><input type="file" accept="image/*" aria-label="Upload profile picture" disabled={profileBusy} onChange={(e) => void uploadAvatar(e.target.files?.[0])} /></>}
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
                  : 'You can use WellGems without an account. Sign in to keep your activity across devices.'}
              </p>
            </div>
          </div>
        </div>

        {authClient && user && <button type="button" className="btn wellsgem-profile-edit" onClick={() => { setProfileName(displayName); setEditingProfile((v) => !v); }}><Pencil size={13} />{editingProfile ? 'Close editor' : 'Edit profile'}</button>}
        {editingProfile && <AccountSettings onSaved={(name) => void authClient?.updateUser({ name })} />}
        <div className="row" style={{ flexWrap: 'wrap', marginTop: 4, justifyContent: 'center' }}>
          {!user && authClient && (
            <button type="button" className="btn primary" onClick={() => setSignIn(true)}>
              Sign in or create an account
            </button>
          )}
          <button type="button" className="btn" onClick={() => setSheet('plan')}>
            Plan &amp; billing
          </button>
        </div>

        {!user && !authClient && (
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

      {/* Owner tools remain separate; offline downloads now live beside each translation. */}
      {admin && (
        <div className="sec" style={{ padding: 0, overflow: 'hidden' }}>
          <button type="button" className="item" style={{ borderTop: 0, padding: '14px 16px' }} onClick={() => setSheet('admin')}>
            <div className="grow">
              <div className="t">Owner setup</div>
              <div className="sm mut">Seed starter wells and Scripture translations</div>
            </div>
            <span className="sm mut">{setup === 'running' ? 'Loading…' : 'Admin ›'}</span>
          </button>
        </div>
      )}

      {msg && (
        <p role="status" className="sm mut" style={{ marginTop: 10 }}>
          {msg}
        </p>
      )}

      <div className="sec" style={{ padding: 0, overflow: 'hidden', marginTop: 14 }}>
        <a
          className="item"
          style={{ borderTop: 0, padding: '14px 16px', textDecoration: 'none' }}
          href="mailto:support@wellgems.app"
        >
          <div className="grow">
            <div className="t">Help &amp; support</div>
            <div className="sm mut">Questions or billing help — a human replies</div>
          </div>
          <span className="sm mut">support@wellgems.app ›</span>
        </a>
      </div>

      {authClient && user && (
        <div style={{ marginTop: 14 }}>
          <button
            type="button"
            className="btn"
            style={{ width: '100%' }}
            onClick={() => void signOutUser()}
          >
            Sign out
          </button>
        </div>
      )}

      <NativeDiagnostics />

      {/* Sheets */}
      {sheet === 'plan' && (
        <Sheet label={consumptionOnly() ? 'Plan' : 'Plan & billing'} onClose={() => setSheet(null)}>
          <div className="stack">
            <h2 className="sub">{consumptionOnly() ? 'Plan' : 'Plan & billing'}</h2>
            {consumptionOnly() ? (
              // D19: the Android shell is consumption-only — plan status, no checkout/portal/steering.
              <p className="up-note sm">
                You are on the {planInfo?.paidPlan ?? planInfo?.plan ?? 'free'} plan. Everything included with your plan works in this app.
              </p>
            ) : (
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
            )}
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
            <p className="sm mut">Choose a translation. Download any complete Bible to keep its text available offline on this device. Audio is saved separately, from the player.</p>
            <div className="wellsgem-translation-grid" role="group" aria-label="Bible translations">
              {avail.map((id) => {
                const complete = fullyDownloaded(id);
                const savedOffset = Number(downloadSettings?.find((entry) => entry.key === `download-offset:${id}`)?.value) || 0;
                const progress = downloadProgress[id] ?? (savedOffset > 0 ? Math.min(1, savedOffset / 31102) : undefined);
                const active = downloading === id;
                return (
                  <div className="wellsgem-translation-option" key={id}>
                    <div className="wellsgem-translation-actions">
                      <button type="button" className="pill wellsgem-translation-pill" aria-pressed={translationChoice === id} onClick={() => chooseTranslation(id)}>
                        {infoOf(id).abbreviation}
                      </button>
                      {!complete && (
                        <button type="button" className="wellsgem-translation-download" aria-label={active ? `Downloading ${infoOf(id).name}` : `Download ${infoOf(id).name}`} title={active ? 'Downloading' : 'Download for offline use'} disabled={!!downloading} onClick={() => void startTranslationDownload(id)}>
                          {active ? <span className="wellsgem-download-spinner" aria-hidden="true" /> : <Download size={15} />}
                        </button>
                      )}
                    </div>
                    {(active || (progress !== undefined && progress > 0)) && <div className="wellsgem-download-progress" role="progressbar" aria-label={`Downloading ${infoOf(id).name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((progress ?? 0) * 100)}><i style={{ width: `${Math.round((progress ?? 0) * 100)}%` }} /></div>}
                  </div>
                );
              })}
            </div>
            <p className="mut">
              <span className="b">{infoOf(translationChoice).name}.</span> {infoOf(translationChoice).description}
            </p>
            <p className="sm mut">{infoOf(translationChoice).notice}</p>
            <p className="sm mut">
              <a href={infoOf(translationChoice).licenseUrl} style={{ color: 'var(--tx)' }}>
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

      {sheet === 'admin' && admin && (
        <Sheet label="Owner setup" onClose={() => setSheet(null)}>
          <div className="stack">
            <h2 className="sub">Owner setup</h2>
            <p className="mut">
              Loads the 16 starter wells and all four reviewed Bible translations into your database.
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
              {setup === 'running' ? 'Loading…' : 'Load starter wells and all four translations'}
            </button>
            {setup && setup !== 'running' && (
              <p role="status" className="sm mut">
                {setup}
              </p>
            )}
          </div>
        </Sheet>
      )}

      {signIn && authClient && (
        <Sheet label="Sign in" onClose={() => setSignIn(false)}>
          <SignIn
            auth={authClient}
            brand="WellGems"
            blurb="Find the passages you need, gather them into wells, and come back to them. New accounts get 7 days of Pro, free."
            onSkip={() => setSignIn(false)}
            google={import.meta.env.VITE_GOOGLE_SIGNIN !== 'off'}
          />
        </Sheet>
      )}
    </div>
  );
}
