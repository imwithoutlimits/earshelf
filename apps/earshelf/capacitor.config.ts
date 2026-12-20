/**
 * Finishora Capacitor 9 feasibility spike configuration.
 *
 * The appId is TEMPORARY (see docs/android-spike/README.md). It exists only so this
 * spike can be installed on real test devices; the production id will be chosen when
 * the FreshBread Publishing Play account is live, and the AAB signed with the real
 * upload key. Nothing about this id is production-registered.
 *
 * The WebView origin in this configuration is https://localhost (Capacitor 9 default
 * androidScheme). docs/android-spike/AUTH-MAP.md records why that origin is not in the
 * production Worker trustedOrigins and what the one-line post-go change is.
 */
export interface SpikeCapacitorConfig {
  appId: string;
  appName: string;
  webDir: string;
  /** Painted before the WebView draws its first frame, so there is no white flash. */
  backgroundColor: string;
  android?: {
    allowMixedContent?: boolean;
    webContentsDebuggingEnabled?: boolean;
  };
  server?: { androidScheme?: string };
}

const config: SpikeCapacitorConfig = {
  appId: 'app.wellsapps.finishora.spike',
  appName: 'Finishora',
  webDir: 'dist',
  backgroundColor: '#0E0E10',
  android: {
    allowMixedContent: false,
    webContentsDebuggingEnabled: false,
  },
  server: { androidScheme: 'https' },
};

export default config;
