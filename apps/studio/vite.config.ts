import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const here = dirname(fileURLToPath(import.meta.url));
const VIEWER_MAPS = resolve(here, '../viewer/public/maps');
const REPO = resolve(here, '../..');
const PREVIEW_PORT = 5180; // the viewer's plain-HTTP dev server (dev:http)

/**
 * Development only: "Send to the phone app" posts the exported files here and they are written into
 * the viewer's public/maps folder, so the viewer (and a phone on the Wi-Fi) loads them on reload.
 * Every send is a new map version (versioned file names, old ones removed). A look on its own (no finished floor yet) is written as theme.json; the viewer shows the sample
 * floor in it.
 */
interface Manifest {
  mapVersion?: number;
  buildings: Array<{ floors: Array<{ file: string }> }>;
  outdoor?: { file: string };
}

/** The version of the map the phone app has now (0 when none). */
function currentVersion(): number {
  try {
    return Number((JSON.parse(readFileSync(join(VIEWER_MAPS, 'campus.json'), 'utf8')) as Manifest).mapVersion) || 0;
  } catch {
    return 0;
  }
}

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
            const { campus, floors, theme } = JSON.parse(body) as { campus?: Manifest; floors?: Array<{ file?: string; floor?: unknown }>; theme?: unknown };
            mkdirSync(VIEWER_MAPS, { recursive: true });
            res.setHeader('Content-Type', 'application/json');
            if (theme && !campus && !floors) {
              if (typeof theme !== 'object') throw new Error('Bad theme');
              writeFileSync(join(VIEWER_MAPS, 'theme.json'), JSON.stringify(theme, null, 2) + '\n');
              return res.end(JSON.stringify({ ok: true, wrote: ['theme.json'] }));
            }
            if (!campus || typeof campus !== 'object' || !Array.isArray(campus.buildings) || !Array.isArray(floors) || !floors.length) throw new Error('Missing campus or floors');
            const fileOk = (f: unknown): f is string => typeof f === 'string' && /^[A-Za-z0-9_-]+\.json$/.test(f) && !['campus.json', 'theme.json'].includes(f);
            if (!floors.every((f) => fileOk(f.file) && f.floor && typeof f.floor === 'object')) throw new Error('Bad floor file name');
            // A new version every time: files never change once published (phones keep the old set
            // until the new one is fully downloaded), campus.json points at them and is written last.
            const version = Math.max(currentVersion() + 1, Number(campus.mapVersion) || 1);
            const named = (file: string) => file.replace(/\.json$/, `.v${version}.json`);
            const wrote: string[] = [];
            for (const f of floors) {
              writeFileSync(join(VIEWER_MAPS, named(f.file!)), JSON.stringify(f.floor, null, 2) + '\n');
              wrote.push(named(f.file!));
            }
            const out = {
              ...campus,
              mapVersion: version,
              buildings: campus.buildings.map((b) => ({ ...b, floors: b.floors.map((f) => ({ ...f, file: named(f.file) })) })),
              ...(campus.outdoor ? { outdoor: { file: named(campus.outdoor.file) } } : {}),
            };
            writeFileSync(join(VIEWER_MAPS, 'campus.json'), JSON.stringify(out, null, 2) + '\n');
            const keep = new Set([...wrote, 'campus.json']);
            for (const old of readdirSync(VIEWER_MAPS)) if (old.endsWith('.json') && !keep.has(old)) rmSync(join(VIEWER_MAPS, old), { force: true }); // old versions + theme.json
            res.end(JSON.stringify({ ok: true, version, wrote: [...wrote, 'campus.json'] }));
          } catch (e) {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'text/plain');
            res.end((e as Error).message);
          }
        });
      });
    },
  };
}

function portInUse(port: number): Promise<boolean> {
  return new Promise((done) => {
    const socket = createConnection({ port, host: 'localhost' });
    socket.once('connect', () => {
      socket.destroy();
      done(true);
    });
    socket.once('error', () => done(false));
  });
}

/**
 * Development only: the Design tab's phone preview is the real viewer. If it isn't running on
 * port 5180, start it (plain HTTP) alongside the Studio, and stop it when the Studio stops.
 */
function startPhonePreview(): Plugin {
  let child: ChildProcess | null = null;
  const stop = () => {
    if (!child?.pid) return;
    if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    else child.kill();
    child = null;
  };
  return {
    name: 'start-phone-preview',
    apply: 'serve',
    async configureServer(server) {
      if (process.env.VITEST || process.env.VITE_VIEWER_URL || (await portInUse(PREVIEW_PORT))) return;
      child = spawn('npm', ['run', 'dev:http', '-w', '@campus-nav/viewer'], { cwd: REPO, stdio: 'ignore', shell: process.platform === 'win32' });
      server.config.logger.info(`  Phone preview: starting the viewer on http://localhost:${PREVIEW_PORT}`);
      server.httpServer?.once('close', stop);
      process.once('exit', stop);
      process.once('SIGINT', () => {
        stop();
        process.exit();
      });
    },
  };
}

// Vite settings for the studio app.
export default defineConfig({
  plugins: [react(), tailwindcss(), publishToViewer(), startPhonePreview()],
  server: { port: 5174 },
});
