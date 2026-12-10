import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  BookOpenCheck,
  Download,
  Headphones,
  Palette,
  Shield,
  Sparkles,
  Users,
  Volume2,
  Wrench,
} from 'lucide-react';
import {
  Sheet,
  PlanSummary,
  openPlans,
  SettingsSection,
  SettingsRow,
  SegmentedPill,
  ToggleSwitch,
} from '@wells/ui';
import { SignIn, useUser } from '@wells/auth';
import { TRANSLATIONS } from '@wells/scripture';
import { db, getSetting, setSetting } from '../db';
import { api, supabase } from '../api';
import { downloadBible, enabledTranslations, infoOf } from '../data';
import { useTranslation } from '../tr';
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

const TAPESTRY_THEMES: Array<{ value: string; label: string }> = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'field', label: 'Colour' },
];

export function Profile({ theme, setTheme }: { theme: string; setTheme: (t: string) => void }) {
  const user = useUser();
  const tr = useTranslation();
  const planInfo = usePlanDetails();

  const [sheet, setSheet] = useState<TapestrySheet>(null);
  const [billNote, setBillNote] = useState('');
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

  const email = user?.user.email ?? 'Local device only';
  const displayName =
    (user?.user.user_metadata as { full_name?: string; name?: string } | undefined)?.full_name ??
    (user?.user.user_metadata as { full_name?: string; name?: string } | undefined)?.name ??
    (email.includes('@') ? email.split('@')[0] : 'Reader');
  const monogram = displayName.trim().charAt(0).toUpperCase() || 'T';
  const planBadge = String(planInfo?.paidPlan ?? planInfo?.plan ?? 'free').toUpperCase();

  return (
    <div className="screen settings-page wells-stagger">
      <h1 className="h1">Profile</h1>

      {/* Zone 1: Profile & Plan Header */}
      <div className="card stack settings-profile-card">
        <div className="settings-identity">
          <div className="settings-avatar" aria-hidden="true">
            {monogram}
          </div>
          <div className="settings-identity-meta">
            <div className="settings-identity-top">
              <strong className="settings-identity-name">{displayName}</strong>
              <span className="settings-plan-pill">{planBadge}</span>
            </div>
            <p className="hint settings-identity-sub">
              {user
                ? `${email} · Activity follows you across devices`
                : 'You can use Tapestry without an account. Sign in to keep your activity across devices.'}
            </p>
          </div>
        </div>

        <div className="settings-header-actions">
          {!user && supabase && (
            <button
              type="button"
              className="settings-pill-btn wells-pressable"
              onClick={() => setSignIn(true)}
            >
              Sign in or create an account
            </button>
          )}
          <button
            type="button"
            className="settings-pill-btn wells-pressable"
            onClick={() => setSheet('plan')}
          >
            Plan & billing
          </button>
        </div>

        {!user && !supabase && (
          <p className="sm mut">Account sign-in is not connected on this copy of the app.</p>
        )}
      </div>

      {/* Zone 2: Appearance */}
      <SettingsSection title="Appearance" description="Choose the room look for your reading space.">
        <div className="settings-theme-box">
          <span className="settings-theme-label">
            <Palette size={18} aria-hidden="true" />
            <span>Look</span>
          </span>
          <SegmentedPill
            label="Theme"
            value={theme}
            options={TAPESTRY_THEMES}
            onChange={(next) => setTheme(next)}
          />
        </div>
      </SettingsSection>

      {/* Zone 3: Scripture, Listening, Together & AI */}
      <SettingsSection title="Scripture, Listening & Together">
        <SettingsRow
          icon={<BookOpenCheck size={18} />}
          label="Bible translation"
          description={tr.name}
          value={tr.abbreviation}
          chevron
          onClick={() => setSheet('translation')}
        />
        <SettingsRow
          icon={<Headphones size={18} />}
          label="Listening"
          description="Natural or phone voice, narration & speed"
          value="Audio"
          chevron
          onClick={() => setSheet('listening')}
        />
        <SettingsRow
          icon={<Users size={18} />}
          label="Together"
          description="Share wells with a partner, family or small group"
          value="Vaults"
          chevron
          onClick={() => setSheet('together')}
        />
        <SettingsRow
          icon={<Volume2 size={18} />}
          label="Reminders"
          description="Daily Scripture, journeys, memorisation & reflection"
          value="Schedule"
          chevron
          onClick={() => setSheet('reminders')}
        />
        <div className="settings-inline-toggle">
          <ToggleSwitch
            id="tapestry-gemini-toggle"
            checked={geminiChoice === 'yes'}
            onChange={setGeminiAllowed}
            label="Google Gemini AI"
            description="Allow sending passages & prompts to Gemini for AI features."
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

      {/* Zone 4: Offline Data, Admin & Session */}
      <SettingsSection title="Offline & Session">
        <SettingsRow
          icon={<Download size={18} />}
          label="Offline Scripture"
          description={downloaded ? `${tr.abbreviation} full Bible stored` : 'Passages kept automatically'}
          value={`${have.toLocaleString()} verses`}
          chevron
          onClick={() => setSheet('offline')}
        />
        {admin && (
          <SettingsRow
            icon={<Wrench size={18} />}
            label="Owner setup"
            description="Seed starter wells and Scripture translations"
            value={setup === 'running' ? 'Loading…' : 'Admin'}
            chevron
            onClick={() => setSheet('admin')}
          />
        )}
        {msg && (
          <p role="status" className="sm mut">
            {msg}
          </p>
        )}
      </SettingsSection>

      {supabase && user && (
        <div className="settings-signout-wrap">
          <button
            type="button"
            className="settings-pill-btn settings-pill-btn--signout wells-pressable"
            onClick={() => void supabase?.auth.signOut()}
          >
            Sign out
          </button>
        </div>
      )}

      {/* Modals / Sheets */}
      {sheet === 'plan' && (
        <Sheet label="Plan & billing" onClose={() => setSheet(null)}>
          <div className="stack">
            <h2 className="sub">Plan & billing</h2>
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
            <div className="settings-sheet-head">
              <Sparkles size={18} aria-hidden="true" />
              <h2 className="sub">AI privacy choice</h2>
            </div>
            <ToggleSwitch
              id="sheet-tapestry-gemini-toggle"
              checked={geminiChoice === 'yes'}
              onChange={setGeminiAllowed}
              label="Allow Google Gemini on this device"
              description="Toggle on or off anytime."
            />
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
