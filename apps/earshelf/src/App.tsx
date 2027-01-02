import { NotificationBell } from '@wells/ui';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { readThemeMirror, themeAttribute, writeThemeMirror } from './themeMirror';
import { Activity as ActivityIcon, Library as LibraryIcon, Mic as MicIcon, Plus, Search as SearchIcon, User, WifiOff } from 'lucide-react';
import type { ComponentType } from 'react';
import { PlanHost, useBackLayer, withViewTransition } from '@wells/ui';
import { WellsIcon } from './components/WellsIcon';
import { openBillingPortal, planStore, startCheckout } from './billing';
import { ResumeLoader } from './components/ResumeLoader';
import { db, ensureDefaultWells, getSetting, setSetting } from './db';
import { AuthContext, FinishoraOnboarding, SignIn, useSession } from './auth';
import { startSync, stopSync, syncNow, useSyncStatus } from './sync';
import { installServerVoice } from './serverVoice';
import { THEME_COLOR, chooseRate, player, startListeningMeter, useLook, usePlan, useRateSync, useSetting, type ThemeSetting } from './hooks';
import { SoundscapeHost } from './components/Soundscape';
import { QueueChoiceSheet } from './components/QueueChoiceSheet';
import { RecapSheet } from './components/RecapSheet';
import { installRecap, useRecapOffer } from './recap';
import { activeItems, currentItem } from '@wells/core';
import { installQueueAdvance, setQueueStarter, useQueue, useQueueNotice } from './queue';
import { hasFeature } from '@wells/billing/src/plans.ts';
import { setMonitorUser } from './monitor';
import { parseShare } from '@wells/core';
import { useAutoIndex } from './semantic';
import { useCapabilities } from './serverVoice';
import { askLibrary, voiceChat } from './semantic';
import { queueAddMany, queueReplaceWith } from './queue';
import { PlayerBar } from './components/PlayerBar';

import type { ResearchTab } from './views/ResearchWorkspace';

const Home = lazy(() => import('./views/Home').then((m) => ({ default: m.Home })));
const Wells = lazy(() => import('./views/Wells').then((m) => ({ default: m.Wells })));
const Search = lazy(() => import('./views/Search').then((m) => ({ default: m.Search })));
const Activity = lazy(() => import('./views/Activity').then((m) => ({ default: m.Activity })));
const Settings = lazy(() => import('./views/Settings').then((m) => ({ default: m.Settings })));
const Reader = lazy(() => import('./views/Reader').then((m) => ({ default: m.Reader })));
const Review = lazy(() => import('./views/Review').then((m) => ({ default: m.Review })));
const ResearchWorkspace = lazy(() => import('./views/ResearchWorkspace').then((m) => ({ default: m.ResearchWorkspace })));
const VoiceAssistant = lazy(() => import('./components/VoiceAssistant').then((m) => ({ default: m.VoiceAssistant })));
const ImportSheet = lazy(() => import('./components/ImportSheet').then((m) => ({ default: m.ImportSheet })));

// Search is not a tab. It opens from the icon at the top right of the library screen.
type View = 'home' | 'wells' | 'activity' | 'settings';
const NAV: Array<{ id: View; label: string; Icon: ComponentType<{ size?: number | string }> }> = [
  { id: 'home', label: 'Library', Icon: LibraryIcon },
  { id: 'wells', label: 'Wells', Icon: WellsIcon },
  { id: 'activity', label: 'Activity', Icon: ActivityIcon },
  { id: 'settings', label: 'You', Icon: User },
];

export default function App() {
  const { session, ready } = useSession();
  const account = session;
  const accountName = account?.user.name ?? account?.user.email?.split('@')[0] ?? 'Listener';
  const avatarUrl = account?.user.image ?? undefined;
  const [localOnly, setLocalOnly] = useState(() => localStorage.getItem('earshelf-local-only') === '1');
  const [onboarded, setOnboarded] = useState(() => localStorage.getItem('earshelf-onboarded') === '1');
  const [showSignIn, setShowSignIn] = useState(false);
  const sync = useSyncStatus();
  const plan = usePlan();
  const caps = useCapabilities(!!session);
  const [reviewing, setReviewing] = useState(false);
  const [searching, setSearching] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [pendingResearchTopic, setPendingResearchTopic] = useState<string | null>(null);
  const voiceContextDoc = useRef<string | null>(null);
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
  const [researchWorkspace, setResearchWorkspace] = useState<{ tab: ResearchTab; projectId?: string; prompt?: string; audience?: string } | null>(null);
  const [researchReturnView, setResearchReturnView] = useState<View>('home');
  // Resume and reminder taps start a book straight away and show Now playing, instead of opening the book first.
  const [starting, setStarting] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [importMode, setImportMode] = useState<'file' | 'paste' | 'link'>('file');
  const [online, setOnline] = useState(navigator.onLine);
  const [theme] = useSetting<ThemeSetting>('theme', readThemeMirror()); // until the database answers, the last choice (dark if none) matches what index.html already painted
  const look = useLook();

  useEffect(() => { installServerVoice(); }, []);
  useEffect(() => {
    let cancelled = false;
    const load = () => { if (!cancelled) void import('@fontsource-variable/literata'); };
    const idleWindow = window as Window & { requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
    if (typeof idleWindow.requestIdleCallback === 'function') {
      const id = idleWindow.requestIdleCallback(load, { timeout: 2500 });
      return () => { cancelled = true; idleWindow.cancelIdleCallback?.(id); };
    }
    const id = window.setTimeout(load, 1400);
    return () => { cancelled = true; window.clearTimeout(id); };
  }, []);
  // Barlow is only used by the Dark look's short display headings; load it after the first paint.
  useEffect(() => {
    if (look !== 'dark') return;
    let cancelled = false;
    const load = () => { if (!cancelled) void import('@fontsource/barlow-condensed/600.css'); };
    const idleWindow = window as Window & { requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
    if (typeof idleWindow.requestIdleCallback === 'function') {
      const id = idleWindow.requestIdleCallback(load, { timeout: 2000 });
      return () => { cancelled = true; idleWindow.cancelIdleCallback?.(id); };
    }
    const id = window.setTimeout(load, 1200);
    return () => { cancelled = true; window.clearTimeout(id); };
  }, [look]);
  useRateSync(); // the saved listening speed is the player's speed, from the first moment and across devices
  // Counts the time spent listening, for the streak on the Activity screen.
  useEffect(() => startListeningMeter(), []);

  useEffect(() => {
    if (!session) return;
    // Restore first, then create default wells only if the account has none.
    // Creating them on mount (before pull) minted a fresh set of default wells
    // with new ids on every fresh install, duplicating them in the account.
    void startSync(session).then(async () => { await ensureDefaultWells(); void syncNow(false); });
    return () => stopSync();
  }, [session?.user.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (ready && !session && localOnly) void ensureDefaultWells();
  }, [ready, session?.user.id, localOnly]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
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
  // Research Listen: play in place/background. The queue is left exactly as it
  // is (no queue-choice sheet, no queue mutation) and the article stays open.
  const startListeningInPlace = (docId: string) => { setStarting(docId); setFullPlayer(false); };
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
  const openResearch = (tab: ResearchTab = 'web', projectId?: string, prompt?: string, audience?: string) => withViewTransition(() => { setResearchReturnView(view); setView('wells'); setResearchWorkspace({ tab, projectId, prompt, audience }); });

  const handleVoiceCommand = async (raw: string, history: Array<{ role: 'user' | 'assistant'; text: string }> = []): Promise<string> => {
    const command = raw.trim();
    const lower = command.toLowerCase();
    const normalized = (value: string) => value.toLocaleLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
    const docs = await db.docs.filter((doc) => !doc.ephemeral).toArray();
    const spoken = normalized(command);

    if (/^(hi|hello|hey|good morning|good afternoon|good evening|how are you|how are you doing|what's up|whats up)[!.? ]*$/i.test(command)) {
      return 'I am doing well, thank you. I am right here with you. What would you like to read, find, listen to, or explore today?';
    }
    if (/\b(thank you|thanks|that's all|thats all)\b/i.test(lower)) return 'You are very welcome. Just tell me what you would like to do next.';
    if (/\b(stop speaking|be quiet|stop talking)\b/.test(lower)) { speechSynthesis.cancel(); return 'Okay. I have stopped speaking.'; }
    if (/\b(research|investigate|study)\b/.test(lower)) {
      const topic = command.replace(/^\s*(please\s+)?(research|investigate|study)(\s+(the|about|on))?\s*/i, '').trim();
      const audience = /\b(casual reader|general reader)\b/i.test(command) ? 'Casual reader'
        : /\b(student)\b/i.test(command) ? 'Student'
        : /\b(researcher|academic)\b/i.test(command) ? 'Researcher'
        : /\b(professional)\b/i.test(command) ? 'Professional' : '';
      if (!topic) { setPendingResearchTopic(''); return 'What subject would you like me to research?'; }
      if (!audience) { setPendingResearchTopic(topic); return 'Certainly. Who is this research for: a casual reader, a student, a researcher, or a professional?'; }
      openResearch('web', undefined, topic, audience);
      return 'Opening the Research Workstation to research ' + topic + ' for a ' + audience.toLowerCase() + '.';
    }
    if (pendingResearchTopic !== null) {
      if (!pendingResearchTopic) { setPendingResearchTopic(command); return 'Who is this research for: a casual reader, a student, a researcher, or a professional?'; }
      const audience = /\b(casual|general reader|everyday reader)\b/.test(lower) ? 'Casual reader'
        : /\b(student|school|university|learner)\b/.test(lower) ? 'Student'
        : /\b(researcher|academic|scholar)\b/.test(lower) ? 'Researcher'
        : /\b(professional|industry|practitioner|executive)\b/.test(lower) ? 'Professional' : '';
      if (!audience) return 'Please say casual reader, student, researcher, or professional.';
      const topic = pendingResearchTopic; setPendingResearchTopic(null); openResearch('web', undefined, topic, audience);
      return 'Understood. Opening the Research Workstation for ' + topic + ', aimed at a ' + audience.toLowerCase() + '.';
    }

    // Author metadata is a separate search target from titles. Resolve it first so a spoken author name
    // never gets mistaken for a book title (or sent to the conversational model as a failed title search).
    const authorMatches = docs.filter((doc) => {
      const author = normalized(doc.author ?? '');
      if (author.length < 3) return false;
      const compactAuthor = author.replace(/\s+/g, '');
      const compactSpoken = spoken.replace(/\s+/g, '');
      if (spoken.includes(author) || (compactAuthor.length >= 4 && compactSpoken.includes(compactAuthor))) return true;
      // Middle initials and punctuation vary across imported metadata and speech transcripts.
      const significant = author.split(' ').filter((part) => part.length > 1);
      return significant.length >= 2 && significant.every((part) => spoken.split(' ').includes(part));
    });
    if (authorMatches.length) {
      const authors = [...new Set(authorMatches.map((doc) => doc.author).filter((x): x is string => !!x))];
      const titles = [...new Map(authorMatches.map((doc) => [doc.id, doc])).values()];
      const wantsPlayByAuthor = /\b(play|listen to|start)\b/i.test(command) && /\b(by|from|written by)\b/i.test(command);
      if (wantsPlayByAuthor && titles.length) {
        requestStart(titles[0].id);
        if (titles.length > 1) await queueAddMany(titles.slice(1).map((doc) => doc.id));
        return 'I found ' + titles.length + ' book' + (titles.length === 1 ? '' : 's') + ' by ' + authors.join(', ') + '. I am playing ' + titles.map((doc) => doc.title).join(', then ') + ' in that order.';
      }
      if (/\b(open|show|find|look for|list|books?)\b/i.test(command) || titles.length > 0) {
        return 'I found ' + titles.length + ' book' + (titles.length === 1 ? '' : 's') + ' by ' + authors.join(', ') + ': ' + titles.map((doc) => doc.title).join('; ') + '. Would you like me to open or play one of them?';
      }
    }

    // Match actual library titles before attempting semantic Q&A. Exact title mentions always outrank fuzzy candidates.
    const mentioned = docs.filter((doc) => spoken.includes(normalized(doc.title)) && normalized(doc.title).length > 2)
      .sort((a, b) => normalized(b.title).length - normalized(a.title).length);
    let matched = mentioned;
    if (!matched.length && /\b(book|title|author|play|listen|open|find|look for)\b/i.test(command)) {
      const words = new Set(spoken.split(' ').filter((w) => w.length > 2));
      const ranked = docs.map((doc) => {
        const titleWords = normalized(doc.title).split(' ').filter((w) => w.length > 2 && !['the','and','for','with','from','into','about','your','you','his','her','its'].includes(w));
        const overlap = titleWords.filter((w) => words.has(w)).length;
        return { doc, score: titleWords.length ? overlap / titleWords.length : 0 };
      }).filter((x) => x.score >= 0.8).sort((a, b) => b.score - a.score);
      if (ranked.length && (!ranked[1] || ranked[0].score - ranked[1].score >= 0.15)) matched = [ranked[0].doc];
      else if (ranked.length > 1 && ranked[0].score === ranked[1].score) {
        return 'I found more than one possible title. Did you mean ' + ranked.slice(0, 3).map((x) => x.doc.title).join(', or ') + '?';
      }
    }
    if (matched.length) {
      const unique = [...new Map(matched.map((doc) => [doc.id, doc])).values()];
      voiceContextDoc.current = unique[0].id;
      const wantsPlay = /\b(play|listen|start|put on)\b/i.test(command);
      const wantsOpen = /\b(open|show|find|look for|bring up|pull up)\b/i.test(command);
      if (wantsPlay) {
        requestStart(unique[0].id);
        if (unique.length > 1) await queueAddMany(unique.slice(1).map((doc) => doc.id));
        return unique.length === 1 ? 'I found ' + unique[0].title + (unique[0].author ? ', by ' + unique[0].author : '') + ' in your library. I am starting it now.'
          : 'I found those books in your library. I will play ' + unique.map((doc) => doc.title).join(', then ') + ' in that order.';
      }
      if (wantsOpen) { open(unique[0].id); return 'I found ' + unique[0].title + (unique[0].author ? ', by ' + unique[0].author : '') + '. I have opened it for you.'; }
      // A question that names a book should be answered from that book, not from unrelated library material.
      if (/\b(what|who|when|where|why|how|explain|tell me|author|says|say)\b/i.test(command)) {
        const answer = await askLibrary(command, [unique[0].id]);
        const citations = answer.citations.map((x) => x.documentTitle + (x.sectionTitle ? ', ' + x.sectionTitle : '')).join('; ');
        return answer.found ? answer.answer + (citations ? ' I found that in ' + citations + '.' : '') : 'I found ' + unique[0].title + ' in your library, but I could not find that answer in its text. Would you like me to open the book?';
      }
    }

    if (voiceContextDoc.current && /\b(this book|that book|this author|that author|the author|it|they|he|she)\b/i.test(command) && /\b(what|who|when|where|why|how|explain|tell me|say|says)\b/i.test(command)) {
      const answer = await askLibrary(command, [voiceContextDoc.current]);
      const cited = answer.citations.map((x) => x.documentTitle + (x.sectionTitle ? ', ' + x.sectionTitle : '')).join('; ');
      return answer.found ? answer.answer + (cited ? ' I found that in ' + cited + '.' : '') : 'I am still looking at the book we just discussed, but I cannot find that answer in its text. Would you like to open it or ask about another book?';
    }
    if (/\b(what was|which was|show me).*(last|recent).*(book|read)|\b(last book i read|what did i last read)\b/.test(lower)) {
      const progress = await db.progress.toArray();
      const last = docs.map((doc) => ({ doc, at: Math.max(doc.lastPlayedAt ?? 0, progress.find((p) => p.docId === doc.id)?.updatedAt ?? 0) })).filter((x) => x.at > 0).sort((a,b) => b.at-a.at)[0];
      if (!last) return 'I could not find a recent reading record in this library yet.';
      return 'The most recently read book I can find is ' + last.doc.title + (last.doc.author ? ', by ' + last.doc.author : '') + '.';
    }
    if (/\b(what is in|show|find|open).*(playlist|well)|\b(play|listen to).*(playlist|well)\b/.test(lower)) {
      const wells = await db.wells.toArray();
      const well = wells.find((w) => lower.includes(w.name.toLowerCase()));
      if (!well) return 'I could not identify that playlist. Your available playlists are: ' + wells.map((w) => w.name).join(', ') + '.';
      const items = (await db.wellItems.where('wellId').equals(well.id).toArray()).sort((a,b) => a.position-b.position);
      const books = await db.docs.bulkGet(items.map((i) => i.docId));
      const titles = books.filter(Boolean).map((d) => d!.title);
      if (/\b(play|listen)\b/.test(lower) && items.length) {
        await queueReplaceWith(items[0].docId);
        if (items.length > 1) await queueAddMany(items.slice(1).map((i) => i.docId));
        return 'Starting your ' + well.name + ' playlist. It has ' + titles.length + ' books.';
      }
      return titles.length ? well.name + ' contains: ' + titles.join('; ') + '.' : well.name + ' is currently empty.';
    }
    if (/\b(play|listen to|start listening to)\b/.test(lower)) {
      return 'I could not confidently match that title to a book in your library. Please say the book title once more, or ask me to search for it. I will not start a different book.';
    }
    if (/\b(open|show me|find|look for)\b/.test(lower)) return 'I could not find a confident title match in your library. Could you repeat the title or give me the author? I will not guess and open another book.';

    if (/\b(in my library|in my books|across my books|what have i saved|what did i save)\b/i.test(command)) {
      const answer = await askLibrary(command);
      if (answer.found) {
        const sources = answer.citations.map((c) => c.documentTitle + (c.sectionTitle ? ', ' + c.sectionTitle : '')).join('; ');
        return sources ? answer.answer + ' I found this in: ' + sources + '.' : answer.answer;
      }
      return 'I could not find that in the indexed passages in your library yet. You can give me a book title and I will look inside that book.';
    }
    return voiceChat(command, history);
  };

  if (!ready) return <div className="splash wells-splash" role="status"><img className="splash-mark" src="/icons/icon-512.png" alt="" aria-hidden="true" /><strong>Finishora</strong><span>A private reading room that listens.</span></div>;
  if (!session && !localOnly) {
    const finishLocal = () => { localStorage.setItem('earshelf-onboarded', '1'); localStorage.setItem('earshelf-welcomed', '1'); localStorage.setItem('earshelf-local-only', '1'); setOnboarded(true); setLocalOnly(true); };
    if (showSignIn || onboarded) return <SignIn onSkip={finishLocal} />;
    return <FinishoraOnboarding
      onSaves={(ids) => { void setSetting('readingInterests', ids); void ensureDefaultWells().then(async () => {
        const map: Record<string, string[]> = { 'long-form': ['Fiction', 'Saved for later'], retention: ['School', 'Personal development'], research: ['Research', 'Reference'], 'library-qa': ['Research', 'Work'] };
        const names = ids.flatMap((id) => map[id] ?? []);
        const wells = await db.wells.toArray();
        await setSetting('pinnedWells', wells.filter((w) => names.includes(w.name)).map((w) => w.id));
      }); }}
      onRhythm={(minutes, days, remindAt) => { void setSetting('dailyMinutes', minutes); void setSetting('weeklyTarget', days); void setSetting('readingReminderAt', remindAt); }}
      onImport={() => { finishLocal(); setImportMode('file'); setImporting(true); }}
      onResearch={() => { finishLocal(); openResearch('web'); }}
      onSync={() => setShowSignIn(true)}
      onSignIn={() => setShowSignIn(true)}
      onDone={finishLocal}
    />;
  }

  return (
    <AuthContext.Provider value={session}>
    <div className={reader ? 'shell reading' : 'shell'}>
      <a className="skip-link" href="#main" onClick={(e) => { e.preventDefault(); mainRef.current?.focus(); }}>Skip to content</a>
      <nav className="sidenav" aria-label="Primary">
        <div className="brand">Finishora</div>
        {NAV.map(({ id, label, Icon }) => (
          <button key={id} className={view === id && !reader && (!researchWorkspace || id === 'wells') ? 'nav-item active' : 'nav-item'} aria-current={view === id && !reader && (!researchWorkspace || id === 'wells') ? 'page' : undefined} onClick={() => goTo(id)}>
            <Icon size={22} /><span>{label}</span>
          </button>
        ))}
      </nav>

      <main className="content" id="main" tabIndex={-1} ref={mainRef}>
        <header className="app-topbar">
          <span className="app-wordmark">Finishora</span>
          <div className="app-topbar-actions">
            <NotificationBell />
            {view === 'home' && !reader && !researchWorkspace && !reviewing && !searching && <>
              <button className="icon-btn app-topbar-action" onClick={() => setSearching(true)} aria-label="Search your library"><SearchIcon size={23} /></button>
              <button className="icon-btn app-topbar-action" onClick={() => setVoiceOpen(true)} aria-label="Talk to Finishora"><MicIcon size={23} /></button>
              <button className="icon-btn app-topbar-action" onClick={() => { setImportMode('file'); setImporting(true); }} aria-label="Add a document"><Plus size={27} /></button>
            </>}
            {view !== 'settings' && !reader && <button className="account-shortcut" onClick={() => goTo('settings')} aria-label="Open your profile">{avatarUrl ? <img src={avatarUrl} alt="" /> : <span>{accountName.trim().charAt(0).toUpperCase()}</span>}</button>}
          </div>
        </header>
        <PlanHost product="earshelf" store={planStore} checkout={startCheckout} portal={openBillingPortal} />
        {!online && <div className="banner" role="status"><WifiOff size={16} /> You’re offline. Your library and device voices still work.</div>}
        <Suspense fallback={<div className="view-loading" role="status"><span className="view-loading-mark" aria-hidden="true" />Loading your library…</div>}>
        {reader ? <Reader docId={reader.docId} focusBlockId={reader.blockId} onBack={() => withViewTransition(() => setReader(null))} onOpenPlayer={() => setFullPlayer(true)} /> : researchWorkspace ? <ResearchWorkspace initialTab={researchWorkspace.tab} initialProjectId={researchWorkspace.projectId} initialPrompt={researchWorkspace.prompt} initialAudience={researchWorkspace.audience} onBack={() => { setResearchWorkspace(null); setView(researchReturnView); }} onOpenDocument={(id) => open(id)} onListenDocument={(id) => startListeningInPlace(id)} /> : reviewing ? <Review onClose={() => setReviewing(false)} onOpen={(d, b) => { setReviewing(false); open(d, b); }} /> : searching ? <Search onOpen={(d, b) => { open(d, b); }} onBack={() => setSearching(false)} /> : (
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
      {voiceOpen && <Suspense fallback={<div className="view-loading" role="status">Preparing voice assistant…</div>}><VoiceAssistant onCommand={handleVoiceCommand} onClose={() => setVoiceOpen(false)} /></Suspense>}
      {choice && <QueueChoiceSheet docId={choice} onClose={() => setChoice(null)} onNow={() => { const d = choice; player.prime(); setChoice(null); startListening(d); }} />}
      {recap && <RecapSheet docId={recap} />}
      {notice && <p className="toast" role="status">{notice}</p>}
      {starting && <ResumeLoader key={starting} docId={starting} onDone={(ok) => { setStarting(null); if (!ok) setFullPlayer(false); }} />}
      <PlayerBar reading={!!reader} open={fullPlayer} onOpenChange={setFullPlayer} onOpenReader={(docId) => open(docId)} />

      <nav className="bottomnav" aria-label="Primary">
        {NAV.map(({ id, label, Icon }) => (
          <button key={id} className={view === id && !reader && (!researchWorkspace || id === 'wells') ? 'nav-item active' : 'nav-item'} aria-current={view === id && !reader && (!researchWorkspace || id === 'wells') ? 'page' : undefined} onClick={() => goTo(id)}>
            <Icon size={24} /><span>{label}</span>
          </button>
        ))}
      </nav>

      {importing && <Suspense fallback={<div className="view-loading" role="status">Preparing importer…</div>}><ImportSheet initial={share ?? (importMode === 'paste' ? { kind: 'text', text: '' } : importMode === 'link' ? { kind: 'url', url: '' } : undefined)} onClose={() => { setImporting(false); setShare(null); }} onDone={(id) => { setImporting(false); setShare(null); if (player.getSnapshot().documentId?.startsWith('sample-')) { player.pause(); player.load({ documentId: '', title: '', sectionTitles: {} }, []); } void db.docs.filter((doc) => !doc.ephemeral).count().then((count) => count === 1 ? setSetting('firstImportReady', id) : undefined); open(id); }} /></Suspense>}
    </div>
    </AuthContext.Provider>
  );
}
