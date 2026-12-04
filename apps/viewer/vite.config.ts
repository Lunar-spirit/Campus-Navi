import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import basicSsl from '@vitejs/plugin-basic-ssl';

const WORKER_FILE = 'maplibre-gl-worker.mjs';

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

// Vite settings for the viewer app.
export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    tailwindcss(),
    maplibreWorker(),
    // Self-signed HTTPS so phones allow the camera; skipped in "http" mode (laptop checks only).
    ...(mode === 'http' ? [] : [basicSsl()]),
  ],
  server: { port: 5173 },
  build: { chunkSizeWarningLimit: 1200 }, // the lazy MapLibre chunk is ~1.1 MB (300 kB gzipped)
}));
