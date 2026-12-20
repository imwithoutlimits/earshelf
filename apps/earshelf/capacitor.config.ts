import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Finishora Capacitor 9 feasibility spike — temporary identity only.
 *
 * The application ID app.wellsapps.finishora.spike is a SPIKE-ONLY namespace.
 * No permanent identity is being reserved or published by this spike; the
 * permanent application IDs stay pending final domain ownership and naming
 * confirmation (spec section 0, working values table).
 *
 * androidScheme 'https' makes the WebView origin a secure context
 * (https://localhost) so web features that require secure contexts keep
 * working. Production Worker/service allowlists are NOT modified for it —
 * see docs/spike/AUTH-PREVIEW-PATH-PROPOSAL.md.
 */
const config: CapacitorConfig = {
  appId: 'app.wellsapps.finishora.spike',
  appName: 'Finishora Spike',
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
