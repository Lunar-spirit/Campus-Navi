import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const here = dirname(fileURLToPath(import.meta.url));
const VIEWER_MAPS = resolve(here, '../viewer/public/maps');

/**
 * Development only: "Send to the phone app" posts the exported files here and they are written into
 * the viewer's public/maps folder, so the viewer (and a phone on the Wi-Fi) loads them on reload.
 */
function publishToViewer(): Plugin {
  return {
    name: 'publish-to-viewer',
    configureServer(server) {
      server.middlewares.use('/__publish', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          return res.end('POST only');
        }
        let body = '';
        req.on('data', (chunk) => (body += chunk));
        req.on('end', () => {
          try {
            const { campus, floor, floorFile } = JSON.parse(body) as { campus: unknown; floor: unknown; floorFile: string };
            if (!/^[A-Za-z0-9_-]+\.json$/.test(floorFile) || floorFile === 'campus.json') throw new Error('Bad floor file name');
            if (!campus || !floor) throw new Error('Missing campus or floor');
            mkdirSync(VIEWER_MAPS, { recursive: true });
            writeFileSync(join(VIEWER_MAPS, floorFile), JSON.stringify(floor, null, 2) + '\n');
            writeFileSync(join(VIEWER_MAPS, 'campus.json'), JSON.stringify(campus, null, 2) + '\n');
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ ok: true, wrote: ['campus.json', floorFile] }));
          } catch (e) {
            res.statusCode = 400;
            res.end((e as Error).message);
          }
        });
      });
    },
  };
}

// Vite settings for the studio app.
export default defineConfig({
  plugins: [react(), tailwindcss(), publishToViewer()],
  server: { port: 5174 },
});
