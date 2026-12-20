import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { VitePWA } from 'vite-plugin-pwa';

const WORKER_FILE = 'maplibre-gl-worker.mjs';

/** AR code and three.js: their own folder, so the service worker can leave them out (no AR offline). */
const AR_DIR = 'assets/ar';
const isArModule = (id: string) => /[\/]node_modules[\/]three[\/]/.test(id) || /[\/]src[\/]ar[\/]/.test(id);
/** The Camera guide and its QR reading (jsQR): likewise online-only, in their own folder. */
const CAMERA_DIR = 'assets/camera';
const isCameraModule = (id: string) => /[\/]node_modules[\/]jsqr[\/]/.test(id) || /[\/]src[\/]camera[\/]/.test(id);

/**
 * MapLibre's map worker must be served exactly as published: Vite's dev transforms add browser-only
 * code that breaks inside a worker. Serve it untouched in dev and copy it into the build.
 */
function maplibreWorker(): Plugin {
  const require = createRequire(import.meta.url);
  const source = () => readFileSync(join(dirname(require.resolve('maplibre-gl/package.json')), 'dist', WORKER_FILE));
  return {
    name: 'maplibre-worker',
    configureServer(server) {
      server.middlewares.use(`/${WORKER_FILE}`, (_req, res) => {
        res.setHeader('Content-Type', 'text/javascript');
        res.end(source());
      });
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: WORKER_FILE, source: source() });
    },
  };
}

/** When and from which commit this app was built (shown on /dev/info, so you can tell which build a phone runs). */
function buildId(): string {
  let sha = process.env.WORKERS_CI_COMMIT_SHA ?? ''; // Cloudflare Workers Builds
  if (!sha)
    try {
      sha = execSync('git rev-parse HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    } catch {
      /* not a git checkout */
    }
  return `${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC${sha ? ` · ${sha.slice(0, 7)}` : ''}`;
}

// Vite settings for the viewer app.
export default defineConfig(({ mode }) => ({
  define: { __APP_BUILD__: JSON.stringify(buildId()) },
  plugins: [
    react(),
    tailwindcss(),
    maplibreWorker(),
    // Offline: the service worker keeps the whole app (incl. the lazy map engine) after one visit.
    // Map files are kept separately by the app (data/floor.ts), so a new map never needs a new app.
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: false, // registered in main.tsx (so the app knows when it's offline-ready)
      manifest: {
        name: 'Campus Nav',
        short_name: 'Campus Nav',
        description: 'Find your way around the campus',
        display: 'standalone',
        start_url: '/',
        background_color: '#ffffff',
        theme_color: '#4f46e5',
        icons: [{ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
      },
      workbox: {
        globPatterns: ['**/*.{js,mjs,css,html,svg,png,ico,webmanifest}'],
        globIgnores: ['maps/**', `${AR_DIR}/**`, `${CAMERA_DIR}/**`], // AR and the Camera guide are online-only: three.js is big, and camera guidance needs a fresh camera anyway
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024, // the map engine chunk is ~1.1 MB
        navigateFallback: 'index.html', // /q/…, /to/…, /nav?… open offline too
        navigateFallbackDenylist: [/^\/maps\//],
        cleanupOutdatedCaches: true,
        // A new deploy takes over at once. The plugin only sets these itself when it injects the
        // register script; we register in main.tsx, so without them a new build waited until every
        // tab of the app was closed (phones kept an old build, e.g. an old VITE_CAMPUS_ID, for days).
        skipWaiting: true,
        clientsClaim: true,
      },
    }),
    // Self-signed HTTPS so phones allow the camera; skipped in "http" mode (laptop checks only).
    ...(mode === 'http' ? [] : [basicSsl()]),
  ],
  server: { port: 5173 },
  build: {
    chunkSizeWarningLimit: 1200, // the lazy MapLibre chunk is ~1.1 MB (300 kB gzipped)
    rollupOptions: {
      output: {
        // Lazy AR chunks (the AR view, the survey tool, three.js) go to assets/ar/ (not precached).
        chunkFileNames: (chunk) =>
          chunk.moduleIds.some(isArModule) ? `${AR_DIR}/[name]-[hash].js` : chunk.moduleIds.some(isCameraModule) ? `${CAMERA_DIR}/[name]-[hash].js` : 'assets/[name]-[hash].js',
      },
    },
  },
  // The QR worker (jsQR) goes with the Camera guide.
  worker: { format: 'es' as const, rollupOptions: { output: { entryFileNames: `${CAMERA_DIR}/[name]-[hash].js`, chunkFileNames: `${CAMERA_DIR}/[name]-[hash].js` } } },
}));
