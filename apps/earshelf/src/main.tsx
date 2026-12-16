import '@fontsource-variable/inter'; // the interface face is the only font the first paint needs; the reader's Literata and the condensed display faces arrive on idle (fonts.ts)
import '@wells/design-tokens/tokens.css';
import './styles.css';
import './look.css';
import './modern.css';
import '@wells/design-tokens/motion.css';
import '@wells/ui/src/settings-primitives.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { installGlobalHandlers } from './monitor';
import { idleLoadFonts } from './fonts';

document.documentElement.dataset.app = 'earshelf';

registerSW({ immediate: true });
installGlobalHandlers();
idleLoadFonts();
createRoot(document.getElementById('root')!).render(<StrictMode><ErrorBoundary><App /></ErrorBoundary></StrictMode>);
