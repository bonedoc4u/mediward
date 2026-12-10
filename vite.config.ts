/// <reference types="vitest" />
import path from 'path';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
// @ts-ignore -- install with: npm install
import { VitePWA } from 'vite-plugin-pwa';
import { sentryVitePlugin } from '@sentry/vite-plugin';
import { envCheckPlugin } from './plugins/vite-plugin-env-check';

/** Forwards the Supabase API paths to a local Supabase (default port 54321). */
function e2eSupabaseProxy(target = 'http://127.0.0.1:54321') {
  const to = { target, changeOrigin: true };
  return {
    '/auth/v1':      to,
    '/rest/v1':      to,
    '/storage/v1':   to,
    '/functions/v1': to,
    '/realtime/v1':  { ...to, ws: true },
  };
}

export default defineConfig(({ mode }) => {
    const env = loadEnv(mode, '.', '');
    return {
      server: {
        port: 3000,
        host: '0.0.0.0',
      },
      // Browser tests only (`--mode e2e`, see e2e/README.md): the built app
      // talks to a throwaway local Supabase through this preview server, so
      // its calls stay same-origin and the CSP in index.html needs no change.
      // Every other mode (production, development) gets no proxy at all.
      ...(mode === 'e2e' ? { preview: { proxy: e2eSupabaseProxy(env.E2E_SUPABASE_TARGET) } } : {}),
      plugins: [
        react(),
        tailwindcss(),
        envCheckPlugin({ allowLocalSupabase: mode === 'e2e' }),   // fails CI build if env vars are missing/invalid
        // Uploads source maps to Sentry on production builds when auth token is set.
        // Skipped automatically when SENTRY_AUTH_TOKEN is absent (dev, open PRs).
        ...(env.SENTRY_AUTH_TOKEN ? [sentryVitePlugin({
          org:     env.SENTRY_ORG,
          project: env.SENTRY_PROJECT,
          authToken: env.SENTRY_AUTH_TOKEN,
          telemetry: false,
          // The maps are for Sentry only: delete them before the site is
          // published, so the app's source code is not readable on mediward.in.
          sourcemaps: { filesToDeleteAfterUpload: ['./dist/**/*.map'] },
        })] : []),
        VitePWA({
          // injectManifest: use our custom sw.ts instead of generateSW so we
          // can add Workbox BackgroundSync for offline round note mutations.
          strategies: 'injectManifest',
          srcDir: '.',
          filename: 'sw.ts',
          // 'prompt' pairs with SwUpdateBanner: the new service worker waits
          // until the user taps "Update now" (never silently reloads
          // mid-shift). 'autoUpdate' here previously deadlocked desktop tabs:
          // with a custom injectManifest worker and no skipWaiting call, the
          // new version waited forever and the banner never fired.
          registerType: 'prompt',
          includeAssets: ['favicon.ico', 'apple-touch-icon.png'],
          manifest: {
            name: 'MediWard',
            short_name: 'MediWard',
            description: 'Digital ward management for clinical teams',
            theme_color: '#1e293b',
            background_color: '#f8fafc',
            display: 'standalone',
            scope: '/',
            start_url: '/',
            orientation: 'portrait',
            categories: ['medical', 'health', 'productivity'],
            icons: [
              { src: 'icon-72.png',  sizes: '72x72',   type: 'image/png', purpose: 'any' },
              { src: 'icon-96.png',  sizes: '96x96',   type: 'image/png', purpose: 'any' },
              { src: 'icon-128.png', sizes: '128x128', type: 'image/png', purpose: 'any' },
              { src: 'icon-144.png', sizes: '144x144', type: 'image/png', purpose: 'any' },
              { src: 'icon-152.png', sizes: '152x152', type: 'image/png', purpose: 'any' },
              { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
              { src: 'icon-384.png', sizes: '384x384', type: 'image/png', purpose: 'any' },
              { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
              { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
            ],
          },
          injectManifest: {
            // Precache all static assets; runtime caching is handled in sw.ts.
            globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
          },
        }),
      ],
      define: {
        // GEMINI_API_KEY intentionally excluded — must live in Edge Function server env only
        'import.meta.env.VITE_SUPABASE_URL': JSON.stringify(env.VITE_SUPABASE_URL),
        'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify(env.VITE_SUPABASE_ANON_KEY),
      },
      build: {
        // Source maps show the app's original source code. Build them only
        // when they go to Sentry (and are deleted after upload, above);
        // 'hidden' also leaves no link to them in the published files.
        // Audit SEC-05: before, every build published them.
        sourcemap: env.SENTRY_AUTH_TOKEN ? 'hidden' : false,
        // xlsx-js-style is inherently large (~870 kB) but lazy-loaded; raise threshold to suppress noise.
        chunkSizeWarningLimit: 1000,
        rollupOptions: {
          output: {
            manualChunks: {
              'vendor-pdf':  ['jspdf', 'jspdf-autotable'],
              'vendor-xlsx': ['xlsx-js-style'],
              'vendor-dnd':  ['@dnd-kit/core', '@dnd-kit/sortable', '@dnd-kit/utilities'],
            },
          },
        },
      },
      resolve: {
        alias: {
          '@': path.resolve(__dirname, '.'),
        }
      },
      test: {
        globals: true,
        environment: 'jsdom',
        setupFiles: ['./__tests__/setup.ts'],
        // e2e/ is Playwright — it must not run under vitest
        exclude: ['**/node_modules/**', '**/dist/**', '**/e2e/**'],
        coverage: {
          provider:        'v8',
          reporter:        ['text', 'json-summary', 'html'],
          reportsDirectory: './coverage',
          // Only count real source files — not auto-generated or config files
          include: ['**/*.{ts,tsx}'],
          exclude: [
            '**/*.d.ts',
            '**/*.config.*',
            '**/node_modules/**',
            '**/dist/**',
            '**/android/**',
            '**/ios/**',
            '**/e2e/**',
            '**/__tests__/setup.ts',
          ],
        },
      },
    };
});
