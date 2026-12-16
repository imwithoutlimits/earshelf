import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// Lets the phone's Share menu send a link or text straight into earshelf (installed app, Android and desktop Chrome).
const shareTarget = { share_target: { action: '/', method: 'GET', params: { title: 'title', text: 'text', url: 'url' } } } as const;

/**
 * One vendor chunk per concern, so the shell (react + dexie + icons) can load without dragging the importers
 * or the rest of node_modules along, and a cached concern survives a deploy that changed nothing in it.
 */
function manualChunks(id: string): string | undefined {
  // CSS stays on Vite's natural split, so a font face loaded by a dynamic import keeps its own
  // async chunk instead of being pulled into the vendor css that the first paint needs.
  if (/\.css/.test(id)) return undefined;
  if (!id.includes('node_modules')) return undefined;
  if (/[\\/]node_modules[\\/](pdfjs-dist|tesseract\.js|mammoth|jszip)[\\/]/i.test(id)) return 'importers';
  if (/[\\/]node_modules[\\/]dexie([\\/]|-)/i.test(id)) return 'dexie';
  if (/[\\/]node_modules[\\/]lucide-react[\\/]/i.test(id)) return 'icons';
  if (/[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/i.test(id)) return 'react';
  return 'vendor';
}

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
            // App icons, avatars and other images: immutable enough to serve offline for weeks, capped.
            urlPattern: /\.(?:png|jpg|jpeg|gif|webp|avif|ico)$/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'wells-images',
              expiration: { maxEntries: 120, maxAgeSeconds: 60 * 60 * 24 * 30 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            // The font files the app ships (the rest is precached): long-lived, few entries.
            urlPattern: /\.(?:woff2?|ttf)$/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'wells-fonts',
              expiration: { maxEntries: 24, maxAgeSeconds: 60 * 60 * 24 * 180 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            // Read-only, non-personal reference data (voice catalogue, server capabilities): fresh when online, instant when not. Short TTL.
            urlPattern: /\/v1\/(voices|capabilities)(?:$|\?)/,
            method: 'GET',
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'wells-soft-api',
              expiration: { maxEntries: 24, maxAgeSeconds: 300 },
              cacheableResponse: { statuses: [200] },
            },
          },
          {
            // Streamed natural-voice audio (signed R2 media, stable per rendered part): hear it again offline. Range-safe, capped.
            urlPattern: /\/media\/(?:earshelf|tapestry)\?(?:.*&)?key=/,
            method: 'GET',
            handler: 'CacheFirst',
            options: {
              cacheName: 'wells-audio',
              rangeRequests: true,
              expiration: { maxEntries: 64, maxAgeSeconds: 60 * 60 * 24 * 30 },
              cacheableResponse: { statuses: [0, 200, 206] },
            },
          },
        ],
      },
    }),
  ],
  build: {
    target: 'es2022',
    rollupOptions: { output: { manualChunks } },
  },
});
