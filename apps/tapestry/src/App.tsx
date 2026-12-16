import { lazy, Suspense, useEffect, useState, useCallback } from 'react';
import { isThemeChoice, readThemeMirror, writeThemeMirror } from './themeMirror';
import { useLiveQuery } from 'dexie-react-hooks';
import { Sheet, PlanHost, useBackLayer, withViewTransition } from '@wells/ui';
import { AuthContext, useSession } from '@wells/auth';
import { authClient } from './api';
import { openBillingPortal, planStore, startCheckout } from './billing';
import { AmbientHost } from './views/ambient';
import { db, getSetting, setSetting } from './db';
import { flush, setToast } from './activity';
import { usePlayer } from './audio';
import { Icon, Seg } from './ui';
import { NavCtx, type Nav, type Overlay } from './nav';
import { applyJourneyPreviewParam, refreshServerJourneys } from './journeys';
import { startPrefsSync } from './sync';
import { idleReadingFonts } from './fonts';
import { Home } from './views/home';
import { MiniPlayer } from './views/player';
import { CHIP_TO_WELL, TOPIC_CHIPS } from '@wells/scripture';

// Non-Home views load only when opened, so the first screen arrives with the smallest possible bundle.
// MiniPlayer stays eager (it sits on every tab); everything else arrives in its own chunk.
const Wells = lazy(() => import('./views/wells').then((m) => ({ default: m.Wells })));
const WellDetail = lazy(() => import('./views/wells').then((m) => ({ default: m.WellDetail })));
const SaveSheet = lazy(() => import('./views/wells').then((m) => ({ default: m.SaveSheet })));
const NewWellSheet = lazy(() => import('./views/wells').then((m) => ({ default: m.NewWellSheet })));
const Activity = lazy(() => import('./views/activity').then((m) => ({ default: m.Activity })));
const Search = lazy(() => import('./views/search').then((m) => ({ default: m.Search })));
const PassageView = lazy(() => import('./views/passage').then((m) => ({ default: m.PassageView })));
const Memorize = lazy(() => import('./views/passage').then((m) => ({ default: m.Memorize })));
const PlayerView = lazy(() => import('./views/player').then((m) => ({ default: m.PlayerView })));
const Profile = lazy(() => import('./views/profile').then((m) => ({ default: m.Profile })));
const JourneysScreen = lazy(() => import('./views/journeys').then((m) => ({ default: m.JourneysScreen })));
const JourneyDetail = lazy(() => import('./views/journeys').then((m) => ({ default: m.JourneyDetail })));
const JourneyDayView = lazy(() => import('./views/journeys').then((m) => ({ default: m.JourneyDayView })));

/** A quiet placeholder while a lazily loaded view arrives, so the layout never jumps. */
function ViewLoading() {
  return <div className="view-loading wells-fade-in" role="status" aria-label="Loading"><span className="view-loading-mark" aria-hidden /></div>;
}

type Tab = 'home' | 'wells' | 'activity' | 'profile';
const TABS: Array<[Tab, string]> = [['home', 'Home'], ['wells', 'Wells'], ['activity', 'Activity'], ['profile', 'Profile']];

function Onboarding({ onDone }: { onDone: () => void }) {
  const [topic, setTopic] = useState<string>('Courage'); const [mins, setMins] = useState<'3' | '5' | '10'>('5'); const [reflect, setReflect] = useState<'scripture' | 'reflect'>('reflect');
  return (
    <Sheet label="Welcome to Tapestry" className="tapestry-onboarding" onClose={() => void setSetting('onboarded', true)}>
      <p className="label">A QUIET PLACE TO RETURN TO SCRIPTURE</p>
      <h2>Return to the text.</h2>
      <p className="mut">Choose a theme and a little time. We’ll prepare a place to begin; you can change everything later.</p>
      <div className="pills">{TOPIC_CHIPS.map((t) => <button key={t} className="pill" aria-pressed={topic === t} onClick={() => setTopic(t)}>{t}</button>)}</div>
      <div><div className="label" style={{ marginBottom: 6 }}>How long do you usually have?</div><Seg label="Listening time" value={mins} onChange={setMins} options={[['3', '3 min'], ['5', '5 min'], ['10', '10 min']]} /></div>
      <div><div className="label" style={{ marginBottom: 6 }}>After each passage</div><Seg label="After the passage" value={reflect} onChange={setReflect} options={[['scripture', 'Scripture only'], ['reflect', 'Add a reflection']]} /></div>
      <p className="sm mut">Scripture text starts as the World English Bible. You can change translation in Profile. No account is needed to start.</p>
      <button className="btn primary big" onClick={async () => { await setSetting('currentWell', CHIP_TO_WELL[topic]); await setSetting('listenMinutes', Number(mins)); await setSetting('after', reflect); await setSetting('onboarded', true); onDone(); }}>Start listening</button>
    </Sheet>
  );
}
/** One browser-history entry per open overlay, so Back closes them one at a time. */
function BackLayer({ onClose }: { onClose: () => void }) { useBackLayer(true, () => withViewTransition(onClose)); return null; }

export function App() {
  const { session } = useSession(authClient); const [tab, setTab] = useState<Tab>('home'); const [stack, setStack] = useState<Overlay[]>([]); const [saving, setSaving] = useState<string[] | null>(null); const [newWell, setNewWell] = useState(false); const [toast, setToastMsg] = useState('');
  const theme = useLiveQuery(() => getSetting('theme', 'light'), [], readThemeMirror()); const onboarded = useLiveQuery(() => getSetting<boolean | null>('onboarded', null), [], undefined); const pl = usePlayer();
  const say = useCallback((m: string) => { setToastMsg(m); setTimeout(() => setToastMsg(''), 2200); }, []);
  useEffect(() => { setToast(say); const f = () => void flush(); window.addEventListener('online', f); document.addEventListener('visibilitychange', f); void flush(); return () => { window.removeEventListener('online', f); document.removeEventListener('visibilitychange', f); }; }, [say, session]);
  useEffect(() => { const t = theme === 'system' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : theme; document.documentElement.dataset.theme = t; if (isThemeChoice(theme)) writeThemeMirror(theme); document.querySelector('meta[name=theme-color]')?.setAttribute('content', t === 'light' ? '#F8F4EC' : t === 'field' ? '#6b1e3f' : '#1A1714'); }, [theme]);
  const nav: Nav = { go: (o) => withViewTransition(() => setStack((s) => [...s, o])), back: () => withViewTransition(() => setStack((s) => s.slice(0, -1))), save: setSaving, newWell: () => setNewWell(true), toast: say, tab: (t) => withViewTransition(() => { setStack([]); setTab(t); }) };
  useEffect(() => { applyJourneyPreviewParam(); return startPrefsSync(); }, []); // journeys and pinned wells follow the person between devices
  useEffect(() => { void refreshServerJourneys(); }, [session?.user?.id]); // fetch the journeys the owner has approved (spec §3.5)
  useEffect(() => { idleReadingFonts(); }, []); // Inter is all that loads at start; Literata follows on the first idle moment, for the verse on Home
  const top = stack[stack.length - 1];
  // The phone's Back button: closes the top overlay (a passage, a well, the player...), then returns Home from another tab. Only from Home with nothing open does it leave the app.
  useBackLayer(tab !== 'home', () => withViewTransition(() => setTab('home')));
  if (onboarded === undefined) return <div className="tapestry-splash" role="status"><svg className="tapestry-splash-mark" viewBox="0 0 64 64" aria-hidden="true"><path d="M32 5C16 19 9 29 9 39c0 9 8 15 23 25 15-10 23-16 23-25C55 29 48 19 32 5z" fill="none" stroke="#6C536C" strokeWidth="3"/><path d="M32 11v46M18 26c9 4 19 4 28 0M14 39c11 5 25 5 36 0" fill="none" stroke="#C39562" strokeWidth="3" strokeLinecap="round"/></svg><strong>tapestry</strong><span>A quiet place to return to scripture.</span></div>;
  return (
    <AuthContext.Provider value={session}><NavCtx.Provider value={nav}>
      <div className="app">
        <nav className="tabs" aria-label="Primary">{TABS.map(([id, label]) => <button key={id} aria-current={!top && tab === id ? 'page' : undefined} onClick={() => nav.tab(id)}><Icon n={label} />{label}</button>)}</nav>
        <div className="main" style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, position: 'relative' }}>
          <PlanHost product="tapestry" store={planStore} checkout={startCheckout} portal={openBillingPortal} />
          <AmbientHost />
          {tab === 'home' && <Home />}{tab === 'wells' && <Suspense fallback={<ViewLoading />}><Wells /></Suspense>}{tab === 'activity' && <Suspense fallback={<ViewLoading />}><Activity /></Suspense>}{tab === 'profile' && <Suspense fallback={<ViewLoading />}><Profile theme={theme} setTheme={(t) => void setSetting('theme', t)} /></Suspense>}
          {pl.queue.length > 0 && top?.t !== 'player' && <MiniPlayer onOpen={() => nav.go({ t: 'player' })} />}
        </div>
        {stack.map((_, i) => <BackLayer key={i} onClose={() => setStack((s) => s.slice(0, -1))} />)}
        {top && <div className="overlay" role="region" aria-label={top.t}>
          {top.t === 'search' && <Suspense fallback={<ViewLoading />}><Search /></Suspense>}{top.t === 'well' && <Suspense fallback={<ViewLoading />}><WellDetail id={top.id} /></Suspense>}{top.t === 'passage' && <Suspense fallback={<ViewLoading />}><PassageView k={top.key} wellId={top.wellId} reflectOnOpen={top.reflectOnOpen} /></Suspense>}{top.t === 'memorize' && <Suspense fallback={<ViewLoading />}><Memorize k={top.key} /></Suspense>}{top.t === 'player' && <Suspense fallback={<ViewLoading />}><PlayerView /></Suspense>}{top.t === 'journeys' && <Suspense fallback={<ViewLoading />}><JourneysScreen /></Suspense>}{top.t === 'journey' && <Suspense fallback={<ViewLoading />}><JourneyDetail id={top.id} /></Suspense>}{top.t === 'journeyDay' && <Suspense fallback={<ViewLoading />}><JourneyDayView id={top.id} day={top.day} /></Suspense>}
        </div>}
        {saving && <Suspense fallback={null}><SaveSheet keys={saving} onClose={() => setSaving(null)} /></Suspense>}{newWell && <Suspense fallback={null}><NewWellSheet onClose={() => setNewWell(false)} /></Suspense>}
        {onboarded === null && <Onboarding onDone={() => void db.settings.get('onboarded')} />}
        {toast && <div className="toast" role="status">{toast}</div>}
      </div>
    </NavCtx.Provider></AuthContext.Provider>
  );
}
