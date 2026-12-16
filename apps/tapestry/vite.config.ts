import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate', includeAssets: ['icons/*.png', 'icons/*.svg'],
      manifest: {
        name: 'tapestry', short_name: 'tapestry', description: 'Find, gather and listen to the passages you need.',
        theme_color: '#F8F4EC', background_color: '#F8F4EC', display: 'standalone', start_url: '/',
        icons: [{ src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' }, { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' }, { src: 'icons/icon-maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' }, { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2,mjs}'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//],
        runtimeCaching: [
          {
            // Fonts: hashed assets are already precached; this keeps revalidations and any
            // runtime-fetched font (Literata/Inter arrive in their own files) off the network.
            urlPattern: /\.(?:woff2?|ttf|otf)$/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'wells-fonts',
              expiration: { maxEntries: 30, maxAgeSeconds: 60 * 60 * 24 * 365 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            // Natural-voice passage audio, served from the worker's /media/ route. Range
            // requests (206) pass straight through; full responses are cached for replay.
            urlPattern: /\/media\/|\/v1\/tapestry\/narrate/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'wells-audio',
              expiration: { maxEntries: 80, maxAgeSeconds: 60 * 60 * 24 * 30 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
    }),
  ],
  build: {
    rollupOptions: {
      output: {
        // Long-lived vendor code in its own chunks, so an app update does not re-download the
        // libraries (and the first load can fetch them in parallel).
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('react') || id.includes('scheduler')) return 'react';
          if (id.includes('lucide-react')) return 'icons';
          if (id.includes('dexie')) return 'dexie';
          if (id.includes('@fontsource')) return 'fonts';
          return 'vendor';
        },
      },
    },
  },
});
