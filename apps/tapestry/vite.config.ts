import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { WELLSGEM_ASSETS } from './src/wellsgemAssets';

/** Decodes the base64 WellGems logo assets (see src/wellsgemAssets.ts) into real PNG
 * files in the build output, and serves the same paths in dev. */
function wellsgemAssets(): Plugin {
  return {
    name: 'wellsgem-assets',
    generateBundle() {
      for (const [fileName, base64] of Object.entries(WELLSGEM_ASSETS)) {
        this.emitFile({ type: 'asset', fileName, source: Buffer.from(base64, 'base64') });
      }
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const name = (req.url ?? '').replace(/^\//, '').split('?')[0];
        const base64 = WELLSGEM_ASSETS[name];
        if (!base64) return next();
        res.setHeader('Content-Type', 'image/png');
        res.end(Buffer.from(base64, 'base64'));
      });
    },
  };
}

export default defineConfig({
  plugins: [
    react(),
    wellsgemAssets(),
    VitePWA({
      registerType: 'autoUpdate', includeAssets: ['icons/wellsgem-*.png'],
      manifest: {
        name: 'WellGems', short_name: 'WellGems', description: 'Find, gather and listen to the passages you need.',
        theme_color: '#F8F4EC', background_color: '#F8F4EC', display: 'standalone', start_url: '/',
        icons: [{ src: 'icons/wellsgem-icon-192.png', sizes: '192x192', type: 'image/png' }, { src: 'icons/wellsgem-icon-512.png', sizes: '512x512', type: 'image/png' }, { src: 'icons/wellsgem-icon-maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' }, { src: 'icons/wellsgem-icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }],
      },
      workbox: { globPatterns: ['**/*.{js,css,html,svg,png,woff2,mjs}'], navigateFallback: '/index.html', navigateFallbackDenylist: [/^\/api\//] },
    }),
  ],
});
