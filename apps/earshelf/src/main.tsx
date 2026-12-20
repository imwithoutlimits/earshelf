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
import { installNativeBridge } from './native/install';
import { installNativeAuth } from './native/nativeAuth';

document.documentElement.dataset.app = 'earshelf';

registerSW({ immediate: true });
installGlobalHandlers();
// The Finishora shell (Android) forwards ACTION_SEND shares and exposes the native kit;
// this is a no-op on the plain web build (no window.Capacitor).
void installNativeBridge();
// Native Better Auth mapping: restore the bearer mirror from the Keystore-backed store
// (also a no-op on the plain web build). See docs/android-spike/AUTH-MAP.md.
void installNativeAuth();
createRoot(document.getElementById('root')!).render(<StrictMode><ErrorBoundary><App /></ErrorBoundary></StrictMode>);
