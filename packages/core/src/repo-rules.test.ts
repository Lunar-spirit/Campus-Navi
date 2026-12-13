// Guards the data rule from CLAUDE.md: Leaflet's [y, x] order may appear ONLY in the adapter.
// Scans every .ts/.tsx file in apps/ and packages/ for code that builds or reads [y, x] pairs.
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const root = join(__dirname, '..', '..', '..');
const ALLOWED = [join('apps', 'viewer', 'src', 'map', 'adapter.ts'), join('apps', 'studio', 'src', 'map', 'adapter.ts')];

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist' || name.startsWith('.')) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full));
    else if (/\.(ts|tsx)$/.test(name) && !name.endsWith('.test.ts')) out.push(full);
  }
  return out;
}

// Things that mean "swapping into Leaflet order" or "reading Leaflet coordinates".
const SWAP_PATTERNS = [
  /\[\s*[\w.]*\.y\s*,\s*[\w.]*\.x\s*\]/, // [p.y, p.x]
  /\.lat\b|\.lng\b/, // reading a Leaflet LatLng
  /\b(lat|lng)\s*:/, // building a Leaflet LatLng object
  /L\.latLng\(/, // making one directly
];

describe('coordinate rule: [y, x] only in the Leaflet adapter', () => {
  const files = [...sourceFiles(join(root, 'apps')), ...sourceFiles(join(root, 'packages', 'core', 'src'))];

  it('finds source files to check', () => {
    expect(files.length).toBeGreaterThan(5);
  });

  it('no file outside adapter.ts swaps x and y', () => {
    const offenders: string[] = [];
    for (const file of files) {
      const rel = relative(root, file);
      if (ALLOWED.includes(rel)) continue;
      if (rel.split(sep).join('/') === 'packages/core/src/schema.ts') continue; // GPS control points legitimately use lat/lng
      if (/(^|[\\/])gps[\w.-]*\.tsx?$/i.test(rel)) continue; // GPS files (real latitude/longitude, not map coordinates)
      readFileSync(file, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          if (line.trim().startsWith('//')) return;
          if (/gps/i.test(line)) return; // real GPS latitude/longitude (control points), not a Leaflet LatLng
          if (SWAP_PATTERNS.some((re) => re.test(line))) offenders.push(`${rel}:${i + 1}: ${line.trim()}`);
        });
    }
    expect(offenders).toEqual([]);
  });
});

// Security rule from CLAUDE.md: all database code in one storage.ts per app (switching providers or
// reviewing what the apps can do means reading one file each).
describe('database rule: Supabase only in each app’s storage.ts', () => {
  const STORAGE = [join('apps', 'viewer', 'src', 'data', 'storage.ts'), join('apps', 'studio', 'src', 'state', 'storage.ts')];
  const DB_PATTERNS = [/@supabase\//, /\/rest\/v1\//, /\/storage\/v1\/object\/(?!public)/, /\.rpc\(/, /\.from\(\s*['"](campuses|campus_members|drafts|map_versions|timetables|exam_seats|lookup_limits|reports|reviews|draft_snapshots|invites|floor_locks|activity|stickers|platform_admins)['"]/, /env.VITE_SUPABASE_ANON_KEY/];
  it('no other app file talks to the database', () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(join(root, 'apps'))) {
      const rel = relative(root, file);
      if (STORAGE.includes(rel)) continue;
      readFileSync(file, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          if (!line.trim().startsWith('//') && DB_PATTERNS.some((re) => re.test(line))) offenders.push(`${rel}:${i + 1}: ${line.trim()}`);
        });
    }
    expect(offenders).toEqual([]);
  });
  it('the storage files exist', () => {
    for (const f of STORAGE) expect(statSync(join(root, f)).isFile()).toBe(true);
  });
});
