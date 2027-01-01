import { startSocial } from '@wells/ui';
import { dataApiGet, dataApiPost, dataApiPut } from './dataApi';
import { db } from './db';
import { notesChanged } from './notesSync';
import '@wells/design-tokens/tokens.css';
import '@wells/design-tokens/motion.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter/index.css';
import '@fontsource-variable/literata/index.css';
import '../../../packages/ui/src/settings-primitives.css';
import './styles.css';
import './modern.css';
import '@wells/ui/src/action-icon-row.css';

import { registerSW } from 'virtual:pwa-register';
import { ErrorBoundary } from '@wells/ui';
import { App } from './App';
import { reportError } from './monitor';
import { installLockScreen } from './lockscreen';
import { installNativeShell } from './native/install';
import { isNativeShell } from './native/capacitor';

document.documentElement.dataset.app = 'tapestry';

// The browser lock-screen card (and its quiet hum) is web-only: inside the Android
// shell the native Media3 session owns the card, the notification and audio focus.
if (!isNativeShell()) installLockScreen();
// The PWA service worker is web-only; the Android shell serves bundled assets.
if (!isNativeShell()) registerSW({ immediate: true, onRegisteredSW: (_url, reg) => { if (!reg) return; const check = () => void reg.update().catch(() => {}); setInterval(check, 30 * 60_000); document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); }); } });

// Restore the shell's bearer token into memory (never localStorage) before first
// render; a no-op on the plain web build, which renders exactly as before.
void installNativeShell().finally(() => {
  createRoot(document.getElementById('root')!).render(<StrictMode><ErrorBoundary appName="WellGems" onError={(e, w, x) => reportError(e, w, x)}><App /></ErrorBoundary></StrictMode>);

  startSocial({
    get: () => dataApiGet('/v1/social/me'),
    put: (b) => dataApiPut('/v1/social/me', b),
    post: (path, b) => dataApiPost(path, b),
    accept: async (s) => { const now = Date.now(); await db.notes.add({ id: crypto.randomUUID(), ref: s.ref || 'JHN.1.1', body: `From @${s.from}:\n${s.body}`, createdAt: now, updatedAt: now }); notesChanged(); },
  });
});