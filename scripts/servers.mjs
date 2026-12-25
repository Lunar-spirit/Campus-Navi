// Starts the Studio or the viewer for a browser check on its own port, and stops what it started.
import { spawn, spawnSync } from 'node:child_process';
import { createConnection } from 'node:net';
import { resolve } from 'node:path';

export const portOpen = (port) =>
  new Promise((done) =>
    createConnection(port, '127.0.0.1')
      .on('connect', function () {
        this.end();
        done(true);
      })
      .on('error', () => done(false)),
  );

const started = [];
/** app: 'studio' | 'viewer'. Uses the server already on that port, if any. */
export async function serve(app, port, env) {
  if (await portOpen(port)) return;
  const mode = app === 'viewer' ? ['--mode', 'http'] : [];
  started.push(spawn('npx', ['vite', ...mode, '--host', '127.0.0.1', '--port', String(port), '--strictPort', '--bypass-lock'], { cwd: resolve(`apps/${app}`), shell: true, stdio: 'ignore', env: { ...process.env, ...env } }));
  for (let i = 0; i < 160 && !(await portOpen(port)); i++) await new Promise((r) => setTimeout(r, 250));
}
export function stopServers() {
  for (const p of started) {
    // On Windows the whole tree first: killing only the outer shell would leave the server running.
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(p.pid), '/T', '/F'], { stdio: 'ignore' });
    else p.kill();
  }
}

/** PASS / FAIL lines and the exit code. */
export function checklist() {
  const results = [];
  return {
    check: (name, ok, detail = '') => {
      results.push({ name, ok: !!ok, detail });
      console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
    },
    finish: (allGood) => {
      const failed = results.filter((r) => !r.ok).length;
      console.log(failed ? `\n${failed} check(s) failed` : `\n${allGood}`);
      process.exit(failed ? 1 : 0);
    },
  };
}

/** How the check's browser draws: in software (the same everywhere), or with GPU=1 on the graphics card (much faster on Windows). */
export const browserArgs = process.env.GPU ? ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=d3d11'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
