import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

// Brand colours used by the browser chrome / splash screen.
const THEME_COLOR = '#2D4A1D'      // deep botanical green
const BACKGROUND_COLOR = '#F9F1E9' // warm cream

// Which Firebase project this build talks to (production unless
// VITE_FIREBASE_CONFIG says otherwise, e.g. `vite build --mode ensaio`).
// Written to dist/deploy-target.json so `firebase deploy` can refuse to publish
// a build to the wrong project (see scripts/check-deploy-target.mjs).
const PRODUCTION_PROJECT = 'talkscape-by-renata'
const deployTarget = mode => {
  const env = { ...loadEnv(mode, process.cwd(), 'VITE_'), ...process.env }
  const raw = env.VITE_FIREBASE_CONFIG
  const projectId = raw ? JSON.parse(raw).projectId : PRODUCTION_PROJECT
  const emulators = env.VITE_USE_EMULATORS === 'true'
  return {
    name: 'deploy-target',
    generateBundle() { this.emitFile({ type: 'asset', fileName: 'deploy-target.json', source: JSON.stringify({ projectId, emulators }) + '\n' }) },
  }
}

export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    deployTarget(mode),
    VitePWA({
      // 'prompt': a new service worker waits until the user accepts the
      // "new version" toast (see src/pwa/PwaUpdatePrompt.jsx). Nothing reloads
      // under a learner's feet in the middle of an activity.
      registerType: 'prompt',
      injectRegister: false, // registered from React via virtual:pwa-register/react
      includeAssets: ['icons/icon.svg', 'icons/favicon-32.png', 'icons/apple-touch-icon.png'],
      manifest: {
        id: '/',
        name: 'TalkScape — Your language. Your world. Your journey.',
        short_name: 'TalkScape',
        description: 'TalkScape by Renata: aprender inglês como prática social — jornadas, materiais e acompanhamento personalizado.',
        lang: 'pt-BR',
        dir: 'ltr',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        display_override: ['standalone', 'minimal-ui'],
        orientation: 'any',
        theme_color: THEME_COLOR,
        background_color: BACKGROUND_COLOR,
        categories: ['education'],
        icons: [
          { src: '/icons/pwa-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/pwa-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: '/icons/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
        ],
      },
      workbox: {
        // Only the static, versioned app shell is precached (JS, CSS, HTML,
        // icons, the landing-page hero). Journey content shipped in the bundle
        // is public curriculum, not learner data.
        globPatterns: ['**/*.{js,css,html,svg,png,jpg,webp,woff2}'],
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
        cleanupOutdatedCaches: true,
        // SPA navigations fall back to the cached shell when offline.
        navigateFallback: '/index.html',
        // Firebase Hosting reserves /__/ (auth handlers, init.json): never intercept.
        navigateFallbackDenylist: [/^\/__\//],
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.origin === 'https://fonts.googleapis.com',
            handler: 'StaleWhileRevalidate',
            options: { cacheName: 'google-fonts-css' },
          },
          {
            urlPattern: ({ url }) => url.origin === 'https://fonts.gstatic.com',
            handler: 'CacheFirst',
            options: {
              cacheName: 'google-fonts-files',
              cacheableResponse: { statuses: [0, 200] },
              expiration: { maxEntries: 40, maxAgeSeconds: 60 * 60 * 24 * 365 },
            },
          },
          // Deliberately NO rule for Firebase (*.firebaseio.com, googleapis
          // auth/storage): learner data is never written to the SW cache.
        ],
      },
      devOptions: { enabled: false },
    }),
  ],
}))
