import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { readThemeMirror, themeAttribute, writeThemeMirror } from './themeMirror';
import { Activity as ActivityIcon, Library as LibraryIcon, Mic as MicIcon, Plus, Search as SearchIcon, User, WifiOff } from 'lucide-react';
import type { ComponentType } from 'react';
import { PlanHost, useBackLayer, withViewTransition } from '@wells/ui';
import { WellsIcon } from './components/WellsIcon';
import { openBillingPortal, planStore, startCheckout } from './billing';
import { ResumeLoader } from './components/ResumeLoader';
import { db, ensureDefaultWells, getSetting, setSetting } from './db';
import { AuthContext, SignIn, useSession } from './auth';
import { startSync, stopSync, syncNow, useSyncStatus } from './sync';
import { installServerVoice } from './serverVoice';
import { THEME_COLOR, chooseRate, player, startListeningMeter, useLook, usePlan, useRateSync, useSetting, type ThemeSetting } from './hooks';
import { SoundscapeHost } from './components/Soundscape';
import { QueueChoiceSheet } from './components/QueueChoiceSheet';
import { RecapSheet } from './components/RecapSheet';
import { installRecap, useRecapOffer } from './recap';
import { activeItems, currentItem } from '@wells/core';
import { installQueueAdvance, queueBuild, queueStart, setQueueStarter, useQueue, useQueueNotice } from './queue';
import { hasFeature } from '@wells/billing/src/plans.ts';
import { setMonitorUser } from './monitor';
import { parseShare } from '@wells/core';
import { useAutoIndex } from './semantic';
import { useCapabilities } from './serverVoice';
import { PlayerBar } from './components/PlayerBar';
import { ImportSheet } from './components/ImportSheet';
import { VoiceCommandSheet, type VoiceActions } from './components/VoiceCommand';
import { ensureReadingFonts } from './fonts';

// Full screens load only when they are first shown, so the app opens with the shell and the Library instead of every view at once.
const Home = lazy(() => import('./views/Home').then((m) => ({ default: m.Home })));
const Wells = lazy(() => import('./views/Wells').then((m) => ({ default: m.Wells })));
const Search = lazy(() => import('./views/Search').then((m) => ({ default: m.Search })));
const Activity = lazy(() => import('./views/Activity').then((m) => ({ default: m.Activity })));
const Settings = lazy(() => import('./views/Settings').then((m) => ({ default: m.Settings })));
const Reader = lazy(() => import('./views/Reader').then((m) => ({ default: m.Reader })));
const ResearchWorkspace = lazy(() => import('./views/ResearchWorkspace').then((m) => ({ default: m.ResearchWorkspace })));
const Review = lazy(() => import('./views/Review').then((m) => ({ default: m.Review })));
import type { ResearchTab } from './views/ResearchWorkspace';

// Search is not a tab. It opens from the icon at the top right of the library screen.
type View = 'home' | 'wells' | 'activity' | 'settings';
const NAV: Array<{ id: View; label: string; Icon: ComponentType<{ size?: number | string }> }> = [
  { id: 'home', label: 'Library', Icon: LibraryIcon },
  { id: 'wells', label: 'Wells', Icon: WellsIcon },
  { id: 'activity', label: 'Activity', Icon: ActivityIcon },
  { id: 'settings', label: 'You', Icon: User },
];

/** The brief stand-in while a view's code arrives. Quiet bars in the page rhythm — never a blank flash. */
function ViewSkeleton() {
  return (
    <div className="view-skeleton" role="status" aria-label="Loading">
      <span className="view-skeleton-bar" style={{ width: '58%' }} />
      <span className="view-skeleton-bar" style={{ width: '92%' }} />
      <span className="view-skeleton-bar" style={{ width: '78%' }} />
    </div>
  );
}

export default function App() {
  const { session, ready } = useSession();
  const account = session;
  const accountName = account?.user.name ?? account?.user.email?.split('@')[0] ?? 'Listener';
  const avatarUrl = account?.user.image ?? undefined;
  const [localOnly, setLocalOnly] = useState(() => localStorage.getItem('earshelf-local-only') === '1');
  const sync = useSyncStatus();
  const plan = usePlan();
  const caps = useCapabilities(!!session);
  const [reviewing, setReviewing] = useState(false);
  const [searching, setSearching] = useState(false);
  // A question spoken to the app arrives here and seeds the Search screen once (nonce keeps repeat asks alive).
  const [searchSeed, setSearchSeed] = useState<{ query: string; mode: 'words' | 'meaning' | 'ask'; nonce: number } | null>(null);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [welcomeKind, setWelcomeKind] = useState<'first' | 'back' | null>(null);
  const [welcomeVisible, setWelcomeVisible] = useState(false);
  const welcomeInitialized = useRef(false);
  const [fullPlayer, setFullPlayer] = useState(false);
  // Something shared from the phone's Share menu or the browser extension arrives in the address.
  const [share, setShare] = useState(() => parseShare(location.search));
  const mainRef = useRef<HTMLElement>(null);
  const firstRender = useRef(true);
  // Documents are prepared for search by meaning in the background, after each sync.
  useAutoIndex(!!session && hasFeature(plan, 'semantic_search') && !!caps.data?.embeddings, sync.lastSyncedAt);
  useEffect(() => { setMonitorUser(session?.user.id); }, [session?.user.id]);
  const [view, setView] = useState<View>('home');
  const [reader, setReader] = useState<{ docId: string; blockId?: string } | null>(null);
  const [researchWorkspace, setResearchWorkspace] = useState<{ tab: ResearchTab; projectId?: string; prompt?: string } | null>(null);
  const [researchReturnView, setResearchReturnView] = useState<View>('home');
  // Resume and reminder taps start a book straight away and show Now playing, instead of opening the book first.
  const [starting, setStarting] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [importMode, setImportMode] = useState<'file' | 'paste' | 'link'>('file');
  const [online, setOnline] = useState(navigator.onLine);
  const [syncNoticeDismissed, setSyncNoticeDismissed] = useState(false);
  const [theme] = useSetting<ThemeSetting>('theme', readThemeMirror()); // until the database answers, the last choice (blue if none) matches what index.html already painted
  const look = useLook();

  useEffect(() => { installServerVoice(); }, []);
  useRateSync(); // the saved listening speed is the player's speed, from the first moment and across devices
  // Counts the time spent listening, for the streak on the Activity screen.
  useEffect(() => { startListeningMeter(); }, []);

  // The reader's Literata face loads when a book opens (and after the first paint, whichever comes first).
  useEffect(() => { if (reader) void ensureReadingFonts(); }, [reader?.docId]);

  useEffect(() => {
    if (!session) return;
    void startSync(session);
    return () => stopSync();
  }, [session?.user.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    void ensureDefaultWells();
    void getSetting<string | null>('voiceURI', null).then((v) => player.setVoice(v));
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    const attr = themeAttribute(theme);
    if (attr === null) delete root.dataset.theme; else root.dataset.theme = attr;
    writeThemeMirror(theme); // so the next start paints this look on the first frame (see index.html)
    root.dataset.look = look;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[look]);
  }, [theme, look]);

  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false);
    window.addEventListener('online', on); window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);
  useEffect(() => {
    if (sync.state !== 'error') { setSyncNoticeDismissed(false); return; }
    const timer = window.setTimeout(() => setSyncNoticeDismissed(true), 7000);
    return () => window.clearTimeout(timer);
  }, [sync.state, sync.error]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, textarea, select, [contenteditable]') || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === ' ' && t.tagName !== 'BUTTON') { e.preventDefault(); player.toggle(); }
      else if (e.key === 'j') player.back(15);
      else if (e.key === 'l') player.forward(30);
      else if (e.key === 'ArrowLeft' && t.tagName !== 'INPUT') player.previous();
      else if (e.key === 'ArrowRight' && t.tagName !== 'INPUT') player.next();
      else if (e.key === '[') chooseRate(player.getSnapshot().rate - 0.25);
      else if (e.key === ']') chooseRate(player.getSnapshot().rate + 0.25);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const gateOpen = ready && (!!session || localOnly);
  // Show one brief arrival greeting per app opening, never a permanent banner.
  useEffect(() => {
    if (!gateOpen || welcomeInitialized.current) return;
    welcomeInitialized.current = true;
    const hasOpenedBefore = localStorage.getItem('earshelf-welcomed') === '1';
    localStorage.setItem('earshelf-welcomed', '1');
    setWelcomeKind(hasOpenedBefore ? 'back' : 'first');
    setWelcomeVisible(true);
  }, [gateOpen]);
  useEffect(() => {
    if (!welcomeVisible) return;
    const timer = window.setTimeout(() => setWelcomeVisible(false), 9000);
    return () => window.clearTimeout(timer);
  }, [welcomeVisible]);
  useEffect(() => { if (share && gateOpen) { setImportMode(share.kind === 'text' ? 'paste' : share.kind === 'url' ? 'link' : 'file'); setImporting(true); history.replaceState(null, '', location.pathname); } }, [share, gateOpen]);
  // Moving to a new screen moves keyboard and screen-reader focus to it, instead of leaving it on the old button.
  useEffect(() => { if (firstRender.current) { firstRender.current = false; return; } if (searching && !reader && !reviewing) return; mainRef.current?.focus({ preventScroll: true }); }, [view, reader?.docId, reviewing, searching]);

  const open = (docId: string, blockId?: string) => withViewTransition(() => setReader({ docId, blockId }));
  const startListening = (docId: string) => { setReader(null); setStarting(docId); setFullPlayer(true); };
  // The listening queue starts books through here, and a finished book hands over to the next one without popping the player open.
  const queue = useQueue(); const notice = useQueueNotice();
  const [choice, setChoice] = useState<string | null>(null);
  useEffect(() => { setQueueStarter((id, o) => { setReader(null); setStarting(id); if (o.open) setFullPlayer(true); }); installQueueAdvance(); installRecap(); return () => setQueueStarter(null); }, []);
  const recap = useRecapOffer();
  // Starting some other book while a queue is lined up: ask, so the person's queue is never changed by surprise.
  const waiting = activeItems(queue).some((i) => i.status === 'queued');
  const requestStart = (docId: string) => { if (!docId.startsWith('sample-') && waiting && currentItem(queue)?.docId !== docId) setChoice(docId); else startListening(docId); };
  // A reminder tapped while the app is already open arrives as a message from the service worker.
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const on = (e: MessageEvent) => {
      if (e.data?.type !== 'earshelf-open') return;
      const id = new URL(String(e.data.url), location.href).searchParams.get('continue');
      if (id) startListening(id);
    };
    navigator.serviceWorker.addEventListener('message', on);
    return () => navigator.serviceWorker.removeEventListener('message', on);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // A reminder notification opens the app at /?continue=<book id>.
  useEffect(() => {
    const id = new URLSearchParams(location.search).get('continue');
    if (!id) return;
    history.replaceState(null, '', location.pathname);
    startListening(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // The phone's Back button: closes what is on top (a book, search, review), then returns to Library from any other tab. Only from the
  // Library with nothing open does Back leave the app. (Sheets and the full player close themselves the same way.)
  useBackLayer(view !== 'home', () => withViewTransition(() => setView('home')));
  useBackLayer(!!reader, () => withViewTransition(() => setReader(null)));
  useBackLayer(reviewing, () => withViewTransition(() => setReviewing(false)));
  useBackLayer(searching, () => withViewTransition(() => setSearching(false)));
  const goTo = (id: View) => withViewTransition(() => { setReader(null); setResearchWorkspace(null); setReviewing(false); setSearching(false); setView(id); });
  const openResearch = (tab: ResearchTab = 'web', projectId?: string, prompt?: string) => withViewTransition(() => { setResearchReturnView(view); setView('wells'); setResearchWorkspace({ tab, projectId, prompt }); });
  const openSearchWith = (query: string, mode: 'words' | 'meaning' | 'ask') => { setSearchSeed({ query, mode, nonce: Date.now() }); setSearching(true); };
  // The voice sheet's verbs: everything a spoken request can do, as plain app actions.
  const voice: VoiceActions = {
    onOpenBook: (docId: string, blockId?: string) => { setVoiceOpen(false); open(docId, blockId); },
    onPlayBook: (docId: string) => { setVoiceOpen(false); requestStart(docId); },
    onPlayQueue: () => { setVoiceOpen(false); void queueStart(); },
    onPlayWell: (wellId: string) => { setVoiceOpen(false); void queueBuild({ mode: 'well', wellId, replace: true }).then((n) => { if (n > 0) void queueStart(); }); },
    onResearch: (topic: string) => { setVoiceOpen(false); openResearch('web', undefined, topic); },
    onSearch: (query: string, mode: 'words' | 'meaning' | 'ask') => { setVoiceOpen(false); openSearchWith(query, mode); },
  };

  if (!ready) return <div className="splash wells-splash" role="status"><svg className="splash-mark" viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="31" r="25" fill="none" stroke="currentColor" strokeWidth="3"/><path d="M14 43h36M18 39V26h8v13M29 39V20h8v19M40 39V29h7v10" fill="currentColor"/><path d="M9 25c-4 6-4 13 0 19M55 25c4 6 4 13 0 19" fill="none" stroke="#FFC72C" strokeWidth="4" strokeLinecap="round"/></svg><strong>earshelf</strong><span>A private reading room that listens.</span></div>;
  if (!session && !localOnly) return <SignIn onSkip={() => { localStorage.setItem('earshelf-local-only', '1'); setLocalOnly(true); }} />;

  return (
    <AuthContext.Provider value={session}>
    <div className={reader ? 'shell reading' : 'shell'}>
      <a className="skip-link" href="#main" onClick={(e) => { e.preventDefault(); mainRef.current?.focus(); }}>Skip to content</a>
      <nav className="sidenav" aria-label="Primary">
        <div className="brand">earshelf</div>
        {NAV.map(({ id, label, Icon }) => (
          <button key={id} className={view === id && !reader && (!researchWorkspace || id === 'wells') ? 'nav-item active' : 'nav-item'} aria-current={view === id && !reader && (!researchWorkspace || id === 'wells') ? 'page' : undefined} onClick={() => goTo(id)}>
            <Icon size={22} /><span>{label}</span>
          </button>
        ))}
      </nav>

      <main className="content" id="main" tabIndex={-1} ref={mainRef}>
        <header className="app-topbar">
          <span className="app-wordmark">earshelf</span>
          <div className="app-topbar-actions">
            {view !== 'settings' && !reader && !researchWorkspace && !reviewing && !searching && <>
              <button className="icon-btn app-topbar-action" onClick={() => setVoiceOpen(true)} aria-label="Speak to your library"><MicIcon size={23} /></button>
              {view === 'home' && <>
                <button className="icon-btn app-topbar-action" onClick={() => setSearching(true)} aria-label="Search your library"><SearchIcon size={23} /></button>
                <button className="icon-btn app-topbar-action" onClick={() => { setImportMode('file'); setImporting(true); }} aria-label="Add a document"><Plus size={27} /></button>
              </>}
            </>}
            {view !== 'settings' && !reader && <button className="account-shortcut" onClick={() => goTo('settings')} aria-label="Open your profile">{avatarUrl ? <img src={avatarUrl} alt="" /> : <span>{accountName.trim().charAt(0).toUpperCase()}</span>}</button>}
          </div>
        </header>
        <PlanHost product="earshelf" store={planStore} checkout={startCheckout} portal={openBillingPortal} />
        {!online && <div className="banner" role="status"><WifiOff size={16} /> You’re offline. Your library and device voices still work.</div>}
        {online && sync.state === 'error' && !syncNoticeDismissed && (
          <div className="sync-notice" role="alert">
            <span>Your changes are saved on this device but could not sync yet.</span>
            <button className="link-btn inline" onClick={() => { setSyncNoticeDismissed(false); void syncNow(true); }}>Try again</button>
            <button type="button" className="sync-notice-dismiss" aria-label="Dismiss notification" onClick={() => setSyncNoticeDismissed(true)}>×</button>
          </div>
        )}
        <Suspense fallback={<ViewSkeleton />}>
        {reader ? <Reader docId={reader.docId} focusBlockId={reader.blockId} onBack={() => withViewTransition(() => setReader(null))} onOpenPlayer={() => setFullPlayer(true)} /> : researchWorkspace ? <ResearchWorkspace initialTab={researchWorkspace.tab} initialProjectId={researchWorkspace.projectId} initialPrompt={researchWorkspace.prompt} onBack={() => { setResearchWorkspace(null); setView(researchReturnView); }} onOpenDocument={(id) => { setResearchWorkspace(null); setView(researchReturnView); open(id); }} onListenDocument={(id) => { setResearchWorkspace(null); setView(researchReturnView); requestStart(id); }} /> : reviewing ? <Review onClose={() => setReviewing(false)} onOpen={(d, b) => { setReviewing(false); open(d, b); }} /> : searching ? <Search seed={searchSeed} onOpen={(d, b) => { open(d, b); }} onBack={() => { setSearching(false); setSearchSeed(null); }} /> : (
          <>
            {view === 'home' && <Home onOpen={(d) => open(d)} onResume={requestStart} startingId={starting} onImport={(mode = 'file') => { setImportMode(mode); setImporting(true); }} onReview={() => setReviewing(true)} welcomeKind={welcomeKind} welcomeVisible={welcomeVisible} onResearch={openResearch} />}
            {view === 'wells' && <Wells onOpen={open} onResearch={openResearch} />}
            {view === 'activity' && <Activity onOpen={open} onReview={() => setReviewing(true)} />}
            {view === 'settings' && <Settings />}
          </>
        )}
        </Suspense>
      </main>

      <SoundscapeHost />
      {choice && <QueueChoiceSheet docId={choice} onClose={() => setChoice(null)} onNow={() => { const d = choice; setChoice(null); startListening(d); }} />}
      {recap && <RecapSheet docId={recap} />}
      {notice && <p className="toast" role="status">{notice}</p>}
      {voiceOpen && <VoiceCommandSheet onClose={() => setVoiceOpen(false)} actions={voice} />}
      {starting && <ResumeLoader key={starting} docId={starting} onDone={(ok) => { setStarting(null); if (!ok) setFullPlayer(false); }} />}
      <PlayerBar reading={!!reader} open={fullPlayer} onOpenChange={setFullPlayer} onOpenReader={(docId) => open(docId)} />

      <nav className="bottomnav" aria-label="Primary">
        {NAV.map(({ id, label, Icon }) => (
          <button key={id} className={view === id && !reader && (!researchWorkspace || id === 'wells') ? 'nav-item active' : 'nav-item'} aria-current={view === id && !reader && (!researchWorkspace || id === 'wells') ? 'page' : undefined} onClick={() => goTo(id)}>
            <Icon size={24} /><span>{label}</span>
          </button>
        ))}
      </nav>

      {importing && <ImportSheet initial={share ?? (importMode === 'paste' ? { kind: 'text', text: '' } : importMode === 'link' ? { kind: 'url', url: '' } : undefined)} onClose={() => { setImporting(false); setShare(null); }} onDone={(id) => { setImporting(false); setShare(null); if (player.getSnapshot().documentId?.startsWith('sample-')) { player.pause(); player.load({ documentId: '', title: '', sectionTitles: {} }, []); } void db.docs.filter((doc) => !doc.ephemeral).count().then((count) => count === 1 ? setSetting('firstImportReady', id) : undefined); open(id); }} />}
    </div>
    </AuthContext.Provider>
  );
}
