import type { CapacitorConfig } from '@capacitor/cli';

/**
 * WellGems Capacitor 9 feasibility spike — temporary identity only.
 *
 * The application ID app.wellsapps.wellgems.spike is a SPIKE-ONLY namespace,
 * the WellGems counterpart of the Finishora spike's app.wellsapps.finishora.spike.
 * No permanent identity is reserved or published by this spike; the permanent
 * application ID stays pending the same naming decision (docs/android-spike-wellgems/README.md).
 *
 * androidScheme 'https' makes the WebView origin a secure context
 * (https://localhost) so web features that require secure contexts keep
 * working. Production Worker/service allowlists are NOT modified for it —
 * see docs/android-spike-wellgems/AUTH-MAP.md (the deliberate origin block).
 */
const config: CapacitorConfig = {
  appId: 'app.wellsapps.wellgems.spike',
  appName: 'WellGems Spike',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    hostname: 'localhost',
  },
  android: {
    allowMixedContent: false,
    webContentsDebuggingEnabled: false,
  },
};

export default config;
