import { startSocial } from '@wells/ui';
import { dataApiGet, dataApiPost, dataApiPut } from './dataApi';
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

document.documentElement.dataset.app = 'earshelf';

registerSW({ immediate: true });
installGlobalHandlers();
createRoot(document.getElementById('root')!).render(<StrictMode><ErrorBoundary><App /></ErrorBoundary></StrictMode>);

startSocial({
  get: () => dataApiGet('/v1/social/me'),
  put: (b) => dataApiPut('/v1/social/me', b),
  post: (path, b) => dataApiPost(path, b),
});
