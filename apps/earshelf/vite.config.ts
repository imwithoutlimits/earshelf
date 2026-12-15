import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// Lets the phone's Share menu send a link or text straight into earshelf (installed app, Android and desktop Chrome).
const shareTarget = { share_target: { action: '/', method: 'GET', params: { title: 'title', text: 'text', url: 'url' } } } as const;

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icons/*.png', 'icons/*.svg'],
      manifest: {
        name: 'earshelf',
        short_name: 'earshelf',
        description: 'Import anything you need to read, and listen to it.',
        ...shareTarget,
        theme_color: '#0B34B5',
        background_color: '#0B34B5', // the icon's own colour, so a launcher never shows a white frame around it
        display: 'standalone',
        start_url: '/',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
          { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2,mjs}'],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        navigateFallback: '/index.html',
        importScripts: ['push-sw.js'], // reminder notifications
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
            // Server-generated audio chunks: served from the earshelf worker's /media/ route (and
            // the API's chunk endpoints). Range requests (206) pass straight through; full
            // responses are cached so replaying a part offline is instant. Blob responses the app
            // saves in IndexedDB are unaffected.
            urlPattern: /\/media\/|\/v1\/(?:chunks|preview|audio)/,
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
    target: 'es2022',
    rollupOptions: {
      output: {
        // Long-lived vendor code in its own chunks, so an app update does not re-download the
        // libraries (and the first load can fetch them in parallel).
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('pdfjs-dist') || id.includes('tesseract.js')) return 'pdf'; // heavy importers, already loaded on demand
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
