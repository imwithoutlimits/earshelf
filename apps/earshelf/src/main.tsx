import '@fontsource-variable/inter';
import '@wells/design-tokens/tokens.css';
import './styles.css';
import './look.css';
import './modern.css';
import '@wells/design-tokens/motion.css';
import '@wells/ui/src/settings-primitives.css';
import '@wells/ui/src/action-icon-row.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { installGlobalHandlers } from './monitor';
import { installNativeShell } from './native/install';
import { isNativeShell } from './native/capacitor';

document.documentElement.dataset.app = 'earshelf';

// The PWA service worker is web-only; the Android shell serves bundled assets.
if (!isNativeShell()) registerSW({ immediate: true });
installGlobalHandlers();
// Restore the shell's bearer token into memory (never localStorage) and drain
// share-menu imports before first render; a no-op on the plain web build.
void installNativeShell().finally(() => {
  createRoot(document.getElementById('root')!).render(<StrictMode><ErrorBoundary><App /></ErrorBoundary></StrictMode>);
});
