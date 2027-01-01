import { NotificationBell } from '@wells/ui';
import { lazy, Suspense, useEffect, useState, useCallback } from 'react';
import { isThemeChoice, readThemeMirror, writeThemeMirror } from './themeMirror';
import { useLiveQuery } from 'dexie-react-hooks';
import { Sheet, PlanHost, useBackLayer, withViewTransition } from '@wells/ui';
import { AuthContext, SignIn, useSession, WellGemsOnboarding } from '@wells/auth';
import { authClient } from './api';
import { openBillingPortal, planStore, startCheckout } from './billing';
import { AmbientHost } from './views/ambient';
import { db, getSetting, setSetting } from './db';
import { flush, setToast } from './activity';
import { usePlayer } from './audio';
import { Icon } from './ui';
import { NavCtx, type Nav, type Overlay } from './nav';
import { applyJourneyPreviewParam } from './journeys';
import { startPrefsSync } from './sync';
import { consumptionOnly } from './native/consumptionOnly';
import { isNativeShell } from './native/capacitor';

// Keep the application shell small on startup. Each tab and secondary screen is
// loaded only when first opened, rather than parsing every feature before Home paints.

// Chunk loads can fail transiently, or persistently when the service worker's
// precache holds a poisoned entry (reloads then serve the same bad chunk).
// Retry once; if it still fails, purge Cache Storage + unregister the SW and
// cache-busted reload (guarded to once per 5 min) so fresh chunks load.
async function purgeAndReload(): Promise<boolean> {
  const k = 'wellgems-chunk-purge';
  const last = Number(sessionStorage.getItem(k) || 0);
  if (Date.now() - last < 5 * 60 * 1000) return false;
  sessionStorage.setItem(k, String(Date.now()));
  try { const keys = await caches.keys(); await Promise.all(keys.map((key) => caches.delete(key))); } catch { /* ignore */ }
  try { const regs = await navigator.serviceWorker?.getRegistrations(); await Promise.all((regs || []).map((r) => r.unregister())); } catch { /* ignore */ }
  const url = new URL(location.href); url.searchParams.set('v', String(Date.now()));
  location.replace(url.toString());
  return true;
}
function lazyRetry<T>(load: () => Promise<T>): Promise<T> {
  return load().catch(() => new Promise<T>((res, rej) =>
    setTimeout(() => load().then(res, (e) => { void purgeAndReload().then((reloading) => { if (!reloading) rej(e); }); }), 600)));
}
window.addEventListener('vite:preloadError', (e) => { e.preventDefault(); void purgeAndReload(); });
const Home = lazy(() => lazyRetry(() => import('./views/home').then((m) => ({ default: m.Home })))) ;
const Wells = lazy(() => lazyRetry(() => import('./views/wells').then((m) => ({ default: m.Wells })))) ;
const WellDetail = lazy(() => lazyRetry(() => import('./views/wells').then((m) => ({ default: m.WellDetail })))) ;
const SaveSheet = lazy(() => lazyRetry(() => import('./views/wells').then((m) => ({ default: m.SaveSheet })))) ;
const NewWellSheet = lazy(() => lazyRetry(() => import('./views/wells').then((m) => ({ default: m.NewWellSheet })))) ;
const Activity = lazy(() => lazyRetry(() => import('./views/activity').then((m) => ({ default: m.Activity })))) ;
const Search = lazy(() => lazyRetry(() => import('./views/search').then((m) => ({ default: m.Search })))) ;
const PassageView = lazy(() => lazyRetry(() => import('./views/passage').then((m) => ({ default: m.PassageView })))) ;
const Memorize = lazy(() => lazyRetry(() => import('./views/passage').then((m) => ({ default: m.Memorize })))) ;
const MiniPlayer = lazy(() => lazyRetry(() => import('./views/player').then((m) => ({ default: m.MiniPlayer })))) ;
const PlayerView = lazy(() => lazyRetry(() => import('./views/player').then((m) => ({ default: m.PlayerView })))) ;
const Profile = lazy(() => lazyRetry(() => import('./views/profile').then((m) => ({ default: m.Profile })))) ;
const JourneysScreen = lazy(() => lazyRetry(() => import('./views/journeys').then((m) => ({ default: m.JourneysScreen })))) ;
const JourneyDetail = lazy(() => lazyRetry(() => import('./views/journeys').then((m) => ({ default: m.JourneyDetail })))) ;
const JourneyDayView = lazy(() => lazyRetry(() => import('./views/journeys').then((m) => ({ default: m.JourneyDayView })))) ;
const ViewFallback = () => <div className="wellsgem-view-loading" role="status" aria-label="Loading" />;

type Tab = 'home' | 'wells' | 'activity' | 'profile';
const TABS: Array<[Tab, string]> = [['home', 'Home'], ['wells', 'Wells'], ['activity', 'Activity'], ['profile', 'Profile']];

function Onboarding({ onDone }: { onDone: () => void }) {
  const [signIn, setSignIn] = useState(false);
  const finish = async () => { await setSetting('onboarded', true); onDone(); };
  if (signIn) return <Sheet label="Sign in" onClose={() => void finish()}><SignIn auth={authClient} brand="WellGems" blurb="Back up your Wells, notes and thread across devices." onSkip={() => void finish()} google={import.meta.env.VITE_GOOGLE_SIGNIN !== 'off'} /></Sheet>;
  return (
    <Sheet label="Welcome to WellGems" className="wellsgem-onboarding" onClose={() => void finish()}>
      <WellGemsOnboarding
        onPinWells={(ids) => { void setSetting('pinnedWells', ids); if (ids[0]) void setSetting('currentWell', ids[0]); }}
        onRhythm={(days, remindAt) => {
          void setSetting('targetDays', days); void setSetting('pendingTargetDays', days);
          void import('./api').then(({ api }) => api.apiPost('/v1/tapestry/target', { days })).then(() => db.settings.delete('pendingTargetDays')).catch(() => {});
          if (remindAt) void import('./reminders').then(({ saveReminderPrefs, deviceZone }) => import('@wells/core').then(({ DEFAULT_REMINDERS }) =>
            saveReminderPrefs({ ...DEFAULT_REMINDERS, tz: deviceZone(), categories: { ...DEFAULT_REMINDERS.categories, daily: { enabled: true, times: [remindAt], days: [0,1,2,3,4,5,6] } } })));
        }}
        onFirstListen={(wellId) => {
          void (async () => {
            const [{ wellView, loadPassage }, { player, unlockAudio }] = await Promise.all([import('./data'), import('./audio')]);
            unlockAudio();
            const w = await wellView(wellId); if (!w?.items[0]) return;
            const passage = await loadPassage(w.items[0].key);
            if (!passage) return;
            player.play([{ key: passage.key, title: passage.title, text: passage.text, wellId: w.id, wellName: w.name, index: 0 }]);
          })();
        }}
        onSync={() => setSignIn(true)}
        onSignIn={() => setSignIn(true)}
        onDone={() => void finish()}
      />
    </Sheet>
  );
}
/** One browser-history entry per open overlay, so Back closes them one at a time. */
function BackLayer({ onClose }: { onClose: () => void }) { useBackLayer(true, () => withViewTransition(onClose)); return null; }

export function App() {
  const { session } = useSession(authClient); const [tab, setTab] = useState<Tab>('home'); const [stack, setStack] = useState<Overlay[]>([]); const [saving, setSaving] = useState<string[] | null>(null); const [newWell, setNewWell] = useState(false); const [toast, setToastMsg] = useState('');
  const theme = useLiveQuery(() => getSetting('theme', 'light'), [], readThemeMirror()); const onboarded = useLiveQuery(() => getSetting<boolean | null>('onboarded', null), [], undefined); const pl = usePlayer();
  // A first database read that never answers must not leave the splash up for ever
  // (the Finishora spike hit a stuck splash on a real phone): after a few seconds
  // the app renders with its defaults instead.
  const [bootTimedOut, setBootTimedOut] = useState(false);
  useEffect(() => { const t = setTimeout(() => setBootTimedOut(true), 8000); return () => clearTimeout(t); }, []);
  // First launch in the Android shell: honest PWA-migration copy (the web app's Wells
  // and notes live in the browser's storage and do not auto-migrate).
  const [nativeWelcome, setNativeWelcome] = useState(() => isNativeShell() && localStorage.getItem('wellgems-native-welcomed') !== '1');
  const say = useCallback((m: string) => { setToastMsg(m); setTimeout(() => setToastMsg(''), 2200); }, []);
  useEffect(() => { setToast(say); const f = () => void flush(); window.addEventListener('online', f); document.addEventListener('visibilitychange', f); void flush(); return () => { window.removeEventListener('online', f); document.removeEventListener('visibilitychange', f); }; }, [say, session]);
  useEffect(() => { const t = theme === 'system' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : theme; document.documentElement.dataset.theme = t; if (isThemeChoice(theme)) writeThemeMirror(theme); document.querySelector('meta[name=theme-color]')?.setAttribute('content', t === 'light' ? '#F8F4EC' : t === 'field' ? '#6b1e3f' : '#1A1714'); }, [theme]);
  const nav: Nav = { go: (o) => withViewTransition(() => setStack((s) => [...s, o])), back: () => withViewTransition(() => setStack((s) => s.slice(0, -1))), save: setSaving, newWell: () => setNewWell(true), toast: say, tab: (t) => withViewTransition(() => { setStack([]); setTab(t); }) };
  useEffect(() => { applyJourneyPreviewParam(); return startPrefsSync(); }, []); // journeys and pinned wells follow the person between devices
  // D19: in the shell PlanHost (plans/checkout/portal) is not mounted at all; the plan
  // store still runs so entitlements earned elsewhere simply work.
  useEffect(() => { if (consumptionOnly()) return planStore.start(); }, []);
  const top = stack[stack.length - 1];
  // The phone's Back button: closes the top overlay (a passage, a well, the player...), then returns Home from another tab. Only from Home with nothing open does it leave the app.
  useBackLayer(tab !== 'home', () => withViewTransition(() => setTab('home')));
  if (onboarded === undefined && !bootTimedOut) return <div className="wellsgem-splash" role="status"><img className="wellsgem-splash-mark" src="/icons/wellsgem-icon-512.png" alt="" aria-hidden="true" /><strong>WellGems</strong><span>A quiet place to return to scripture.</span></div>;
  return (
    <AuthContext.Provider value={session}><NavCtx.Provider value={nav}>
      <div className="app">
        <nav className="tabs" aria-label="Primary">{TABS.map(([id, label]) => <button key={id} aria-current={!top && tab === id ? 'page' : undefined} onClick={() => nav.tab(id)}><Icon n={label} />{label}</button>)}</nav>
        <div className="main" style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, position: 'relative' }}>
          <header className="wellsgem-topbar"><span>WellGems</span><NotificationBell /></header>
          {!consumptionOnly() && <PlanHost product="tapestry" store={planStore} checkout={startCheckout} portal={openBillingPortal} />}
          {nativeWelcome && (
            <div className="wellgems-native-welcome" role="status">
              <span>Welcome to the Android app. Your Wells, notes and thread sync when you sign in, but anything saved only in the web app on this phone doesn’t move over by itself. Nothing was deleted from the web app.</span>
              <button type="button" className="btn" onClick={() => { localStorage.setItem('wellgems-native-welcomed', '1'); setNativeWelcome(false); }}>Got it</button>
            </div>
          )}
          <AmbientHost />
          <Suspense fallback={<ViewFallback />}>
            {tab === 'home' && <Home />}{tab === 'wells' && <Wells />}{tab === 'activity' && <Activity />}{tab === 'profile' && <Profile theme={theme} setTheme={(t) => void setSetting('theme', t)} />}
          </Suspense>
          {pl.queue.length > 0 && top?.t !== 'player' && <Suspense fallback={null}><MiniPlayer onOpen={() => nav.go({ t: 'player' })} /></Suspense>}
        </div>
        {stack.map((_, i) => <BackLayer key={i} onClose={() => setStack((s) => s.slice(0, -1))} />)}
        {top && <div className="overlay" role="region" aria-label={top.t}>
          <Suspense fallback={<ViewFallback />}>
            {top.t === 'search' && <Search />}{top.t === 'well' && <WellDetail id={top.id} />}{top.t === 'passage' && <PassageView k={top.key} wellId={top.wellId} reflectOnOpen={top.reflectOnOpen} />}{top.t === 'memorize' && <Memorize k={top.key} />}{top.t === 'player' && <PlayerView />}{top.t === 'journeys' && <JourneysScreen />}{top.t === 'journey' && <JourneyDetail id={top.id} />}{top.t === 'journeyDay' && <JourneyDayView id={top.id} day={top.day} />}
          </Suspense>
        </div>}
        {saving && <Suspense fallback={<ViewFallback />}><SaveSheet keys={saving} onClose={() => setSaving(null)} /></Suspense>}{newWell && <Suspense fallback={<ViewFallback />}><NewWellSheet onClose={() => setNewWell(false)} /></Suspense>}
        {onboarded === null && <Onboarding onDone={() => void db.settings.get('onboarded')} />}
        {toast && <div className="toast" role="status">{toast}</div>}
      </div>
    </NavCtx.Provider></AuthContext.Provider>
  );
}
